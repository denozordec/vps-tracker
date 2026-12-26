import { eq, getTableColumns, isNull } from 'drizzle-orm'
import { getDb, getSqlite, pruneOldLogs, schema, runWithSpaceAsync, MAIN_SPACE_ID } from '@cfdm/db'
import { spacesRepository } from '@cfdm/db/repositories/spaces'
import { normalizeRatesPayload } from '@cfdm/shared/utils/billing'
import { fetchSavedRates } from './rates.js'
import { eventEnabled } from './notifications/types.js'

import { resolveSyncAccount, getProviderAdapter, type SyncReadyAccount } from './providers/index.js'
import { runAccountSync, SyncInProgressError } from './providers/sync-job.js'
import { runVpsUptimeChecks } from './uptime-check.js'
import { notifyCfdmVpsEvent } from './cfdm-notify.js'
import { requestCfdmFullSync } from './cfdm-sync.js'
import { publishMany, publishNotification } from './notifications/engine.js'
import {
  buildLowBalanceNotification,
  buildNewTariffsNotification,
  buildPaymentExpiryNotification,
  buildSyncDigestNotification,
  buildVpsHealthNotification,
  paymentExpirySnapshot,
} from './notifications/rules.js'

/** Pull bindings from CFDM → vps_domains (domains on VPS). */
export const CFDM_SYNC_INTERVAL_MINUTES = 15

let schedulerIntervalId: ReturnType<typeof setInterval> | null = null
let retentionIntervalId: ReturnType<typeof setInterval> | null = null
const RETENTION_INTERVAL_MS = 24 * 60 * 60 * 1000

type SettingsRow = typeof schema.settings.$inferSelect

interface SyncableAccountEntry {
  account: SyncReadyAccount
  apiType: string
  providerName: string
}

function getSyncableAccounts(spaceId: string): SyncableAccountEntry[] {
  const db = getDb()
  const rows = db.select().from(schema.providerAccounts).where(eq(schema.providerAccounts.spaceId, spaceId)).all()
  const providers = db
    .select()
    .from(schema.providers)
    .where(eq(schema.providers.spaceId, spaceId))
    .all()
  const providerById = new Map(providers.map((p) => [p.id, p]))
  return rows
    .map((a) => {
      const provider = providerById.get(a.providerId)
      if (!provider?.apiBaseUrl?.trim() || !provider.apiType?.trim()) return null
      const resolved = resolveSyncAccount(a, provider)
      return resolved ? { ...resolved, providerName: provider.name } : null
    })
    .filter((e): e is SyncableAccountEntry => e != null)
}

function activeSettings(): SettingsRow[] {
  return getDb()
    .select(getTableColumns(schema.settings))
    .from(schema.settings)
    .innerJoin(schema.spaces, eq(schema.settings.spaceId, schema.spaces.id))
    .where(isNull(schema.spaces.deletedAt))
    .all()
}

function spaceIntervals(s: SettingsRow) {
  return {
    notify: Math.max(15, Number(s.notifyIntervalMinutes) || 60),
    uptime: Math.max(1, Number(s.uptimeCheckIntervalMinutes) || 5),
    sync: Math.max(15, Number(s.syncIntervalMinutes) || 60),
    tariffs: Math.max(60, Number(s.syncTariffsIntervalMinutes) || 1440),
    cfdm: CFDM_SYNC_INTERVAL_MINUTES,
  }
}

const runningJobs = new Set<string>()

/** A tick that finds the previous run of the same job still going is skipped, not stacked. */
async function exclusive(job: string, fn: () => Promise<void>): Promise<void> {
  if (runningJobs.has(job)) {
    console.warn(`Scheduler: ${job} ещё выполняется — тик пропущен`)
    return
  }
  runningJobs.add(job)
  try {
    await fn()
  } finally {
    runningJobs.delete(job)
  }
}

type Job = keyof ReturnType<typeof spaceIntervals>
type SyncParts = { sync: boolean; tariffs: boolean }

interface SpaceSchedule {
  last: Partial<Record<Job, number>>
  retry: Map<string, SyncParts>
}

const schedules = new Map<string, SpaceSchedule>()

