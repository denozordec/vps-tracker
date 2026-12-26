import { z } from 'zod'
import { localDateKey } from '../utils/paid-until.js'
import { operationDate } from './service-period.js'

export const tariffChangeSchema = z.object({
  effectiveFrom: operationDate.refine(value => value <= localDateKey(), 'Дата должна быть не позже сегодняшней'),
  tariffType: z.enum(['daily', 'monthly']),
  billingState: z.enum(['paid', 'free', 'unknown']).optional(),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).toUpperCase(),
  dailyRate: z.number().finite().nonnegative().nullish(),
  monthlyRate: z.number().finite().nonnegative().nullish(),
}).refine(row => (row.tariffType === 'daily' ? row.dailyRate : row.monthlyRate) != null,
  'Укажите ставку для выбранного типа тарифа')

export type TariffChangeInput = z.infer<typeof tariffChangeSchema>
