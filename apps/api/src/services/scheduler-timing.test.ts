import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getCurrentSpaceId, getDb, schema } from '@cfdm/db'
import { settingsRepository } from '@cfdm/db/repositories/settings'
import { spacesRepository } from '@cfdm/db/repositories/spaces'
import { resetTestDb } from '@cfdm/db/test-setup'
import * as rules from './notifications/rules.js'
import * as engine from './notifications/engine.js'
import * as uptime from './uptime-check.js'
import * as cfdm from './cfdm-sync.js'
import { billmanagerAdapter } from './providers/index.js'
import { runAccountSync, SyncInProgressError } from './providers/sync-job.js'
import { resetSchedulerState, startScheduler, stopScheduler } from './scheduler.js'

const minute = 60_000
const start = Date.UTC(2026, 0, 1)
const result = {
  vpsCount: 0, paymentsCount: 0, tariffsCount: 0, balance: null,
  syncSummary: { added: [], updated: [], paymentsAdded: 0 }, newTariffs: [],
}

function addAccount(spaceId: string, id = spaceId) {
  const providerId = `provider-${spaceId}`
  getDb().insert(schema.providerAccounts).values({
    id, spaceId, providerId, name: id, apiCredentials: 'test',
  }).run()
  return { id, spaceId }
}

function addSpace(id: string, sync = 60, tariffs = 60) {
  spacesRepository.create({ id, name: id, slug: id })
  settingsRepository.upsertForSpace(id, {
    syncEnabled: true, syncIntervalMinutes: sync, syncTariffsIntervalMinutes: tariffs,
    notifyIntervalMinutes: sync, uptimeCheckIntervalMinutes: sync, notifyNewTariffsEnabled: true,
  })
  getDb().insert(schema.providers).values({
    id: `provider-${id}`, spaceId: id, name: id, apiType: 'billmanager', apiBaseUrl: 'https://host.test',
  }).run()
  return addAccount(id)
}

