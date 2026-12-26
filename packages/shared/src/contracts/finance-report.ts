import { z } from 'zod'
import { calendarDate } from '../utils/paid-until.js'

const project = z.string().trim().min(1).max(256)
export const financeQuery = z.object({
  today: z.string().length(10).refine(day => !!calendarDate(day)).optional(),
  zone: z.string().max(80).refine(zone => {
    try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true } catch { return false }
  }).optional(),
  project: z.union([project, z.array(project).max(250)]).optional(),
  mode: z.enum(['current','historical']).default('current'),
  year: z.coerce.number().int().min(1000).max(9999).optional(),
  period: z.enum(['3m','6m','12m','all']).default('3m'),
  detail: z.enum(['0','1','current']).default('0'),
  revision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
})

export interface ExpensePeriod {
  start: string
  end: string
  count: number
  months: number
  total: number | null
  missing: string[]
}

type Group = { key: string; name: string; color?: string | null; expense: number | null }
type TypeTotal = { type: string; amount: number | null }

export interface ReportSummary {
  current: ExpensePeriod
  previous: ExpensePeriod | null
  change: number | null
  trend: { month: string; priorMonth: string; amount: number | null; prior: number | null }[]
  projects: Group[]
  providers: Group[]
  types: TypeTotal[]
  paymentTypes: TypeTotal[]
  paymentTotal: number | null
  paymentMonths: { month: string; amount: number | null }[]
  operationCount: number
  selectedRows: number
  currency: string
}

export interface AnnualCharts {
  year: number
  years: number[]
  payments: (number | null)[]
  expenses: (number | null)[]
  expenseCount: number
  currency: string
}
