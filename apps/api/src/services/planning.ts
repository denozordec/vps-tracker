import { getCurrentSpaceId, getSqlite } from '@cfdm/db'
import { accountBalanceApi } from '@cfdm/shared/utils/account-balance'
import type { RatesData } from '@cfdm/shared/utils/billing'
import { estimatedBalances } from '@cfdm/shared/utils/estimated-balance'
import { financeDay, financeOperations, isExpense, type FinanceOperation } from '@cfdm/shared/utils/finance'
import { calendarDate, localDateKey, type PaidUntilVps } from '@cfdm/shared/utils/paid-until'
import { shiftDay, type PlanningSnapshot, type TariffChange } from '@cfdm/shared/utils/planning'
import { dataRevision } from './revisions.js'

type Inventory = Pick<PlanningSnapshot, 'providerAccounts' | 'providers' | 'settings'> & {
  vps: (PaidUntilVps & { providerId: string | null; createdAt?: string | null })[]
}

// Entries expire with the bounded dashboard snapshot. Never retain the operation rows.
type Cached = { key: string; from: number; until: number; estimates: ReturnType<typeof estimatedBalances> }
const cache = new WeakMap<Inventory, Cached>()

// Keep the price in effect on the first day as well as later changes.
function tariffs(from: string, to: string, starts?: Map<string, string>) {
  const periods = starts ? 'SELECT key AS id, value AS day FROM json_each(@starts)'
    : 'SELECT id, @from AS day FROM vps WHERE spaceId=@space'
  return getSqlite().prepare(`WITH periods AS (${periods})
    SELECT h.* FROM periods p CROSS JOIN vps_tariff_history h
    WHERE h.spaceId=@space AND h.vpsId=p.id AND h.effectiveFrom<=@to
    AND h.effectiveFrom>=coalesce((
      SELECT max(prev.effectiveFrom) FROM vps_tariff_history prev
      WHERE prev.spaceId=@space AND prev.vpsId=p.id AND prev.effectiveFrom<=p.day
    ), p.day)`)
    .all({ space: getCurrentSpaceId(), from, to, starts: starts ? JSON.stringify(Object.fromEntries(starts)) : null }) as TariffChange[]
}

// Fetch the counterpart by ID even outside the range. A mirror may supply the VPS or service dates.
function operations(from: Date, to: Date, reconcile: boolean) {
  const payments: FinanceOperation[] = []
  const balanceLedger: FinanceOperation[] = []
  const range = `spaceId=@space AND date>=@low AND date<@high
    AND (length(date)<>10 OR (date${reconcile ? '>=' : '>'}@from AND date<=@to))`
  const candidates = ['payments', 'balance_ledger'].map(table =>
    `SELECT id FROM ${table} WHERE ${range}` + (reconcile ? `
      UNION SELECT id FROM ${table} WHERE spaceId=@space AND serviceFrom<=@to AND serviceUntil>=@from` : ''),
  ).join(' UNION ')
  const fields = 'id,spaceId,type,date,providerAccountId,vpsId,currency,amount,serviceFrom,serviceUntil,fxRate,fxBase,fxDate,fxSource'
  const rows = getSqlite().prepare(`WITH candidates(operationId) AS (${candidates})
    SELECT ${fields}, NULL AS direction, 0 AS ledger FROM candidates CROSS JOIN payments WHERE id=operationId AND spaceId=@space
    UNION ALL
    SELECT ${fields}, direction, 1 FROM candidates CROSS JOIN balance_ledger WHERE id=operationId AND spaceId=@space
    ORDER BY date DESC`).all({
    space: getCurrentSpaceId(), from: localDateKey(from), to: localDateKey(to),
    // ISO offsets on both sides of the date line can shift the written day by two.
    low: localDateKey(shiftDay(from, -2)), high: localDateKey(shiftDay(to, 3)),
  }) as (FinanceOperation & { ledger: number })[]
  for (const { ledger, direction, ...row } of rows) {
    if (ledger) balanceLedger.push({ ...row, direction })
    else payments.push(row)
  }
  return { payments, balanceLedger }
}

