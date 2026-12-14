import { z } from 'zod'
import { calendarDate } from '../utils/paid-until.js'

export const paymentSchema = z.object({
  id: z.string().optional(),
  type: z.string().min(1, 'Type is required'),
  date: z.string().refine((value) => calendarDate(value) != null, 'Invalid date'),
  amount: z.union([z.number(), z.string().trim().min(1)]).pipe(z.coerce.number().finite().nonnegative()),
  currency: z.string().optional().default(''),
  providerAccountId: z.string().optional().default(''),
  vpsId: z.string().optional().default(''),
  note: z.string().optional().default(''),
})

export type Payment = z.infer<typeof paymentSchema>
