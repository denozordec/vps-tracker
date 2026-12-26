import { accountBalanceApi, accountBalanceCurrency } from './account-balance.js'
import { toIsoCurrency } from './currency.js'
import { isSyncApiType } from '../contracts/provider.js'
import { calendarDaysBetween, ledgerBalances, paidUntilDates, type PaidUntilContext } from './paid-until.js'

export const STALE_SYNC_HOURS = 48

export interface HealthProvider {
  id: string
  apiType?: string | null
  apiBaseUrl?: string | null
}

export interface HealthProviderAccount {
  id: string
  providerId: string
  balance_api?: number | null
  balanceApi?: number | null
  balance_currency?: string | null
  balanceCurrency?: string | null
  currency?: string | null
  apiCredentialsSet?: boolean
  lastOkSyncAt?: string | null
  balanceAlertBelow?: number | null
}

export interface HealthBalanceLedgerRow {
  date?: string | null
  providerAccountId?: string | null
  direction?: string | null
  amount?: number | string | null
  currency?: string | null
}

export interface HealthSyncLogRow {
  accountId: string
  status?: string | null
  finishedAt?: string | null
}

export interface InventoryIssue {
  key: string
  title: string
  count: number
  to: string
  hint?: string
}

export interface InventoryHealthInput extends PaidUntilContext {
  providerAccounts: HealthProviderAccount[]
  providers?: HealthProvider[]
  balanceLedger: HealthBalanceLedgerRow[]
  syncLog?: HealthSyncLogRow[]
}

function balanceMismatch(account: HealthProviderAccount, ledger?: number): boolean {
  const apiBalance = accountBalanceApi(account)
  if (apiBalance == null || ledger == null || !Number.isFinite(ledger)) return false
  if (account.currency?.trim() && toIsoCurrency(account.currency) !== toIsoCurrency(accountBalanceCurrency(account))) return false
  const diff = Math.abs(apiBalance - ledger)
  const tol = Math.max(10, Math.abs(apiBalance) * 0.05)
  return diff > tol
}

export function accountHasApiLedgerMismatch(
  account: HealthProviderAccount,
  balanceLedger: HealthBalanceLedgerRow[],
  now = new Date(),
): boolean {
  return balanceMismatch(account, ledgerBalances([account], balanceLedger, now).get(account.id))
}

export function lastOkSyncFinishedAt(
  accountId: string,
  syncLog: HealthSyncLogRow[] = [],
): number | null {
  const rows = syncLog.filter((r) => r.accountId === accountId && r.status === 'ok' && r.finishedAt)
  let best: number | null = null
  for (const r of rows) {
    const t = new Date(r.finishedAt as string).getTime()
    if (!Number.isNaN(t) && (best == null || t > best)) best = t
  }
  return best
}

export function expiryStats(input: PaidUntilContext, now = input.now ?? new Date()) {
  let minRunwayDays: number | null = null
  let overdue = 0
  let expiringWithin7Days = 0
  for (const date of paidUntilDates({ ...input, now }).values()) {
    const days = calendarDaysBetween(date, now)
    if (days < 0) overdue++
    else if (days <= 7) expiringWithin7Days++
    minRunwayDays = Math.min(minRunwayDays ?? Infinity, Math.max(0, days))
  }
  return { minRunwayDays, overdue, expiringWithin7Days }
}

export function countExpiringWithin7Days(input: InventoryHealthInput, now = input.now ?? new Date()): number {
  return expiryStats(input, now).expiringWithin7Days
}

export function isLowBalance(a: HealthProviderAccount): boolean {
  const threshold = Number(a.balanceAlertBelow)
  const balance = accountBalanceApi(a)
  return Number.isFinite(threshold) && threshold > 0 && balance != null && balance < threshold
}

