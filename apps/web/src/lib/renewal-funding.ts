import { isFreeTariff, roundMoney } from '@cfdm/shared/utils/billing'
import { accountBalanceApi } from './account'
import type { RenewalSchedule } from './finance-renewals'
import { toIsoCurrency } from './format'
import type { DataSnapshot } from '@/types/entities'

export type Funding = {
  id: string
  name: string
  provider?: string
  firstShortfall: Date | null
  firstGap: number | null
  balance: number | null
  currency: string
  count: number
  required: number
  gap: number | null
  state: 'short' | 'covered' | 'check'
  reason?: string
  updated?: string | null
}

export function fundingForSchedule(data: DataSnapshot, schedule: RenewalSchedule, checkedAt = +schedule.today) {
  const balances = new Map(data.providerAccounts.map(a => [a.id, a]))
  const daily = new Set(data.vps.filter(v => v.status === 'active' && v.tariffType === 'daily' && !isFreeTariff(v)).map(v => v.providerAccountId))
  const accounts = new Map<string, Funding>()
  // Остаток общий для аккаунта. Поиск и выбор даты не должны освобождать деньги других VPS.
  for (const { vps, currency, date, provider } of schedule.rows) {
    if (isFreeTariff(vps)) continue
    const id = vps.providerAccountId
    const a = balances.get(id)
    let group = accounts.get(id)
    if (!group) {
      const updated = a?.balanceUpdatedAt
      const age = updated ? checkedAt - Date.parse(updated) : NaN
      const balance = a ? accountBalanceApi(a) : null
      group = {
        id, name: a?.name || id || 'Без аккаунта', provider, firstShortfall: null, firstGap: null,
        currency: toIsoCurrency(a?.balance_currency?.trim() || a?.balanceCurrency?.trim() || a?.currency || 'XXX'), balance, updated,
        required: 0, count: 0, gap: null, state: 'check',
        reason: daily.has(id) ? 'На аккаунте есть суточные списания. Срок рассчитан по расходу всего аккаунта.'
          : balance == null ? 'Нет баланса от хостера'
          : !Number.isFinite(age) ? 'Неизвестна дата обновления баланса'
          : age > 48 * 3600000 ? 'Баланс не обновлялся более 48 часов'
          : undefined,
      }
      accounts.set(id, group)
    }
    group.count++
    if (!vps.currency || group.currency === 'XXX' || currency !== group.currency) group.reason ??= 'Проверьте валюты баланса и тарифа'
    if (!(Number(vps.monthlyRate) > 0) || !Number.isFinite(Number(vps.monthlyRate))) group.reason ??= 'Неизвестна месячная ставка'
    if (group.reason || group.balance == null) {
      group.firstShortfall = null
      group.firstGap = null
      continue
    }
    group.required = roundMoney(group.required + Number(vps.monthlyRate))
    // Строки графика идут по дате. Объединяем все списания первого дня с дефицитом.
    if (group.required > group.balance) {
      group.firstShortfall ??= date
      if (group.firstShortfall.getTime() === date.getTime()) group.firstGap = roundMoney(group.required - group.balance)
    }
  }
  for (const group of accounts.values()) {
    if (group.reason || group.balance == null) continue
    group.gap = Math.max(0, roundMoney(group.required - group.balance))
    group.state = group.gap > 0 ? 'short' : 'covered'
  }
  return accounts
}

export function topUpTotals(accounts: Map<string, Funding>) {
  const totals = new Map<string, number>()
  for (const { currency, gap } of accounts.values()) {
    if (gap != null && gap > 0) totals.set(currency, roundMoney((totals.get(currency) ?? 0) + gap))
  }
  return totals
}
