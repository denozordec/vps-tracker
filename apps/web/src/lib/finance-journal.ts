import { z } from 'zod'
import { MoneySum } from '@cfdm/shared/utils/money'
import { operationStatus } from '@cfdm/shared/contracts/financial-plan'
import { journalTotals } from '@cfdm/shared/contracts/finance-journal'
import { effectiveAccountBalanceCurrency } from './account'
import { canonicalPaymentType, localDateKey, paymentTypeLabel } from './format'
import { calendarDate } from './paid-until'
import type { transactionAmounts } from './chart-analytics'
import type { BalanceLedgerRow, DataSnapshot, Payment } from '@/types/entities'

type Money = ReturnType<typeof transactionAmounts>
export type Entry = (Payment | BalanceLedgerRow) & { currentRate?: number | null; currentBase?: string }
const id = z.string().trim().min(1).max(128).optional().catch(undefined)
const date = z.string().length(10).refine(v => !!calendarDate(v)).optional().catch(undefined)
const common = z.object({
  provider: id, account: id, currency: z.string().regex(/^[A-Z]{3}$/).optional().catch(undefined),
  from: date, to: date, vps: id, project: id, status: operationStatus.optional().catch(undefined),
})
export const paymentSearch = common.extend({
  kind: z.enum(['direct', 'topup', 'charges']).optional().catch(undefined),
})
export const ledgerSearch = common.extend({
  kind: z.enum(['credit', 'debit']).optional().catch(undefined),
  view: z.literal('reconcile').optional().catch(undefined),
})
export type JournalFilters = Omit<z.infer<typeof paymentSearch>, 'kind'> & {
  kind?: z.infer<typeof ledgerSearch>['kind'] | z.infer<typeof paymentSearch>['kind']
}

export function journalContext(data: DataSnapshot | undefined, filter: JournalFilters) {
  const server = data?.vps.find(v => v.id === filter.vps)
  const accountId = filter.account || server?.providerAccountId
  const candidates = data?.providerAccounts.filter(a => (!filter.provider || a.providerId === filter.provider)
    && (!accountId || a.id === accountId))
  const account = candidates?.length === 1 ? candidates[0] : undefined
  const provider = data?.providers.find(p => p.id === account?.providerId)
  const base = data?.settings[0]?.baseCurrency || 'RUB'
  return {
    providerAccountId: account?.id || '',
    vpsId: server && account?.id === server.providerAccountId ? server.id : '',
    currency: account ? effectiveAccountBalanceCurrency(account, provider, base) : base,
  }
}

function group(row: Entry) {
  if ('direction' in row) return row.direction
  const type = canonicalPaymentType(row.type)
  if (type === 'provider_balance_topup') return 'topup'
  return type === 'direct_vps_payment' ? 'direct' : 'charges'
}

function operation(row: Entry) {
  return 'direction' in row ? (row.direction === 'credit' ? 'Приход' : 'Списание') : paymentTypeLabel(row.type)
}

export function journalSelection<T extends Entry>(entries: T[], data: DataSnapshot, money: Money, filter: JournalFilters, query: string) {
  const rows: T[] = []
  const counts = { all: 0, direct: 0, topup: 0, charges: 0, credit: 0, debit: 0 }
  const totals = journalTotals()
  const servers = new Map(data.vps.map(v => [v.id, v]))
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  for (const row of entries) {
    const account = money.accounts.get(row.providerAccountId)
    if (filter.provider && filter.provider !== account?.providerId) continue
    if (filter.account && filter.account !== row.providerAccountId) continue
    const server = 'vpsId' in row && row.vpsId ? servers.get(row.vpsId) : undefined
    if (filter.vps && filter.vps !== server?.id) continue
    if (filter.project && filter.project !== server?.project) continue
    const currency = money.transactionCurrency(row)
    if (filter.currency && filter.currency !== currency) continue
    if (filter.from || filter.to) {
      const parsed = calendarDate(row.date)
      if (!parsed) continue
      const day = localDateKey(parsed)
      if ((filter.from && day < filter.from) || (filter.to && day > filter.to)) continue
    }
    const kind = group(row)
    if (terms.length) {
      const haystack = [row.id, 'externalId' in row && row.externalId, account?.name,
        account && money.providerById.get(account.providerId)?.name, server?.ip, server?.dns,
        server?.project, operation(row), kind === 'direct' ? 'оплата vps' : '', row.note, currency,
        row.date, row.amount, String(row.amount).replace('.', ',')].filter(v => v !== false).join(' ').toLowerCase()
      if (!terms.every(term => haystack.includes(term))) continue
    }
    counts.all++
    counts[kind]++
    if (filter.kind && filter.kind !== kind) continue
    rows.push(row)
    totals.add(kind, row.amount, currency, money.transactionRate(row))
  }
  return { rows, counts, ...totals.result() }
}

export function journalExport(rows: Entry[], data: DataSnapshot, money: Money, status: JournalFilters['status'] = 'posted') {
  const servers = new Map(data.vps.map(v => [v.id, v]))
  const base = rows[0]?.currentBase ?? (data.settings[0]?.baseCurrency || 'RUB').toUpperCase()
  return rows.map(row => {
    const account = money.accounts.get(row.providerAccountId)
    const server = 'vpsId' in row && row.vpsId ? servers.get(row.vpsId) : undefined
    const rate = row.currentRate === undefined ? money.transactionRate(row) : row.currentRate
    const value = new MoneySum().add(row.amount, rate).rounded()
    const date = calendarDate(row.date)
    const sign = 'direction' in row && row.direction === 'debit' ? -1 : 1
    return {
      ID: row.id, Дата: date ? localDateKey(date) : row.date, 'Исходная дата': row.date, Операция: operation(row),
      Статус: { posted: 'Проведено', planned: 'Запланировано', cancelled: 'Отменено' }[status],
      'Начало услуги': row.serviceFrom ?? '', 'Конец услуги': row.serviceUntil ?? '',
      Хостер: (account && money.providerById.get(account.providerId)?.name) || '',
      Аккаунт: account?.name || row.providerAccountId, 'ID аккаунта': row.providerAccountId,
      'Внешний ID': 'direction' in row ? '' : row.externalId ?? '',
      VPS: server?.dns || server?.ip || '', IP: server?.ip ?? '', Проект: server?.project ?? '',
      Сумма: sign * row.amount, Валюта: money.transactionCurrency(row), Курс: rate ?? 'Нет курса',
      ['Сумма в ' + base]: Number.isFinite(value) ? sign * value : '', Заметка: row.note || '',
    }
  })
}