/** Advance from the scheduled time, even if a tick was late. Never replay missed intervals. */
function due(schedule: SpaceSchedule, job: Job, minutes: number, now: number, delayFirst = false) {
  const last = schedule.last[job]
  if (last == null) {
    schedule.last[job] = now
    return !delayFirst
  }
  const interval = minutes * 60_000
  if (now - last < interval) return false
  schedule.last[job] = now - ((now - last) % interval)
  return true
}

export function resetSchedulerState(): void {
  runningJobs.clear()
  schedules.clear()
}

export const runNotificationTick = () => runJobs('notify')
export const runScheduledSync = () => runJobs('sync')
export const runScheduledSyncTariffs = () => runJobs('tariffs')
export const runScheduledUptimeChecks = () => runJobs('uptime')
export const runScheduledCfdmSync = () => runJobs('cfdm')
export const runRetention = () =>
  exclusive('retention', async () => {
    const r = pruneOldLogs(getSqlite())
    const total = r.notificationLog + r.syncLog + r.vpsHealthChecks + r.staleSyncs
    if (total > 0) console.log('Retention:', JSON.stringify(r))
  })

async function notificationTick(settings: SettingsRow): Promise<void> {
  const now = new Date()
  const snapshot = paymentExpirySnapshot(now)
  const url = settings.ratesUrl?.trim()
  const rates = url && snapshot.needsRates && eventEnabled(settings, 'payment_expiry')
    ? normalizeRatesPayload(await fetchSavedRates(url).catch(() => null)) : null
  const payload = buildPaymentExpiryNotification(now, rates, snapshot)
  if (payload) await publishNotification(settings, payload)
}

async function scheduledSync(
  settings: SettingsRow,
  schedule: SpaceSchedule,
  requested: SyncParts,
): Promise<void> {
  const spaceId = settings.spaceId || MAIN_SPACE_ID
  const entries = getSyncableAccounts(spaceId)
  const digestLines: string[] = []
  const lowBalanceLines: string[] = []
  const retry = schedule.retry
  schedule.retry = new Map()

  for (const { account, apiType, providerName } of entries) {
    const pending = retry.get(account.id)
    const sync = requested.sync || !!pending?.sync
    const tariffs = requested.tariffs || !!pending?.tariffs
    if (!sync && !tariffs) continue
    // The space may have been deleted while a previous account was syncing.
    if (!spacesRepository.get(spaceId)) return
    try {
      const result = await runAccountSync(getProviderAdapter(apiType), account, {
        skipTariffs: !tariffs,
        skipVpsPayments: !sync,
      })
      if (sync) {
        const s = result.syncSummary
        const parts: string[] = []
        if (s.added?.length) parts.push(`+${s.added.length} VPS`)
        if (s.updated?.length) parts.push(`изм. ${s.updated.length}`)
        if (result.paymentsCount) parts.push(`платежи +${result.paymentsCount}`)
        digestLines.push(
          `✓ ${account.name}: ${parts.length ? parts.join(', ') : 'без изменений'}`,
        )

        const apiBal = result.balance?.balance
        const threshold = account.balanceAlertBelow
        if (
          settings.notifyLowBalanceEnabled &&
          threshold != null &&
          Number.isFinite(Number(threshold)) && Number(threshold) > 0 &&
          apiBal != null &&
          Number.isFinite(Number(apiBal)) &&
          Number(apiBal) < Number(threshold)
        ) {
          const cur =
            result.balance?.currency || account.balanceCurrency || account.currency || ''
          lowBalanceLines.push(`• ${account.name}: ${apiBal} ${cur} (порог ${threshold})`)
        }
      }
      if (tariffs && settings.notifyNewTariffsEnabled && result.newTariffs?.length) {
        const payload = buildNewTariffsNotification(
          providerName || account.name || '-',
          result.newTariffs.map((t) => ({ name: t.name, price: t.price })),
        )
        if (payload) await publishNotification(settings, payload)
      }
    } catch (err) {
      if (err instanceof SyncInProgressError) {
        schedule.retry.set(account.id, { sync, tariffs })
        continue
      }
      const message = err instanceof Error ? err.message : 'ошибка'
      if (sync) digestLines.push(`✗ ${account.name}: ${message}`)
      if (tariffs) console.warn(`Sync tariffs failed for account ${account.id}:`, message)
    }
  }

  if (digestLines.length) {
    await publishMany(settings, [
      buildSyncDigestNotification(digestLines),
      buildLowBalanceNotification(lowBalanceLines),
    ])
  }
}

