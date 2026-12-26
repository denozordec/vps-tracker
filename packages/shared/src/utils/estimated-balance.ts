import { accountBalanceApi, accountBalanceCurrency } from './account-balance.js'
import { hasTariffRate, type RatesData } from './billing.js'
import { toIsoCurrency } from './currency.js'
import { financeOperations, isExpense, transactionAmounts } from './finance.js'
import { calendarDate, calendarDaysBetween, localDateKey } from './paid-until.js'
import { baseValue, groupTariffs, shiftDay, tariffIntervals, type PlanningSnapshot, type TariffChange } from './planning.js'

export type EstimatedBalance = {
  amount: number | null
  currency: string | null
  reason?: string
  assumedRate?: boolean
}

/** Остаток в валюте снимка. Точность сохраняем до расчёта числа оплаченных дней. */
export function estimatedBalances(data: PlanningSnapshot, rates: RatesData | null, history: TariffChange[], now: Date) {
  const estimates = new Map<string, EstimatedBalance>()
  const today = shiftDay(now, 0)
  const tariffs = groupTariffs(history)
  const money = transactionAmounts(data, rates)
  const starts = new Map<string, Date>()
  const covered = new Map<string, Set<string>>()
  let earliest = today
  for (const account of data.providerAccounts) {
    const raw = accountBalanceCurrency(account, money.providerById.get(account.providerId), '')
    const currency = raw ? toIsoCurrency(raw) : null
    const amount = accountBalanceApi(account)
    const timestamp = account.balanceUpdatedAt ?? ''
    const start = calendarDate(timestamp)
    const reason = amount == null ? 'Нет баланса API'
      : !start ? 'Нет даты обновления'
      : start > today || (timestamp.length > 10 && Date.parse(timestamp) > +now) ? 'Дата обновления в будущем'
      : !currency || currency === 'XXX' ? 'Нет валюты баланса' : undefined
    estimates.set(account.id, { amount: reason ? null : amount, currency, reason })
    if (!reason && start) {
      starts.set(account.id, start)
      if (start < earliest) earliest = start
    }
  }
  if (!starts.size) return estimates

  function adjust(id: string, value: number, currency?: string | null) {
    const estimate = estimates.get(id)!
    if (estimate.amount == null) return
    const provider = money.providerById.get(money.accounts.get(id)!.providerId)
    const same = !!currency && toIsoCurrency(currency) === estimate.currency
    const unit = same ? 1 : baseValue(1, estimate.currency, provider, data, rates)
    const converted = same ? value : baseValue(value, currency, provider, data, rates)
    if (!unit || converted == null) {
      estimate.reason = !currency || currency === 'XXX' ? 'Нет валюты' : 'Нет курса'
      estimate.amount = null
    } else estimate.amount += converted / unit
  }

  // Прямая оплата не меняет счёт сама по себе. Если есть реальное движение, учитываем его из журнала.
  const payments = data.payments.filter(row => row.type !== 'direct_vps_payment')
  for (const { row, date } of financeOperations(payments, data.balanceLedger, now, earliest)) {
    const id = row.providerAccountId
    if (!id || !starts.has(id)) continue
    const updatedAt = money.accounts.get(id)!.balanceUpdatedAt!
    const start = starts.get(id)!
    // Дату без времени в день снимка нельзя надёжно отнести к последующим движениям.
    const postedAt = row.date.length === 10 ? +date : Date.parse(row.date)
    if (postedAt <= (updatedAt.length === 10 ? +start : Date.parse(updatedAt)) || postedAt > +now) continue
    const expense = isExpense(row)
    adjust(id, expense ? -row.amount : row.amount, money.transactionCurrency(row))
    if (expense && row.type === 'daily_debit') {
      const key = JSON.stringify([id, row.vpsId || ''])
      const days = covered.get(key) ?? new Set<string>()
      // Без отдельного периода услуги списание закрывает предыдущие расчётные сутки.
      const from = calendarDate(row.serviceFrom) ?? shiftDay(date, -1)
      const until = calendarDate(row.serviceUntil) ?? from
      for (let day = from < start ? start : from; day <= until && day < today; day = shiftDay(day, 1)) {
        days.add(localDateKey(day))
      }
      covered.set(key, days)
    }
  }

  for (const vps of data.vps) {
    const id = vps.providerAccountId
    const estimate = estimates.get(id)
    const asOf = starts.get(id)
    if (!asOf || estimate?.amount == null || vps.status !== 'active') continue
    const created = calendarDate(vps.createdAt)
    const start = created && created > asOf ? created : asOf
    if (start >= today) continue
    const changes = tariffs.get(vps.id) ?? []
    const intervals = tariffIntervals(changes, start, today)
    if (!intervals.length || intervals[0].start > start) {
      if (changes.length) {
        estimate.reason = 'Нет истории за весь период'
        estimate.amount = null
        continue
      }
      if (vps.tariffType === 'daily') estimate.assumedRate = true
      intervals.push({ change: { ...vps, effectiveFrom: localDateKey(start), vpsId: vps.id, source: 'current' }, start, end: today })
    }
    const posted = new Set([
      ...covered.get(JSON.stringify([id, ''])) ?? [],
      ...covered.get(JSON.stringify([id, vps.id])) ?? [],
    ])
    for (const interval of intervals) {
      const { change, start, end } = interval
      if (change.tariffType === 'monthly') continue
      let days = calendarDaysBetween(end, start)
      const from = localDateKey(start)
      const until = localDateKey(end)
      for (const day of posted) if (day >= from && day < until) days--
      if (!days) continue
      if (!hasTariffRate(change, true)) {
        estimate.reason = 'Нет суточной ставки'
        estimate.amount = null
        break
      }
      adjust(id, -days * Number(change.dailyRate), change.currency?.trim() || money.providerById.get(vps.providerId)?.baseCurrency)
    }
  }
  return estimates
}
