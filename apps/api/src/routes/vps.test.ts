import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getDb, getSqlite, MAIN_SPACE_ID, runWithSpace, schema } from '@cfdm/db'
import { resetTestDb, seedTestProvider, seedTestProviderAccount } from '@cfdm/db/test-setup'
import { providerAccountsRepository } from '@cfdm/db/repositories/provider-accounts'
import { spacesRepository, vpsGrantsRepository } from '@cfdm/db/repositories/spaces'
import { vpsRepository } from '@cfdm/db/repositories/vps'
import { buildApp } from '../index.js'
import { syncFromBillmanager } from '../services/billmanager/sync.js'

vi.mock(import('../services/billmanager/operations.js'), async (importOriginal) => ({
  ...await importOriginal(),
  fetchVds: async () => [{
    id: '101', ip: '192.0.2.2', domain: 'test.example', item_status: 'Активен',
    item_status_orig: '2', cost: '300 RUB / Месяц',
  }],
  fetchPayments: async () => [],
  fetchDashboardInfo: async () => ({ balance: 0, currency: 'RUB', enoughmoneyto: '', realbalance: '0' }),
}))

describe('VPS API', () => {
  let app: Awaited<ReturnType<typeof buildApp>>

  beforeEach(async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    resetTestDb()
    seedTestProvider()
    seedTestProviderAccount()
    app = await buildApp()
  })

  afterEach(async () => {
    await app.close()
    closeDb()
    vi.unstubAllGlobals()
  })

  it('updates only supplied fields and clears overrides without changing the VPS', async () => {
    const original = vpsRepository.create({
      providerId: 'prov-1', providerAccountId: 'acc-1', project: 'Site',
      ip: '192.0.2.1', ipv6: '2001:db8::1', additionalIps: ['192.0.2.2'], dns: 'one.example',
      status: 'paused', vcpu: 4, monitoringEnabled: true, backupEnabled: true,
      tariffType: 'monthly', currency: 'RUB', monthlyRate: 300, paidUntil: '2026-03-16',
      notes: 'before', userOverrides: ['os'], customData: { label: 'main' },
    })
    const url = `/api/vps/${original.id}`
    const response = await app.inject({ method: 'PUT', url, payload: { notes: 'after' } })
    const expected = { ...original, notes: 'after', userOverrides: ['os', 'notes'] }
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual(expected)
    expect((await app.inject({ url: '/api/vps' })).json()).toEqual([expected])

    const cleared = await app.inject({ method: 'PUT', url, payload: { userOverrides: 'clear' } })
    expect(cleared.json()).toEqual({ ...expected, userOverrides: [] })
    expect(vpsRepository.get(original.id)).toEqual({ ...expected, userOverrides: [] })
  })

  it('distinguishes explicit clears, zero and false from missing or unchanged values', async () => {
    const original = vpsRepository.create({
      providerId: 'prov-1', providerAccountId: 'acc-1', additionalIps: ['192.0.2.2'],
      monitoringEnabled: true, backupEnabled: true, vcpu: 4, monthlyRate: 300, dailyRate: 1,
    })
    const response = await app.inject({
      method: 'PUT', url: `/api/vps/${original.id}`,
      payload: {
        providerId: '', providerAccountId: '', additionalIps: [], status: 'active',
        monitoringEnabled: false, backupEnabled: true, vcpu: 0, monthlyRate: '', dailyRate: 0,
      },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({
      ...original, providerId: null, providerAccountId: null, additionalIps: [],
      monitoringEnabled: false, vcpu: 0, monthlyRate: '', dailyRate: 0,
      userOverrides: ['dailyRate', 'monthlyRate', 'vcpu', 'monitoringEnabled'],
    })
    expect(vpsRepository.get(original.id)).toEqual(response.json())
  })

  it('protects only changed bulk statuses from sync until overrides are cleared', async () => {
    const account = providerAccountsRepository.getWithCredentials('acc-1')!
    const sync = () => syncFromBillmanager({
      ...account, apiBaseUrl: 'https://test.example', apiCredentials: 'a:b', apiType: 'billmanager',
    }, { skipTariffs: true })
    await sync()
    const [server] = vpsRepository.list()
    expect(server.status).toBe('active')
    const manual = vpsRepository.create({ userOverrides: ['city'] })
    const unchanged = vpsRepository.create({ status: 'paused' })
    getDb().insert(schema.vps).values({ id: 'legacy', status: 'active', userOverrides: null }).run()
    const pause = () => app.inject({
      method: 'PATCH', url: '/api/vps/bulk',
      payload: { ids: [server.id, manual.id, unchanged.id, 'legacy'], action: 'status', value: 'paused' },
    })
    expect((await pause()).json()).toEqual({ updated: 3, status: 'paused' })
    expect((await pause()).json()).toEqual({ updated: 0, status: 'paused' })
    expect(vpsRepository.get(manual.id)?.userOverrides).toEqual(['city', 'status'])
    expect(vpsRepository.get(unchanged.id)?.userOverrides).toEqual([])
    expect(vpsRepository.get('legacy')?.userOverrides).toEqual(['status'])
    vpsRepository.bulkStatus([manual.id], 'archived')
    expect(vpsRepository.get(manual.id)?.userOverrides).toEqual(['city', 'status'])
    await sync()
    expect(vpsRepository.get(server.id)).toMatchObject({ status: 'paused', userOverrides: ['status'] })
    const cleared = await app.inject({
      method: 'PUT', url: `/api/vps/${server.id}`, payload: { userOverrides: 'clear' },
    })
    expect(cleared.statusCode).toBe(200)
    await sync()
    expect(vpsRepository.get(server.id)).toMatchObject({ status: 'active', userOverrides: [] })
  })

  it('deletes free VPS, health checks and grants but only in the owning space', async () => {
    expect(getSqlite().pragma('foreign_keys', { simple: true })).toBe(1)
    const db = getDb()
    const free = vpsRepository.create({})
    const monitored = vpsRepository.create({})
    const space = spacesRepository.create({ name: 'Other', slug: 'other', kind: 'personal', ownerUserId: 'u' })
    const other = runWithSpace(space.id, () => vpsRepository.create({}))
    const grant = vpsGrantsRepository.create({
      vpsId: other.id, fromSpaceId: space.id, toSpaceId: MAIN_SPACE_ID, permission: 'write',
    })
    vpsGrantsRepository.create({
      vpsId: monitored.id, fromSpaceId: MAIN_SPACE_ID, toSpaceId: space.id, permission: 'read',
    })
    db.insert(schema.vpsHealthChecks).values({
      id: 'check-1', vpsId: monitored.id, checkedAt: '2026-03-16', status: 'up',
    }).run()
    expect((await app.inject({ method: 'DELETE', url: `/api/vps/${monitored.id}` })).statusCode).toBe(204)
    expect(vpsRepository.get(monitored.id)).toBeUndefined()
    expect(db.select().from(schema.vpsHealthChecks).all()).toEqual([])
    expect(vpsGrantsRepository.listToSpace(space.id)).toEqual([])
    const result = await app.inject({
      method: 'PATCH', url: '/api/vps/bulk', payload: { action: 'delete', ids: [other.id, free.id] },
    })
    expect(result.json()).toEqual({ deleted: 1 })
    expect(vpsRepository.get(free.id)).toBeUndefined()
    expect(vpsRepository.getAnySpace(other.id)).toBeDefined()
    expect(vpsGrantsRepository.listToSpace(MAIN_SPACE_ID)).toEqual([grant])
  })

  it('rolls back checks and grants if the final delete fails', () => {
    const server = vpsRepository.create({})
    const space = spacesRepository.create({ name: 'Other', slug: 'other', kind: 'personal', ownerUserId: 'u' })
    const grant = vpsGrantsRepository.create({
      vpsId: server.id, fromSpaceId: MAIN_SPACE_ID, toSpaceId: space.id, permission: 'read',
    })
    getDb().insert(schema.vpsHealthChecks).values({
      id: 'check-1', vpsId: server.id, checkedAt: '2026-03-16', status: 'up',
    }).run()
    getSqlite().exec(`CREATE TEMP TRIGGER fail_delete BEFORE DELETE ON vps
      BEGIN SELECT RAISE(ABORT, 'delete failed'); END`)
    expect(() => vpsRepository.bulkDelete([server.id])).toThrow()
    expect(vpsRepository.get(server.id)).toEqual(server)
    expect(getDb().select().from(schema.vpsHealthChecks).all()).toHaveLength(1)
    expect(vpsGrantsRepository.listToSpace(space.id)).toEqual([grant])
  })

  it('reports all financial blockers and leaves the entire selection intact', async () => {
    const db = getDb()
    const paid = vpsRepository.create({}, 'vps-paid')
    const debited = vpsRepository.create({}, 'vps-debited')
    const free = vpsRepository.create({}, 'vps-free')
    const payment = { id: 'payment', vpsId: paid.id, date: '2026-03-16', type: 'direct_vps_payment', amount: 300 }
    const entry = { id: 'entry', vpsId: debited.id, date: '2026-03-16', type: 'charge', amount: 50 }
    db.insert(schema.payments).values(payment).run()
    db.insert(schema.balanceLedger).values(entry).run()
    db.insert(schema.vpsHealthChecks).values({
      id: 'check-1', vpsId: free.id, checkedAt: '2026-03-16', status: 'up',
    }).run()
    for (const id of [paid.id, debited.id]) {
      const single = await app.inject({ method: 'DELETE', url: `/api/vps/${id}` })
      expect(single.statusCode).toBe(409)
      expect(single.json().error.message).toContain(id)
    }
    const bulk = await app.inject({
      method: 'PATCH', url: '/api/vps/bulk',
      payload: { action: 'delete', ids: [free.id, paid.id, debited.id] },
    })
    expect(bulk.statusCode).toBe(409)
    expect(bulk.json().error).toMatchObject({
      code: 'CONFLICT', message: expect.stringMatching(/архив/i),
      dependencies: { payments: [paid.id], balanceLedger: [debited.id] },
    })
    expect(vpsRepository.list()).toHaveLength(3)
    expect(db.select().from(schema.payments).all()).toMatchObject([payment])
    expect(db.select().from(schema.balanceLedger).all()).toMatchObject([entry])
    expect(db.select().from(schema.vpsHealthChecks).all()).toHaveLength(1)
  })
})
