import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getSqlite } from '@cfdm/db'
import { resetTestDb, seedTestProvider, seedTestProviderAccount } from '@cfdm/db/test-setup'
import { buildApp } from '../index.js'

const userApi = (data: unknown) => ({ status: 'ok', data })
const fourVps = (data: unknown) => ({ error: false, data })
const unavailable = () => Response.json(
  { status: 'error', status_msg: 'secret', message: 'secret' },
  { status: 503, statusText: 'secret' },
)

let app: Awaited<ReturnType<typeof buildApp>>
beforeAll(async () => {
  resetTestDb()
  app = await buildApp()
})
afterAll(async () => {
  await app.close()
  closeDb()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

function sync(onlyTariffs = true) {
  return app.inject({ method: 'POST', url: '/api/sync/acc-1', payload: { onlyTariffs } })
}

function tariffs() {
  return getSqlite().prepare('SELECT externalId FROM active_tariffs').all()
}

function syncLog() {
  return getSqlite().prepare('SELECT status, error, summary FROM sync_log').get()
}

describe.each([
  ['billmanager', 'vds.order'],
  ['4vps', '/getTarifList'],
  ['macloud', '/server-group'],
  ['vdsina', '/server-group'],
  ['ruvds', '/v2/tariffs'],
  ['veesp', '/category'],
])('синхронизация тарифов %s', (type, catalog) => {
  beforeEach(() => {
    resetTestDb()
    seedTestProvider()
    seedTestProviderAccount()
    const db = getSqlite()
    db.prepare('UPDATE providers SET apiType = ?').run(type)
    db.exec(`
      UPDATE provider_accounts SET apiCredentials = '123:secret';
      INSERT INTO active_tariffs (id, providerId, providerAccountId, externalId)
      VALUES ('old', 'prov-1', 'acc-1', 'old')
    `)
  })

  it('при HTTP 503 сохраняет каталог и сообщает об ошибке без данных хостера', async () => {
    const fetchMock = vi.fn(async () => unavailable())
    vi.stubGlobal('fetch', fetchMock)
    const res = await sync()
    expect(fetchMock).toHaveBeenCalled()
    expect(res.statusCode).toBeGreaterThanOrEqual(500)
    expect(res.json()).toMatchObject({ ok: false, error: expect.stringMatching(/тариф/i) })
    expect(syncLog()).toMatchObject({ status: 'error', error: res.json().error })
    expect(JSON.stringify(syncLog())).not.toContain('secret')
    expect(res.body).not.toContain('secret')
    expect(tariffs()).toEqual([{ externalId: 'old' }])
  })

  it.each([0, 1])('успешный ответ, получено тарифов — %i', async (count) => {
    const items = count ? [{ id: 7, name: 'Plan', pricelist: '7' }] : []
    const responses: Record<string, unknown> = {
      'vds.order': { list: { tariflist: items } },
      '/getTarifList': fourVps({ tarifList: { 1: { presets: items } } }),
      '/getDcList': fourVps({ dcList: {} }),
      '/server-group': userApi([{ id: 1 }]),
      '/server-plan/1': userApi(items),
      '/v2/tariffs': { vps: items },
      '/v2/datacenters': { datacenters: [] },
      '/login': { token: 'jwt' },
      '/category': { categories: [{ id: 1, name: 'VPS' }] },
      '/category/1/product': { products: items },
    }
    const requests: string[] = []
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(input)
      const key = url.searchParams.get('func') ?? url.pathname
      requests.push(key)
      return Response.json(responses[key])
    })
    const res = await sync()
    expect(requests).toContain(catalog)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ ok: true, synced: { tariffsCount: count } })
    expect(syncLog()).toMatchObject({ status: 'ok', error: null })
    expect(tariffs()).toEqual([{ externalId: count ? '7' : 'old' }])
  })

  it('при полной синхронизации обновляет баланс даже при сбое загрузки тарифов', async () => {
    const responses: Record<string, unknown> = {
      'dashboard.info': { dashboard: [{ balance: '42' }] },
      '/userBalance': fourVps({ userBalance: 42 }),
      '/account.balance': userApi({ real: 42 }),
      '/v2/balance': { amount: 42 },
      '/login': { token: 'jwt' },
      '/balance': { acc_credit: 42 },
    }
    const failed = vi.fn(unavailable)
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(input)
      const key = url.searchParams.get('func') ?? url.pathname
      if (key === catalog) return failed()
      return Response.json(responses[key] ?? userApi([]))
    })
    const res = await sync(false)
    expect(failed).toHaveBeenCalled()
    expect(res.statusCode).toBe(200)
    expect(getSqlite().prepare('SELECT balance_api FROM provider_accounts').get()).toEqual({ balance_api: 42 })
    expect(tariffs()).toEqual([{ externalId: 'old' }])
  })

  if (type === 'veesp') {
    it('не заменяет каталог неполным списком при отказе одной категории', async () => {
      vi.stubGlobal('fetch', async (input: string) => {
        switch (new URL(input).pathname) {
          case '/login': return Response.json({ token: 'jwt' })
          case '/category': return Response.json({ categories: [{ id: 1, name: 'VPS' }, { id: 2, name: 'VPS' }] })
          case '/category/1/product': return Response.json({ products: [{ id: 7 }] })
          default: return unavailable()
        }
      })
      const res = await sync()
      expect(res.json().ok).toBe(false)
      expect(syncLog()).toMatchObject({ status: 'error' })
      expect(tariffs()).toEqual([{ externalId: 'old' }])
    })
  }
})
