import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  closeDb, getSqlite, MAIN_SPACE_ID, readDatabaseFileBuffer, reloadDatabaseFromBuffer, runWithSpace,
} from '@cfdm/db'
import { resetTestDb, seedTestProvider } from '@cfdm/db/test-setup'
import { providersRepository, vpsRepository } from '@cfdm/db/repositories/snapshot'
import { spacesRepository, vpsGrantsRepository } from '@cfdm/db/repositories/spaces'
import { buildApp } from '../index.js'
import { getFullBackupSnapshot, importFullBackup } from '../services/backup-full.js'
import { dataRevision } from '../services/revisions.js'

describe('scoped data revisions', () => {
  let app: Awaited<ReturnType<typeof buildApp>> | undefined
  let other: string
  const read = (spaceId = MAIN_SPACE_ID, etag?: string, authorization?: string) =>
    app!.inject({
      url: '/api/data',
      headers: {
        'x-space-id': spaceId,
        ...(etag && { 'if-none-match': etag }),
        ...(authorization && { authorization }),
      },
    })

  beforeEach(() => {
    vi.stubEnv('AUTH_REQUIRED', 'false')
    vi.stubEnv('LOG_LEVEL', 'silent')
    resetTestDb()
    seedTestProvider()
    other = spacesRepository.create({ name: 'Other', slug: 'other' }).id
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await app?.close()
    app = undefined
    closeDb()
    vi.unstubAllEnvs()
  })

  it('skips snapshot assembly on 304 and reads only the changed space', async () => {
    app = await buildApp()
    runWithSpace(other, () => providersRepository.create({ name: 'Before' }, 'p'))
    const a = await read()
    const b = await read(other)
    runWithSpace(other, () => providersRepository.update('p', { name: 'After' }))
    const list = vi.spyOn(providersRepository, 'list')
    expect((await read(MAIN_SPACE_ID, String(a.headers.etag))).statusCode).toBe(304)
    expect(list).not.toHaveBeenCalled()
    const changed = await read(other, String(b.headers.etag))
    expect(changed.statusCode).toBe(200)
    expect(changed.json().providers[0].name).toBe('After')
    expect(list).toHaveBeenCalledOnce()
  })

  it('tracks grants, edits and bulk changes to shared VPS, trash, restore and revocation', async () => {
    app = await buildApp()
    const server = runWithSpace(other, () => vpsRepository.create({ ip: '192.0.2.1', status: 'active' }))
    let tag = String((await read()).headers.etag)
    const changes = async () => {
      const current = await read(MAIN_SPACE_ID, tag)
      expect(current.statusCode).toBe(200)
      tag = String(current.headers.etag)
      return current.json().vps
    }
    const grant = { vpsId: server.id, fromSpaceId: other, toSpaceId: MAIN_SPACE_ID }
    const { id } = vpsGrantsRepository.create({ ...grant, permission: 'read' })
    expect(await changes()).toMatchObject([{ grantPermission: 'read' }])
    vpsGrantsRepository.create({ ...grant, permission: 'write' })
    expect(await changes()).toMatchObject([{ grantPermission: 'write' }])
    spacesRepository.update(other, { name: 'New name' })
    runWithSpace(other, () => vpsRepository.create({ ip: '192.0.2.2' }))
    expect((await read(MAIN_SPACE_ID, tag)).statusCode).toBe(304)
    runWithSpace(other, () => vpsRepository.bulkStatus([server.id], 'archived'))
    expect(await changes()).toMatchObject([{ status: 'archived' }])
    spacesRepository.softDelete(other)
    expect(await changes()).toEqual([])
    const edit = { method: 'PUT', url: '/api/vps/' + server.id, payload: { notes: 'Edit from main' } } as const
    expect((await app.inject(edit)).statusCode).toBe(404)
    spacesRepository.restore(other)
    expect(await changes()).toMatchObject([{ id: server.id }])
    const ownerTag = String((await read(other)).headers.etag)
    expect((await app.inject(edit)).statusCode).toBe(200)
    expect(await changes()).toMatchObject([{ notes: 'Edit from main' }])
    expect((await read(other, ownerTag)).statusCode).toBe(200)
    vpsGrantsRepository.delete(id)
    expect(await changes()).toEqual([])
  })

  it('checks portal and space permissions before honoring the old validator', async () => {
    vi.stubEnv('AUTH_REQUIRED', 'true')
    vi.stubEnv('AUTH_JWT_SECRET', 'test-secret-at-least-8')
    spacesRepository.addMember(other, 'u', 'viewer')
    app = await buildApp()
    const { jwt, authConfig } = app
    const token = (permissions: string[]) => 'Bearer ' + jwt.sign({
      sub: 'u', name: 'User', email: 'u@example.org', apps: ['vps'], iss: authConfig.issuer, permissions,
    })
    const auth = token(['vps:vps:read'])
    const tag = String((await read(other, undefined, auth)).headers.etag)
    expect((await read(other, tag, auth)).statusCode).toBe(304)
    expect((await read(other, tag, token([]))).statusCode).toBe(403)
    spacesRepository.updateMember(other, 'u', 'member')
    const updated = await read(other, tag, auth)
    expect(updated.statusCode).toBe(200)
    spacesRepository.softDelete(other)
    const deleted = await read(other, String(updated.headers.etag), auth)
    expect(deleted.statusCode).toBe(200)
    expect(deleted.json().spaceId).toBe('space-user-u')
    spacesRepository.restore(other)
    const restored = await read(other, String(updated.headers.etag), auth)
    expect(restored.statusCode).toBe(200)
    expect(restored.json().spaceId).toBe(other)
    spacesRepository.removeMember(other, 'u')
    const fallback = await read(other, String(restored.headers.etag), auth)
    expect(fallback.statusCode).toBe(200)
    expect(fallback.json().spaceId).toBe('space-user-u')
  })

  it('changes only dependent scopes and rolls back counters and data together', () => {
    const db = getSqlite()
    const revisions = () => ({
      inventory: dataRevision('u', 'inventory'),
      monitoring: dataRevision('u', 'monitoring'),
      finance: dataRevision('u', 'finance'),
      all: dataRevision('u'),
    })
    vpsRepository.create({ status: 'active' })
    const before = revisions()
    expect(dataRevision('u2')).not.toBe(before.all)
    db.exec("BEGIN; UPDATE vps SET status = 'archived'")
    expect(dataRevision('u')).not.toBe(before.all)
    db.exec('ROLLBACK')
    expect(revisions()).toEqual(before)
    db.exec("UPDATE vps SET last_health_status = 'down'")
    const down = revisions()
    expect(down.inventory).not.toBe(before.inventory)
    expect(down.monitoring).not.toBe(before.monitoring)
    expect(down.finance).toBe(before.finance)
    db.exec("UPDATE vps SET last_health_status = 'down', last_health_checked_at = '2026-01-01'")
    const checked = revisions()
    expect(checked.inventory).toBe(down.inventory)
    expect(checked.monitoring).not.toBe(down.monitoring)
    expect(checked.all).not.toBe(down.all)
    expect(checked.finance).toBe(down.finance)
    db.exec("INSERT INTO payments (id, type, date, amount) VALUES ('p', 'topup', '2026-01-01', 1)")
    const paid = revisions()
    expect(paid.inventory).toBe(checked.inventory)
    expect(paid.monitoring).toBe(checked.monitoring)
    expect(paid.finance).not.toBe(checked.finance)
    expect(paid.all).not.toBe(checked.all)
    db.exec("INSERT INTO fx_rates (spaceId, date, base, rates) VALUES ('space-main', '2026-01-01', 'RUB', '{}')")
    const fx = revisions()
    expect(fx.finance).not.toBe(paid.finance)
    expect(fx.all).toBe(paid.all)
    expect(fx.inventory).toBe(paid.inventory)
  })

  it('treats a legacy nullable spaceId as main without flushing other spaces', () => {
    const db = getSqlite()
    // Older migrations added spaceId without a default or a NOT NULL constraint.
    db.exec('ALTER TABLE sync_log RENAME TO original_log; CREATE TABLE sync_log AS SELECT * FROM original_log')
    const main = dataRevision('u')
    const independent = runWithSpace(other, () => dataRevision('u'))
    db.exec("INSERT INTO sync_log (id, spaceId) VALUES ('old', NULL)")
    expect(dataRevision('u')).not.toBe(main)
    expect(runWithSpace(other, () => dataRevision('u'))).toBe(independent)
  })

  it('invalidates both owners on move or replacement, and invalidates after JSON import', () => {
    const db = getSqlite()
    const versions = () => [dataRevision('u'), runWithSpace(other, () => dataRevision('u'))]
    const original = versions()
    db.prepare('UPDATE providers SET spaceId = ?').run(other)
    const moved = versions()
    db.exec("INSERT OR REPLACE INTO providers (id, name) VALUES ('prov-1', 'New')")
    const replaced = versions()
    importFullBackup(getFullBackupSnapshot().tables)
    const imported = versions()
    for (const i of [0, 1]) {
      expect(moved[i]).not.toBe(original[i])
      expect(replaced[i]).not.toBe(moved[i])
      expect(imported[i]).not.toBe(replaced[i])
    }
  })

  it('rejects stale validators after an external commit and database restore', async () => {
    closeDb()
    const dir = mkdtempSync(join(tmpdir(), 'vt-revisions-'))
    try {
      const dbPath = join(dir, 'test.db')
      vi.stubEnv('DB_PATH', dbPath)
      app = await buildApp()
      seedTestProvider()
      const initial = await read()
      const backup = readDatabaseFileBuffer()
      const Database = getSqlite().constructor as new (path: string) => ReturnType<typeof getSqlite>
      const external = new Database(dbPath)
      try {
        external.exec("UPDATE providers SET name = 'External'")
      } finally {
        external.close()
      }
      const changed = await read(MAIN_SPACE_ID, String(initial.headers.etag))
      expect(changed.statusCode).toBe(200)
      expect(changed.json().providers[0].name).toBe('External')
      reloadDatabaseFromBuffer(backup)
      const restored = await read(MAIN_SPACE_ID, String(changed.headers.etag))
      expect(restored.statusCode).toBe(200)
      expect(restored.headers.etag).not.toBe(initial.headers.etag)
      expect(restored.json().providers).toEqual(initial.json().providers)
    } finally {
      closeDb()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
