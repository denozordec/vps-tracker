import { roundMoney } from '@cfdm/shared/utils/billing'
import type { PaidUntilContext } from './paid-until'
import { fundingForSchedule } from './renewal-funding'
import { buildRenewalSchedule, type RenewalSchedule } from './finance-renewals'
import type { DataSnapshot, RatesData } from '@/types/entities'

export function monthlyEstimate(rows: RenewalSchedule['rows']) {
  if (rows.some(row => !Number.isFinite(row.cost) || row.cost <= 0)) return null
  return roundMoney(rows.reduce((sum, row) => sum + row.cost, 0))
}

export function expiryWeek(data: DataSnapshot, rates: RatesData | null, today: Date, estimates?: PaidUntilContext['estimates'],
  checkedAt?: number) {
  const schedule = buildRenewalSchedule(data, rates, today, 7, { tone: 'soon' }, estimates)
  const accounts = fundingForSchedule(data, schedule, checkedAt)
  return { ...schedule, total: monthlyEstimate(schedule.rows), accounts }
}

export type ExpiryWeek = ReturnType<typeof expiryWeek>
