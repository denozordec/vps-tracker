export type ReportPeriod = '3m' | '6m' | '12m' | 'all'

/** Обе части сравнения заканчиваются на одном дне месяца или в конце короткого месяца. */
export function reportPeriod(period: ReportPeriod, today: Date) {
  const length = period === 'all' ? 12 : parseInt(period, 10)
  const year = today.getFullYear()
  const month = today.getMonth()
  const start = new Date(year, month - length + 1, 1)
  const priorStart = new Date(year, month - 2 * length + 1, 1)
  const last = new Date(year, month - length + 1, 0).getDate()
  const priorEnd = new Date(year, month - length, Math.min(today.getDate(), last))
  return { length, start, priorStart, priorEnd }
}
