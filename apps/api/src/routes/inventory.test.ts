import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getSqlite, MAIN_SPACE_ID } from '@cfdm/db'
import { resetTestDb, seedTestProvider, seedTestProviderAccount } from '@cfdm/db/test-setup'
import { getInventorySnapshot, vpsRepository } from '@cfdm/db/repositories/snapshot'
import { spacesRepository, vpsGrantsRepository } from '@cfdm/db/repositories/spaces'
import { applyInventoryDelta, type InventoryDelta } from '@cfdm/shared/utils/inventory'
import { buildApp } from '../index.js'
import { billmanagerAdapter } from '../services/providers/index.js'
import { resetSchedulerState, runScheduledSync } from '../services/scheduler.js'
import { runVpsUptimeChecks } from '../services/uptime-check.js'
import { balanceLedgerRepository } from '@cfdm/db/repositories/balance-ledger'

type Inventory = ReturnType<typeof getInventorySnapshot> & { revision: string }

const probe = vi.hoisted(() => ({ up: false }))
vi.mock('node:net', async importOriginal => ({
  ...await importOriginal<typeof import('node:net')>(),
  createConnection() {
    const socket = Object.assign(new EventEmitter(), { destroy() {} })
    queueMicrotask(() => socket.emit(probe.up ? 'connect' : 'timeout'))
    return socket
  },
}))

