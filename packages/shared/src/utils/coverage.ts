import { convertVpsMonthlyBurnToBase, hasTariffRate, isFreeTariff, roundMoney, type Provider, type RatesData } from './billing.js'
import { toIsoCurrency } from './currency.js'
import { calendarDate, type PaidUntilVps } from './paid-until.js'

export const coverageLabels = {
  rate: 'Нет ставки',
  currency: 'Нет валюты',
  fx: 'Нет курса',
  date: 'Нет срока продления',
}

export type VpsCoverage = {
  total: number
  included: number
  percent: number | null
  partialAmount: number | null
  missing: Record<keyof typeof coverageLabels, string[]>
}

/** Сначала фильтруем выборку, затем проверяем все причины для каждого активного VPS. */
export function vpsCoverage(
  snapshot: {
    vps: (PaidUntilVps & { providerId?: string | null })[]
    providers: (Provider & { id: string })[]
    settings: { baseCurrency?: string | null }[]
  },
  rates: RatesData | null,
  forecast = false,
): VpsCoverage {
  const providers = new Map(snapshot.providers.map(p => [p.id, p]))
  const missing: VpsCoverage['missing'] = { rate: [], currency: [], fx: [], date: [] }
  let total = 0
  let included = 0
  let amount = 0
  for (const vps of snapshot.vps) {
    if (vps.status !== 'active') continue
    total++
    const provider = providers.get(vps.providerId ?? '')
    const currency = vps.currency?.trim() || provider?.baseCurrency?.trim()
    const hasCurrency = currency && toIsoCurrency(currency) !== 'XXX'
    const hasRate = hasTariffRate(vps, forecast)
    const hasDate = !forecast || vps.tariffType === 'daily' || isFreeTariff(vps) || !!calendarDate(vps.paidUntil)
    if (!hasRate) missing.rate.push(vps.id)
    if (!hasCurrency) missing.currency.push(vps.id)
    if (!hasDate) missing.date.push(vps.id)
    if (!hasRate || !hasCurrency) continue
    const value = convertVpsMonthlyBurnToBase(vps, provider, snapshot.settings, rates)
    if (!Number.isFinite(value)) missing.fx.push(vps.id)
    else if (hasDate) {
      included++
      amount += value
    }
  }
  return {
    total, included, missing,
    percent: total ? roundMoney(100 * included / total) : null,
    partialAmount: included ? roundMoney(amount) : null,
  }
}
