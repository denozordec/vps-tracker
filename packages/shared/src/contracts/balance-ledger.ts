import { z } from 'zod'
import { calendarDate } from '../utils/paid-until.js'
import { periodError, servicePeriodFields, validServicePeriod } from './service-period.js'

const fields = z.object({
  ...servicePeriodFields,
  status: z.literal('posted').optional(),
  id: z.string().optional(),
  type: z.string().min(1).default('manual'),
  date: z.string().refine((value) => calendarDate(value) != null, 'Invalid date'),
  amount: z.union([z.number(), z.string().trim().min(1)]).pipe(z.coerce.number().finite().nonnegative()),
  currency: z.string().optional().default(''),
  direction: z.enum(['credit', 'debit']).optional(),
  providerAccountId: z.string().optional().default(''),
  vpsId: z.string().optional().default(''),
  note: z.string().optional().default(''),
})

export const balanceLedgerSchema = fields.refine(validServicePeriod, periodError)
export const balanceLedgerPatchSchema = fields.partial()
export type BalanceLedger = z.infer<typeof balanceLedgerSchema>