describe('scheduler timing', () => {
  const calls = new Map<string, number[]>()
  function record(job: string, id = getCurrentSpaceId()) {
    const key = `${job}:${id}`
    const times = calls.get(key) ?? []
    times.push((Date.now() - start) / minute)
    calls.set(key, times)
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: start })
    resetTestDb()
    resetSchedulerState()
    calls.clear()
    vi.spyOn(rules, 'buildPaymentExpiryNotification').mockImplementation(() => {
      record('notify')
      return null
    })
    vi.spyOn(uptime, 'runVpsUptimeChecks').mockImplementation(async () => {
      record('uptime')
      return { checked: 0, down: 0, newlyDown: [], newlyUp: [] }
    })
    vi.spyOn(cfdm, 'requestCfdmFullSync').mockImplementation(async () => {
      record('cfdm')
      return { ok: true }
    })
    vi.spyOn(billmanagerAdapter, 'syncAccount').mockImplementation(async (account, opts) => {
      const { id } = account as { id: string }
      if (!opts?.skipVpsPayments) record('sync', id)
      if (!opts?.skipTariffs) record('tariffs', id)
      return result
    })
  })

  afterEach(() => {
    stopScheduler()
    vi.restoreAllMocks()
    vi.useRealTimers()
    closeDb()
  })

  it.each([60, 1440])('loads tariffs every %i min alongside slow hourly VPS sync', async (tariffs) => {
    const account = addSpace('one', 60, tariffs)
    const publish = vi.spyOn(engine, 'publishNotification').mockResolvedValue('sent')
    vi.mocked(billmanagerAdapter.syncAccount).mockImplementation(async (_, opts) => {
      if (!opts?.skipVpsPayments) {
        record('sync')
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
      if (opts?.skipTariffs) return result
      return { ...result, newTariffs: [{ name: 'new', price: '1', providerId: 'provider-one' }] }
    })
    startScheduler()
    await vi.advanceTimersByTimeAsync(60 * minute)
    await expect(runAccountSync(billmanagerAdapter, account)).rejects.toThrow(SyncInProgressError)
    const duration = Math.max(180, tariffs)
    await vi.advanceTimersByTimeAsync((duration - 60) * minute + 1000)
    expect(calls.get('sync:one')).toHaveLength(duration / 60)
    expect(publish.mock.calls.map(([, payload]) => payload.event)).toEqual(
      Array(duration / tariffs).fill('new_tariffs'),
    )
  })

  it('retries only the account held by a manual sync', async () => {
    const busy = addSpace('busy')
    addAccount('busy', 'other')
    startScheduler()
    await vi.advanceTimersByTimeAsync(59 * minute)
    let release!: () => void
    vi.mocked(billmanagerAdapter.syncAccount).mockImplementationOnce(
      () => new Promise((resolve) => { release = () => resolve(result) }),
    )
    const manual = runAccountSync(billmanagerAdapter, busy)
    await vi.advanceTimersByTimeAsync(minute)
    release()
    await manual
    await vi.advanceTimersByTimeAsync(60 * minute)
    for (const job of ['sync', 'tariffs']) {
      expect(calls.get(`${job}:busy`)).toEqual([61, 120])
      expect(calls.get(`${job}:other`)).toEqual([60, 120])
    }
  })

  it('uses independent space intervals and delays only the first provider syncs', async () => {
    addSpace('one', 45, 75)
    addSpace('two', 60, 60)
    settingsRepository.upsertForSpace('one', { uptimeCheckIntervalMinutes: 3 })
    settingsRepository.upsertForSpace('two', { uptimeCheckIntervalMinutes: 5 })
    startScheduler()
    await vi.advanceTimersByTimeAsync(180 * minute)
    expect(calls.get('uptime:one')).toEqual(Array.from({ length: 61 }, (_, i) => i * 3))
    expect(calls.get('uptime:two')).toEqual(Array.from({ length: 37 }, (_, i) => i * 5))
    expect(calls.get('notify:one')).toEqual([0, 45, 90, 135, 180])
    expect(calls.get('notify:two')).toEqual([0, 60, 120, 180])
    expect(calls.get('sync:one')).toEqual([45, 90, 135, 180])
    expect(calls.get('sync:two')).toEqual([60, 120, 180])
    expect(calls.get('tariffs:one')).toEqual([75, 150])
    expect(calls.get('tariffs:two')).toEqual([60, 120, 180])
  })

  it('defers tariffs behind a long sync without blocking another space or shifting deadlines', async () => {
    addSpace('slow', 45)
    vi.mocked(billmanagerAdapter.syncAccount).mockImplementationOnce(async () => {
      record('sync')
      await new Promise((resolve) => setTimeout(resolve, 25.5 * minute))
      return result
    })
    startScheduler()
    await vi.advanceTimersByTimeAsync(5 * minute)
    addSpace('other')
    startScheduler()
    await vi.advanceTimersByTimeAsync(115 * minute)
    expect(calls.get('sync:slow')).toEqual([45, 90])
    expect(calls.get('tariffs:slow')).toEqual([71, 120])
    expect(calls.get('sync:other')).toEqual([65])
    expect(calls.get('tariffs:other')).toEqual([65])
  })

  it('stops work in the trash and resumes after restore without restarting', async () => {
    addSpace('active')
    addSpace('restored')
    settingsRepository.upsertForSpace('restored', {
      integrationEnabled: true, integrationToken: 'test', cfdmApiUrl: 'https://cfdm.test',
    })
    startScheduler()
    await vi.advanceTimersByTimeAsync(60 * minute)
    spacesRepository.softDelete('restored')
    await vi.advanceTimersByTimeAsync(60 * minute)
    spacesRepository.restore('restored')
    await vi.advanceTimersByTimeAsync(60 * minute)
    for (const job of ['sync', 'tariffs', 'notify', 'uptime', 'cfdm']) {
      const times = calls.get(`${job}:restored`)!
      expect(times).toContain(60)
      expect(times.some(t => t > 60 && t <= 120)).toBe(false)
      expect(times.some(t => t > 120)).toBe(true)
    }
    expect(calls.get('sync:active')).toEqual([60, 120, 180])
    expect(calls.get('tariffs:active')).toEqual([60, 120, 180])
  })
})