export function planningEstimates(snapshot: Inventory, rates: RatesData | null, now: Date) {
  const today = localDateKey(now)
  const key = JSON.stringify([dataRevision(undefined, 'finance'), today, rates])
  const cached = cache.get(snapshot)
  if (cached?.key === key && cached.from <= +now && +now < cached.until) return cached.estimates
  let until = +shiftDay(now, 1)
  function checkFuture(date?: string | null) {
    if (!date || date.length === 10) return
    const timestamp = Date.parse(date)
    if (timestamp > +now && timestamp < until) until = timestamp
  }
  let first = today
  const starts = new Map<string, string>()
  const ledgerOnly: string[] = []
  for (const account of snapshot.providerAccounts) {
    if (accountBalanceApi(account) == null) {
      ledgerOnly.push(account.id)
      continue
    }
    checkFuture(account.balanceUpdatedAt)
    const date = calendarDate(account.balanceUpdatedAt)
    if (!date || date > now) continue
    const day = localDateKey(date)
    starts.set(account.id, day)
    if (day < first) first = day
  }
  const rows = starts.size ? operations(calendarDate(first)!, now, false) : { payments: [], balanceLedger: [] }
  if (ledgerOnly.length) {
    // No API baseline exists for these accounts. Their entire posted ledger is authoritative.
    rows.balanceLedger = rows.balanceLedger.filter(row => starts.has(row.providerAccountId ?? ''))
    const ledger = getSqlite().prepare(`SELECT id,spaceId,type,date,amount,currency,direction,providerAccountId
      FROM balance_ledger WHERE spaceId=? AND providerAccountId IN (SELECT value FROM json_each(?))
      AND date<? ORDER BY date DESC`).all(getCurrentSpaceId(), JSON.stringify(ledgerOnly),
      localDateKey(shiftDay(now, 3))) as FinanceOperation[]
    for (const row of ledger) rows.balanceLedger.push(row)
  }
  const periods = new Map<string, string>()
  if (first < today) {
    for (const vps of snapshot.vps) {
      const start = starts.get(vps.providerAccountId ?? '')
      if (start && start < today) periods.set(vps.id, start)
    }
  }
  const history = periods.size ? tariffs(first, today, periods) : []
  for (const row of rows.payments) checkFuture(row.date)
  for (const row of rows.balanceLedger) checkFuture(row.date)
  const vps = snapshot.vps.map(v => ({ ...v, providerId: v.providerId ?? '', providerAccountId: v.providerAccountId ?? '' }))
  const estimates = estimatedBalances({ ...snapshot, vps, ...rows }, rates, history, now)
  cache.set(snapshot, { key, from: +now, until, estimates })
  return estimates
}

export function reconciliationInputs(from: string, to: string, zone: string, now: Date) {
  const day = financeDay(zone)
  const today = calendarDate(day(now.toISOString()))!
  const rows = operations(calendarDate(from)!, calendarDate(to)!, true)
  for (const items of [rows.payments, rows.balanceLedger]) {
    for (const row of items) row.date = day(row.date) ?? ''
  }
  const payments: FinanceOperation[] = []
  const balanceLedger: FinanceOperation[] = []
  for (const { row } of financeOperations(rows.payments, rows.balanceLedger, today)) {
    if (!isExpense(row)) continue
    const overlaps = row.serviceFrom && row.serviceUntil && row.serviceFrom <= row.serviceUntil
      ? row.serviceFrom <= to && row.serviceUntil >= from
      : row.date >= from && row.date <= to
    if (overlaps) ('direction' in row ? balanceLedger : payments).push(row)
  }
  return { payments, balanceLedger, history: tariffs(from, to) }
}
