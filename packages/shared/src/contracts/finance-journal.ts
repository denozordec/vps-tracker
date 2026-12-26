import { z } from 'zod'
import { operationStatus, planDate } from './financial-plan.js'
import { financeQuery } from './finance-report.js'
import { MoneySum } from '../utils/money.js'

const id = z.string().trim().min(1).max(128).optional()
export const journalQuery = z.object({
  provider: id, account: id, vps: id, project: id,
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  from: planDate.optional(), to: planDate.optional(), zone: financeQuery.shape.zone,
  kind: z.enum(['direct', 'topup', 'charges', 'credit', 'debit']).optional(),
  status: operationStatus.default('posted'),
  q: z.string().trim().max(256).default(''),
  sort: z.enum(['date', 'type', 'account', 'amount', 'note']).default('date'),
  order: z.enum(['asc', 'desc']).default('desc'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(2147483647).default(0),
  export: z.literal('1').optional(),
}).strict().refine(f => !f.from || !f.to || f.from <= f.to, 'Начало периода позже окончания')

export type JournalQuery = z.infer<typeof journalQuery>
export type JournalKind = NonNullable<JournalQuery['kind']>
export type JournalPage<T> = {
  rows: T[]
  counts: Record<JournalKind | 'all', number>
  sums: Record<JournalKind, number | null>
  total: number | null
  missing: number
  originals: [string, number][]
  matched: number
  size: number
  currencies: string[]
  recent: { count: number, total: number | null }
}

export function journalTotals() {
  const sums = { direct: new MoneySum(), topup: new MoneySum(), charges: new MoneySum(), credit: new MoneySum(), debit: new MoneySum() }
  const total = new MoneySum()
  const originals = new Map<string, MoneySum>()
  let missing = 0
  return {
    add(kind: JournalKind, amount: number, currency: string, rate: number | null, count = 1) {
      if (rate == null && amount !== 0) missing += count
      const signed = kind === 'debit' ? -amount : amount
      originals.set(currency, (originals.get(currency) ?? new MoneySum()).add(signed, 1, count))
      sums[kind].add(amount, rate, count)
      total.add(signed, rate, count)
    },
    result() {
      return {
        missing, total: total.rounded(),
        originals: new Map([...originals].map(([key, sum]) => [key, sum.rounded()])),
        sums: {
          credit: sums.credit.rounded(), debit: sums.debit.rounded(), direct: sums.direct.rounded(),
          topup: sums.topup.rounded(), charges: sums.charges.rounded(),
        },
      }
    },
  }
}

export const paymentLabels: Record<string, string> = {
  direct_vps_payment: 'Прямой платеж за VPS',
  provider_balance_topup: 'Пополнение баланса хостера',
  topup: 'Пополнение баланса хостера',
  daily_debit: 'Ежедневное списание',
  monthly_debit: 'Ежемесячное списание',
}
export function paymentTypeLabel(type: string): string {
  return paymentLabels[type.trim()] ?? type
}
