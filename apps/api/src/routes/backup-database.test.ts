import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getSqlite } from '@cfdm/db'
import { seedTestProvider } from '@cfdm/db/test-setup'
import { buildApp } from '../index.js'
import { restartScheduler } from '../services/scheduler.js'

vi.mock('../services/scheduler.js', () => ({ restartScheduler: vi.fn() }))

describe('SQLite backup', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  let dir: string
  const url = '/api/backup/database'
  const restore = (payload: Buffer) => app.inject({
    method: 'POST', url, headers: { 'content-type': 'application/octet-stream' }, payload,
  })

  beforeEach(async () => {
    vi.clearAllMocks()
    dir = mkdtempSync(join(tmpdir(), 'vt-api-db-'))
    vi.stubEnv('DB_PATH', join(dir, 'app.db'))
    vi.stubEnv('LOG_LEVEL', 'silent')
    app = await buildApp()
    seedTestProvider('original')
  })

  afterEach(async () => {
    await app.close()
    closeDb()
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true, force: true })
  })

  async function providerIds() {
    const data = await app.inject({ url: '/api/data' })
    expect(data.statusCode).toBe(200)
    return data.json().providers.map((p: { id: string }) => p.id).sort()
  }

  it('rejects a truncated backup and keeps the original database writable', async () => {
    const backup = await app.inject({ url })
    expect(backup.statusCode).toBe(200)
    expect((await restore(backup.rawPayload.subarray(0, 128))).statusCode).toBe(400)
    seedTestProvider('second')
    expect(await providerIds()).toEqual(['original', 'second'])
    expect(restartScheduler).not.toHaveBeenCalled()
  })

  it('reports a blocked switch without losing recent WAL writes or restarting jobs', async () => {
    const backup = await app.inject({ url })
    seedTestProvider('recent')
    const sqlite = getSqlite()
    sqlite.exec('BEGIN')
    try {
      expect((await restore(backup.rawPayload)).statusCode).toBe(500)
    } finally {
      sqlite.exec('ROLLBACK')
    }
    expect(await providerIds()).toEqual(['original', 'recent'])
    expect(restartScheduler).not.toHaveBeenCalled()
  })

  it('reports a failed snapshot as an error without sending a database attachment', async () => {
    const sqlite = getSqlite()
    sqlite.exec('BEGIN')
    try {
      const response = await app.inject({ url })
      expect(response.statusCode).toBe(500)
      expect(response.headers['content-disposition']).toBeUndefined()
      expect(response.json().error.code).toBe('INTERNAL_ERROR')
    } finally {
      sqlite.exec('ROLLBACK')
    }
    expect((await app.inject({ url })).statusCode).toBe(200)
  })

  it('serves data immediately after each successful restore of a legacy WAL database', async () => {
    for (const id of ['first', 'second']) {
      const sqlite = getSqlite()
      sqlite.exec('ALTER TABLE settings DROP COLUMN showQuickActions; DELETE FROM providers')
      seedTestProvider(id)
      const backup = await app.inject({ url })
      expect(backup.statusCode).toBe(200)
      sqlite.exec('ALTER TABLE settings ADD COLUMN showQuickActions INTEGER; DELETE FROM providers')
      expect((await restore(backup.rawPayload)).statusCode).toBe(200)
      expect(await providerIds()).toEqual([id])
    }
    expect(restartScheduler).toHaveBeenCalledTimes(2)
  })
})