export function computeInventoryHealth(input: InventoryHealthInput, expiry = expiryStats(input)): InventoryIssue[] {
  const { vps, providerAccounts, providers = [], balanceLedger, syncLog = [], now = new Date() } = input
  const issues: InventoryIssue[] = []

  const noRate = vps.filter((v) => {
    if (v.status !== 'active') return false
    const dr = Number(v.dailyRate || 0)
    const mr = Number(v.monthlyRate || 0)
    const noMoney = (!Number.isFinite(dr) || dr <= 0) && (!Number.isFinite(mr) || mr <= 0)
    const noCur = !(v.currency || '').trim()
    return noMoney || noCur
  })
  if (noRate.length) {
    issues.push({ key: 'no-rate', title: 'Нет ставки или валюты', count: noRate.length, to: '/vps?health=no-rate' })
  }

  if (expiry.overdue) {
    issues.push({
      key: 'paid-overdue',
      title: 'Просрочена оплата (оценка)',
      count: expiry.overdue,
      to: '/vps?health=paid-overdue',
    })
  }

  if (expiry.expiringWithin7Days) {
    issues.push({
      key: 'expiring-soon',
      title: 'Истекает в течение 7 дней',
      count: expiry.expiringWithin7Days,
      to: '/vps?health=expiring-soon',
    })
  }

  const staleAccounts = getStaleSyncAccountIds(providerAccounts, providers, syncLog, now)
  if (staleAccounts.length) {
    issues.push({
      key: 'stale-sync',
      title: `Нет успешного синка > ${STALE_SYNC_HOURS} ч`,
      count: staleAccounts.length,
      to: '/accounts?health=stale-sync',
      hint: 'Проверьте API и журнал синхронизации',
    })
  }

  const lowBalanceAccounts = providerAccounts.filter(isLowBalance)
  if (lowBalanceAccounts.length) {
    issues.push({
      key: 'low-balance',
      title: 'Низкий баланс аккаунта',
      count: lowBalanceAccounts.length,
      to: '/accounts?health=low-balance',
    })
  }

  const mismatchAccounts = getBalanceMismatchAccountIds(providerAccounts, balanceLedger, now)
  if (mismatchAccounts.length) {
    issues.push({
      key: 'balance-mismatch',
      title: 'Баланс API и ledger расходятся',
      count: mismatchAccounts.length,
      to: '/accounts?health=balance-mismatch',
      hint: 'Считается только если в журнале «Баланс и списания» есть движения по аккаунту',
    })
  }

  return issues
}

export function countInventoryIssues(input: InventoryHealthInput): number {
  return computeInventoryHealth(input).length
}

export function getStaleSyncAccountIds(
  providerAccounts: HealthProviderAccount[],
  providers: HealthProvider[],
  syncLog: HealthSyncLogRow[] = [],
  now = new Date(),
): string[] {
  const providerById = new Map(providers.map((p) => [p.id, p]))
  const syncAccounts = providerAccounts.filter((a) => {
    const p = providerById.get(a.providerId)
    return isSyncApiType(p?.apiType) && Boolean((p?.apiBaseUrl || '').trim()) && a.apiCredentialsSet
  })
  const staleMs = STALE_SYNC_HOURS * 60 * 60 * 1000
  return syncAccounts
    .filter((a) => {
      const t = a.lastOkSyncAt === undefined
        ? lastOkSyncFinishedAt(a.id, syncLog)
        : Date.parse(a.lastOkSyncAt ?? '')
      if (t == null || !Number.isFinite(t)) return true
      return now.getTime() - t > staleMs
    })
    .map((a) => a.id)
}

export function getBalanceMismatchAccountIds(
  providerAccounts: HealthProviderAccount[],
  balanceLedger: HealthBalanceLedgerRow[],
  now = new Date(),
): string[] {
  const balances = ledgerBalances(providerAccounts, balanceLedger, now)
  return providerAccounts.filter((a) => balanceMismatch(a, balances.get(a.id))).map((a) => a.id)
}
