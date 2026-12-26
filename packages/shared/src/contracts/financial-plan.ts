import { z } from 'zod'
import { operationDate, periodError, servicePeriodFields, validServicePeriod } from './service-period.js'

export const operationStatus = z.enum(['planned', 'posted', 'cancelled'])
export const planKind = z.enum(['payment', 'ledger'])
export const planFilters = z.object({ status: operationStatus.optional(), kind: planKind.optional() }).strict()
export const planPatch = z.record(z.unknown())
export const planDate = operationDate
const amount = z.number().finite().positive('Укажите положительную сумму')
export const planInput = z.object({
  ...servicePeriodFields,
  kind: planKind,
  providerAccountId: z.string().trim().min(1).max(128),
  vpsId: z.string().max(128).nullish(),
  date: planDate,
  amount,
  type: z.enum(['direct_vps_payment', 'provider_balance_topup', 'daily_debit', 'monthly_debit', 'manual']).default('manual'),
  direction: z.enum(['credit', 'debit']).nullish(),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/, 'Укажите код валюты').toUpperCase(),
  note: z.string().max(4000).nullish(),
}).strict().refine(validServicePeriod, periodError).refine(row => row.kind === 'ledger'
  ? row.type === 'manual' && !!row.direction
  : row.type !== 'manual' && !row.direction, 'Проверьте тип операции и направление')
export const confirmPlan = z.object({
  date: planDate,
  amount,
  postedId: z.string().trim().min(1).max(512).optional(),
}).strict()
export type ConfirmPlan = z.infer<typeof confirmPlan>
export type FinancialPlan = z.infer<typeof planInput> & {
  id: string
  status: z.infer<typeof operationStatus>
  postedId: string | null
}
