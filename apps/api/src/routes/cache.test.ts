import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getSqlite, MAIN_SPACE_ID } from '@cfdm/db'
import { resetTestDb, seedTestProvider, seedTestProviderAccount } from '@cfdm/db/test-setup'
import { getInventorySnapshot, vpsRepository } from '@cfdm/db/repositories/snapshot'
import { spacesRepository } from '@cfdm/db/repositories/spaces'
import { applyInventoryDelta } from '@cfdm/shared/utils/inventory'
import { buildApp } from '../index.js'
import { getFullBackupSnapshot, importFullBackup } from '../services/backup-full.js'

type Inventory = ReturnType<typeof getInventorySnapshot> & { revision: string }

describe('scoped API caches', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  const permissions = ['vps:vps:read', 'vps:dashboard:read', 'vps:payments:write']
  const headers = (sub = 'a', space = MAIN_SPACE_ID, grants = permissions) => ({
    'x-space-id': space,
    authorization: 'Bearer ' + app.jwt.sign({
      sub, name: sub, email: sub + '@example.org', apps: ['vps'], iss: app.authConfig.issuer, permissions: grants,
    }),
  })
  const get = (url: string, user = 'a', space = MAIN_SPACE_ID) => app.inject({ url, headers: headers(user, space) })
  const inventory = '/api/inventory'
  const stats = '/api/dashboard/stats'
  const report = '/api/finance/report?period=3m&today=2026-12-26'
  const charts = '/api/finance/charts?year=2026&today=2026-12-26'

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 26, 12))
    vi.stubEnv('AUTH_REQUIRED', 'true')
    vi.stubEnv('LOG_LEVEL', 'silent')
    vi.stubEnv('AUTH_JWT_SECRET', 'test-secret-at-least-8')
    resetTestDb()
    seedTestProvider()
    seedTestProviderAccount()
    spacesRepository.create({ id: 'other', name: 'Other', slug: 'other' })
    for (const user of ['a','b']) {
      spacesRepository.ensurePersonalSpace(user)
      spacesRepository.addMember(MAIN_SPACE_ID, user, 'member')
      spacesRepository.addMember('other', user, 'member')
    }
    getSqlite().exec(`
      UPDATE settings SET baseCurrency='RUB', ratesUrl='';
      INSERT INTO vps (id,createdAt,last_health_status) VALUES ('v1','2026-01-01','up'),('v2','2026-01-02','up');
      INSERT INTO vps (id,spaceId) VALUES ('v3','other');
    `)
    app = await buildApp()
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await app.close()
    closeDb()
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('keeps facts cached through plan changes until a posting changes both reports', async () => {
    const url = '/api/financial-plans'
    const create = async () => {
      const response = await app.inject({ method: 'POST', url, headers: headers(), payload: {
        kind: 'payment', date: '2026-12-30', type: 'provider_balance_topup',
        providerAccountId: 'acc-1', amount: 100, currency: 'RUB',
      } })
      expect(response.statusCode).toBe(201)
      return url + '/' + response.json().id
    }
    const summaries = async (cache: string) => {
      const results = await Promise.all([get(report), get(charts)])
      for (const res of results) {
        expect(res.statusCode).toBe(200)
        expect(res.headers['x-finance-cache']).toBe(cache)
      }
      return results.map(res => res.json())
    }
    const initial = await summaries('miss')
    expect(await summaries('hit')).toEqual(initial)
    const plan = await create()
    expect(await summaries('hit')).toEqual(initial)
    const edit = await app.inject({ method: 'PUT', url: plan, headers: headers(), payload: { amount: 125 } })
    expect(edit.json().amount).toBe(125)
    expect((await get(url + '?status=planned')).json()).toMatchObject([{ amount: 125 }])
    expect(await summaries('hit')).toEqual(initial)
    expect((await app.inject({ method: 'POST', url: plan + '/cancel', headers: headers() })).json().status).toBe('cancelled')
    expect((await get(url + '?status=planned')).json()).toEqual([])
    expect(await summaries('hit')).toEqual(initial)
    const posted = await app.inject({ method: 'POST', url: await create() + '/confirm', headers: headers(),
      payload: { date: '2026-12-26', amount: 130 } })
    expect(posted.json().status).toBe('posted')
    const [summary, chart] = await summaries('miss')
    expect(summary.operationCount).toBe(1)
    expect(chart.payments[11]).toBe(130)
    const snapshot = getFullBackupSnapshot()
    getSqlite().exec('UPDATE payments SET amount=140')
    expect((await summaries('miss'))[1].payments[11]).toBe(140)
    getSqlite().exec('DELETE FROM payments')
    expect(await summaries('miss')).toEqual(initial)
    importFullBackup(snapshot.tables)
    expect(await summaries('miss')).toEqual([summary, chart])
  })

  it('isolates finance cache by user, rights, space, inputs and dependent tables', async () => {
    const check = async (url: string, auth = headers()) => {
      for (const cache of ['miss', 'hit']) {
        expect((await app.inject({ url, headers: auth })).headers['x-finance-cache']).toBe(cache)
      }
    }
    await check(report)
    await check(report, headers('b'))
    await check(report, headers('a', 'other'))
    await check(report, headers('a', MAIN_SPACE_ID, ['vps:payments:read']))
    await check(report + '&mode=historical')
    const otherZone = Intl.DateTimeFormat().resolvedOptions().timeZone === 'UTC' ? 'Asia/Tokyo' : 'UTC'
    await check(report + '&zone=' + otherZone)
    await check(report.replace('12-26', '12-25'))
    for (const sql of [
      "INSERT INTO server_projects(id,name) VALUES ('p','Site')",
      "UPDATE providers SET usdRate='90'",
      "UPDATE settings SET baseCurrency='EUR'",
    ]) {
      getSqlite().exec(sql)
      await check(report)
    }
  })

  it('keeps A warm across B in the same and a second space, and checks access before reuse', async () => {
    const list = vi.spyOn(vpsRepository, 'list')
    const a = (await get(inventory)).json<Inventory>()
    const since = inventory + '?since=' + a.revision
    const b = (await get(since, 'b')).json<Inventory>()
    expect(b.revision).not.toBe(a.revision)
    expect(b.spaceId).toBe(MAIN_SPACE_ID)
    expect((await get(since, 'b', 'other')).json().vps).toMatchObject([{ id: 'v3' }])
    expect((await get(stats)).json().totalVpsCount).toBe(2)
    expect((await get(inventory)).json()).toEqual(a)
    expect((await get(since)).statusCode).toBe(204)
    expect(list).toHaveBeenCalledTimes(3)
    expect((await app.inject({ url: since, headers: headers('a', MAIN_SPACE_ID, []) })).statusCode).toBe(403)
    spacesRepository.removeMember(MAIN_SPACE_ID, 'a')
    expect((await get(since)).json()).toMatchObject({ spaceId: 'space-user-a', vps: [] })
  })

  it('updates the 24-hour notification window on a snapshot hit and expires the snapshot', async () => {
    const list = vi.spyOn(vpsRepository, 'list')
    getSqlite().prepare(`INSERT INTO notification_log(id,event,channel,status,createdAt)
      VALUES ('n','vps_down','webhook','failed',?)`).run(new Date(Date.now() - 86_390_000).toISOString())
    expect((await get(stats)).json().failedNotificationCount).toBe(1)
    vi.setSystemTime(Date.now() + 20_000)
    expect((await get(stats)).json().failedNotificationCount).toBe(0)
    expect(list).toHaveBeenCalledOnce()
    vi.setSystemTime(Date.now() + 300_000)
    expect((await get(stats)).statusCode).toBe(200)
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('applies a single health change without a new snapshot, then handles reorder, edit and deletion', async () => {
    const a = (await get(inventory)).json<Inventory>()
    const list = vi.spyOn(vpsRepository, 'list')
    const read = async (current: Inventory) => (await get(inventory + '?since=' + current.revision)).json()
    const db = getSqlite()
    db.exec("UPDATE vps SET last_health_status='down' WHERE id='v1'; UPDATE vps SET last_health_checked_at='2026-12-26'")
    const delta = await read(a)
    expect(delta).toMatchObject({ health: [['v1','down']], vps: [] })
    expect(list).not.toHaveBeenCalled()
    const down = applyInventoryDelta(a, delta)!
    expect(down).toEqual((await get(inventory)).json())
    db.exec("UPDATE vps SET last_health_status='up' WHERE id='v1'; UPDATE vps SET createdAt='2025-01-01' WHERE id='v2'")
    const sorted = applyInventoryDelta(down, await read(down))!
    expect(sorted.vps.map(row => row.id)).toEqual(['v1', 'v2'])
    expect(sorted).toEqual((await get(inventory)).json())
    db.exec("UPDATE vps SET last_health_status='down', notes='edit' WHERE id='v1'")
    const edited = applyInventoryDelta(sorted, await read(sorted))!
    expect(edited.vps[0].notes).toBe('edit')
    db.exec("DELETE FROM vps WHERE id='v2'")
    expect(applyInventoryDelta(edited, await read(edited))).toEqual((await get(inventory)).json())
  })

  it('falls back to a full response on expiry, capacity eviction or SQLite reopen', async () => {
    const db = getSqlite()
    const first = (await get(inventory)).json<Inventory>()
    for (let i = 0; i < 33; i++) {
      db.prepare("UPDATE vps SET notes=? WHERE id='v1'").run('n' + i)
      expect((await get(inventory)).statusCode).toBe(200)
    }
    const after = (await get(inventory + '?since=' + first.revision)).json<Inventory>()
    expect(after).toMatchObject({ spaceId: MAIN_SPACE_ID, vps: [{ id: 'v2' }, { notes: 'n32' }] })
    vi.setSystemTime(new Date(2026, 11, 26, 12, 6))
    db.exec("UPDATE vps SET last_health_status='down' WHERE id='v1'")
    const fresh = (await get(inventory + '?since=' + after.revision)).json<Inventory>()
    expect(fresh).toEqual((await get(inventory)).json())
    resetTestDb()
    spacesRepository.addMember(MAIN_SPACE_ID, 'a', 'member')
    expect((await get(inventory + '?since=' + fresh.revision)).json()).toMatchObject({ spaceId: MAIN_SPACE_ID, vps: [] })
    expect((await get(stats)).json().totalVpsCount).toBe(0)
  })
})