async function scheduledUptimeChecks(settings: SettingsRow): Promise<void> {
  const { newlyDown, newlyUp } = await runVpsUptimeChecks()
  await publishMany(settings, [
    buildVpsHealthNotification(
      'vps_down',
      newlyDown.map((h) => ({ id: h.id, label: h.label })),
    ),
    buildVpsHealthNotification(
      'vps_up',
      newlyUp.map((h) => ({ id: h.id, label: h.label })),
    ),
  ])
  if (newlyDown.length > 0) {
    void notifyCfdmVpsEvent(
      'vps_down',
      newlyDown.map((h) => h.id),
    )
  }
}

function spaceHasCfdmPullConfig(settings: SettingsRow): boolean {
  return (
    Boolean(settings.integrationEnabled) &&
    Boolean(settings.integrationToken?.trim()) &&
    Boolean(settings.cfdmApiUrl?.trim())
  )
}

async function scheduledCfdmSync(settings: SettingsRow): Promise<void> {
  const result = await requestCfdmFullSync()
  if (!result.ok) {
    console.warn(`CFDM scheduled sync [${settings.spaceId}]:`, result.error ?? 'unknown error')
    return
  }
  console.log(`CFDM scheduled sync [${settings.spaceId}]: ${result.count ?? 0} bindings`)
}

async function runJobs(only?: Job, startup = false): Promise<void> {
  const now = Date.now()
  const rows = activeSettings()
  if (startup) console.log(`Scheduler: checking deadlines every minute, spaces=${rows.length}`)
  const active = new Set(rows.map((s) => s.spaceId))
  for (const id of schedules.keys()) {
    if (!active.has(id)) schedules.delete(id)
  }

  const tasks: Promise<void>[] = []
  for (const settings of rows) {
    const spaceId = settings.spaceId || MAIN_SPACE_ID
    const schedule: SpaceSchedule = schedules.get(spaceId) ?? { last: {}, retry: new Map() }
    schedules.set(spaceId, schedule)
    const intervals = spaceIntervals(settings)

    function run(job: Job, fn: () => Promise<void>) {
      const key = `${job}:${spaceId}`
      tasks.push(exclusive(key, async () => {
        try {
          await runWithSpaceAsync(spaceId, fn)
        } catch (err) {
          console.warn(`Scheduled ${job} error [${spaceId}]:`, err instanceof Error ? err.message : err)
        }
      }))
    }

    function ready(job: Job) {
      if (only && job !== only) return false
      const delayFirst = startup && (job === 'sync' || job === 'tariffs')
      return due(schedule, job, intervals[job], now, delayFirst)
    }

    if (ready('notify')) run('notify', () => notificationTick(settings))
    if (ready('uptime')) run('uptime', () => scheduledUptimeChecks(settings))
    if (spaceHasCfdmPullConfig(settings) && ready('cfdm')) {
      run('cfdm', () => scheduledCfdmSync(settings))
    }

    if (!settings.syncEnabled) {
      delete schedule.last.sync
      delete schedule.last.tariffs
      schedule.retry.clear()
      continue
    }
    if (only && only !== 'sync' && only !== 'tariffs') continue
    // Both operations share the account lock. Keep their deadlines pending until it is free.
    if (runningJobs.has(`sync:${spaceId}`)) continue
    const sync = ready('sync')
    const tariffs = ready('tariffs')
    if (sync || tariffs || schedule.retry.size) {
      run('sync', () => scheduledSync(settings, schedule, { sync, tariffs }))
    }
  }
  await Promise.all(tasks)
}

function tick(startup = false): void {
  void runJobs(undefined, startup).catch((err) => console.warn('Scheduler error:', err))
}

export function startScheduler(): void {
  stopScheduler()
  schedulerIntervalId = setInterval(() => tick(), 60_000)
  retentionIntervalId = setInterval(() => void runRetention(), RETENTION_INTERVAL_MS)
  tick(true)
  void runRetention()
}

export function stopScheduler(): void {
  if (schedulerIntervalId) clearInterval(schedulerIntervalId)
  schedulerIntervalId = null
  if (retentionIntervalId) clearInterval(retentionIntervalId)
  retentionIntervalId = null
}

export function restartScheduler(): void {
  startScheduler()
}