describe('GET /api/inventory', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  beforeEach(async () => {
    resetTestDb()
    seedTestProvider()
    seedTestProviderAccount()
    app = await buildApp()
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    resetSchedulerState()
    await app.close()
    closeDb()
  })

  const get = (since = '', space = MAIN_SPACE_ID) => app.inject({
    url: '/api/inventory?since=' + since, headers: { 'x-space-id': space },
  })

  it('shares ledger totals with stats only for the same day, space and revision', async () => {
    const totals = vi.spyOn(balanceLedgerRepository, 'totalsByAccount')
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 11, 26, 23, 59))
      getSqlite().exec(`INSERT INTO balance_ledger(id,type,date,amount,direction,currency)
        VALUES ('later','manual','2026-12-27',120,'credit','RUB')`)
      expect((await get()).json().balanceLedger).toEqual([])
      expect((await app.inject('/api/dashboard/stats')).statusCode).toBe(200)
      expect(totals).toHaveBeenCalledTimes(1)
      vi.setSystemTime(new Date(2026, 11, 27, 0, 1))
      expect((await get()).json().balanceLedger).toMatchObject([{ amount: 120 }])
      getSqlite().exec("UPDATE balance_ledger SET amount=140 WHERE id='later'")
      expect((await get()).json().balanceLedger).toMatchObject([{ amount: 140 }])
      spacesRepository.create({ id: 'other', name: 'Other', slug: 'other' })
      expect((await get('', 'other')).json().balanceLedger).toEqual([])
      expect(totals).toHaveBeenCalledTimes(4)
    } finally { vi.useRealTimers() }
  })

  it('updates 0, 1 and 100 of 500 servers in one request, including down and recovery', async () => {
    const db = getSqlite()
    db.exec(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<500)
      INSERT INTO vps (id, ip, status, monitoringEnabled, last_health_status)
      SELECT 'v'||i, '192.0.2.1', 'active', 1, 'up' FROM seq`)
    const full = await get()
    expect(full.statusCode).toBe(200)
    let current = full.json<Inventory>()
    expect(current.vps).toHaveLength(500)
    db.exec("UPDATE vps SET last_health_checked_at = '2026-01-31' WHERE id = 'v1'")
    const unchanged = await get(current.revision)
    expect([unchanged.statusCode, unchanged.body]).toEqual([204, ''])

    for (const n of [1, 100]) {
      db.exec(`UPDATE vps SET last_health_checked_at = '2026-02-01', last_health_status =
        CASE WHEN rowid <= ${n} THEN 'down' ELSE 'up' END`)
      const response = await get(current.revision)
      const change = response.json<InventoryDelta<Inventory>>()
      expect(change.vps).toEqual([])
      expect(change.health).toHaveLength(n)
      expect(response.rawPayload.length).toBeLessThan(n * 24 + 200)
      const updated = applyInventoryDelta(current, change)!
      expect(updated).toEqual((await get()).json())
      expect(applyInventoryDelta(updated, change)).toBeUndefined()
      db.exec("UPDATE vps SET last_health_status = 'up'")
      current = applyInventoryDelta(updated, (await get(updated.revision)).json())!
      expect(current).toEqual((await get()).json())
      expect(applyInventoryDelta(current, change)).toBeUndefined()
    }

    db.exec('UPDATE vps SET monitoringEnabled = 0 WHERE id <> \'v1\'')
    current = (await get()).json()
    for (const up of [false, true]) {
      probe.up = up
      const check = await runVpsUptimeChecks()
      expect(up ? check.newlyUp : check.newlyDown).toHaveLength(1)
      const delta = (await get(current.revision)).json<InventoryDelta<Inventory>>()
      expect(delta.health).toEqual([['v1', up ? 'up' : 'down']])
      current = applyInventoryDelta(current, delta)!
      expect(current).toEqual((await get()).json())
    }
  })

  it('scopes history, additions, shared access changes and revocations to their space', async () => {
    const space = spacesRepository.create({ name: 'Other', slug: 'other' }).id
    const row = vpsRepository.create({ providerId: 'prov-1', providerAccountId: 'acc-1' }, 'v1')
    getSqlite().exec(`INSERT INTO payments (id, type, date, amount, providerAccountId, vpsId)
      VALUES ('p', 'direct_vps_payment', '2026-01-01', 100, 'acc-1', 'v1')`)
    const main = (await get()).json<Inventory>()
    expect(main.payments).toEqual([])
    expect(main.syncLog).toEqual([])
    expect(main.activeTariffs).toEqual([])
    const history = '/api/inventory/v1/history'
    expect((await app.inject({ url: history })).json().payments).toHaveLength(1)
    const before = (await get(main.revision, space)).json<Inventory>()
    expect(before).toMatchObject({ spaceId: space, vps: [] })
    const grant = { vpsId: row.id, fromSpaceId: MAIN_SPACE_ID, toSpaceId: space }
    const shared = vpsGrantsRepository.create({ ...grant, permission: 'read' })
    const first = applyInventoryDelta(before, (await get(before.revision, space)).json())!
    expect(first.vps).toMatchObject([{ access: 'shared', providerAccountId: '', grantPermission: 'read' }])
    expect((await app.inject({ url: history, headers: { 'x-space-id': space } })).statusCode).toBe(404)
    vpsGrantsRepository.create({ ...grant, permission: 'write' })
    vpsRepository.update(row.id, { dns: 'changed' })
    const edit = applyInventoryDelta(first, (await get(first.revision, space)).json())!
    expect(edit.vps).toMatchObject([{ dns: 'changed', grantPermission: 'write' }])
    vpsGrantsRepository.delete(shared.id)
    expect(applyInventoryDelta(edit, (await get(edit.revision, space)).json())?.vps).toEqual([])
    expect((await get('expired', space)).json()).toEqual((await get('', space)).json())
  })

  it('keeps tariffs, the last 50 syncs and per-server payment dates scoped and separate', async () => {
    const space = spacesRepository.create({ name: 'Other', slug: 'other' }).id
    vpsRepository.create({ providerId: 'prov-1', providerAccountId: 'acc-1' }, 'v1')
    vpsGrantsRepository.create({ vpsId: 'v1', fromSpaceId: MAIN_SPACE_ID, toSpaceId: space, permission: 'read' })
    getSqlite().exec(`
      INSERT INTO payments (id, type, date, amount, providerAccountId, vpsId) VALUES
        ('new','direct','2026-03-02',20,'acc-1','v1'), ('old','direct','2026-02-01',10,'acc-1','v1'),
        ('topup','provider_balance_topup','2026-03-03',30,'acc-1',NULL);
      INSERT INTO active_tariffs(id, providerAccountId, providerId, externalId) VALUES ('t','acc-1','prov-1','1');
      WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<51)
      INSERT INTO sync_log(id, accountId, startedAt, status)
        SELECT 's'||i, 'acc-1', datetime('2026-01-01', '+'||i||' minutes'), 'ok' FROM seq
    `)
    const full = (await app.inject('/api/data')).json()
    expect(full.syncLog).toHaveLength(50)
    expect(full.activeTariffs).toHaveLength(1)
    const read = async (part: string, spaceId = MAIN_SPACE_ID) =>
      (await app.inject({ url: '/api/inventory/' + part, headers: { 'x-space-id': spaceId } })).json()
    expect(await read('sync-log')).toEqual(full.syncLog)
    expect(await read('tariffs')).toEqual(full.activeTariffs)
    expect(await read('payment-dates')).toEqual([{ vpsId: 'v1', date: '2026-03-02' }])
    for (const part of ['sync-log', 'tariffs', 'payment-dates']) expect(await read(part, space)).toEqual([])
  })

  it('applies manual and scheduled sync, including skipped updates and deleted rows', async () => {
    getSqlite().exec(`UPDATE provider_accounts SET apiCredentials = 'api:private';
      INSERT OR REPLACE INTO settings (id, spaceId, syncEnabled) VALUES ('settings-main', 'space-main', 1)`)
    vpsRepository.create({}, 'old')
    const original = (await get()).json<Inventory>()
    const sync = vi.spyOn(billmanagerAdapter, 'syncAccount').mockImplementation(async (_account, options) => {
      if (options?.skipTariffs) vpsRepository.delete('old')
      else vpsRepository.create({ ip: '192.0.2.1' }, 'new')
      return {
        vpsCount: 1, paymentsCount: 0, tariffsCount: 0, balance: null, newTariffs: [],
        syncSummary: { added: [], updated: [], paymentsAdded: 0 },
      }
    })
    expect((await app.inject({ method: 'POST', url: '/api/sync/acc-1', payload: {} })).statusCode).toBe(200)
    const manual = applyInventoryDelta(original, (await get(original.revision)).json())!
    expect(manual.vps).toHaveLength(2)
    expect(manual).toEqual((await get()).json())
    await runScheduledSync()
    expect(sync).toHaveBeenCalledTimes(2)
    const latest = (await get()).json<Inventory>()
    expect(latest.vps).toMatchObject([{ id: 'new' }])
    for (const base of [original, manual]) {
      const delta = (await get(base.revision)).json<InventoryDelta<Inventory>>()
      expect(applyInventoryDelta(base, delta)).toEqual(latest)
    }
  })
})
