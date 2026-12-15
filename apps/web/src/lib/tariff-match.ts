import { roundMoney } from '@cfdm/shared/utils/billing'
import { convertWithProviderRate, resolveCountryCode, toIsoCurrency, vpsTariffMonthlyBurn } from '@/lib/format'
import type { ActiveTariff, DataSnapshot, RatesData, Vps } from '@/types/entities'

const normalized = (text?: string) => text?.trim().toLowerCase() || ''
const countryKey = (name?: string) => resolveCountryCode(name) || normalized(name)
const positive = (n?: number): n is number => n != null && Number.isFinite(n) && n > 0

export type TariffMatch = {
  tariff: ActiveTariff
  hoster: string
  account: string
  monthly: number
  difference: number
  annualDifference: number
  sameCountry: boolean
  locationChange: string
}

export function matchTariffs(snapshot: DataSnapshot, vps: Vps, rates: RatesData | null) {
  const { settings } = snapshot
  const base = toIsoCurrency(settings[0]?.baseCurrency || 'RUB')
  const providers = new Map(snapshot.providers.map(p => [p.id, p]))
  const accounts = new Map(snapshot.providerAccounts.map(a => [a.id, a]))
  const price = (amount: number | undefined, currency: string | undefined, providerId: string) => {
    if (!positive(amount) || !currency?.trim() || toIsoCurrency(currency) === 'XXX' || base === 'XXX') return null
    const converted = convertWithProviderRate(amount, currency, providers.get(providerId), settings, rates)
    const monthly = roundMoney(converted.value)
    return converted.source !== 'no-rates' && positive(monthly) ? monthly : null
  }
  const current = price(vpsTariffMonthlyBurn(vps), vps.currency, vps.providerId)
  const rows: TariffMatch[] = []
  const result = { rows, current, base, missingPrices: 0, issue: '' }
  if (vps.status !== 'active') result.issue = 'Для подбора нужен действующий VPS.'
  else if (!positive(vps.vcpu) || !positive(vps.ramGb) || !positive(vps.diskGb)
    || !normalized(vps.diskType) || !normalized(vps.virtualization)) {
    result.issue = 'Не хватает данных о ресурсах, типе диска или виртуализации VPS.'
  } else if (current == null) result.issue = 'Нет текущей цены, валюты или курса для сравнения.'
  if (result.issue || current == null) return result

  const seen = new Set<string>()
  for (const tariff of snapshot.activeTariffs) {
    const account = accounts.get(tariff.providerAccountId)
    if (!account || (tariff.providerId && tariff.providerId !== account.providerId)) continue
    const provider = providers.get(account.providerId)
    if (!provider || tariff.orderAvailable !== true
      || !positive(tariff.vcpu) || tariff.vcpu < vps.vcpu
      || !positive(tariff.ramGb) || tariff.ramGb < vps.ramGb
      || !positive(tariff.diskGb) || tariff.diskGb < vps.diskGb
      || normalized(tariff.diskType) !== normalized(vps.diskType)
      || normalized(tariff.virtualization) !== normalized(vps.virtualization)) continue
    if (tariff.providerAccountId === vps.providerAccountId && vps.externalId && vps.externalId === tariff.externalId) continue

    const monthly = price(tariff.monthlyRate, tariff.currency, provider.id)
    if (monthly == null) {
      result.missingPrices++
      continue
    }
    const country = countryKey(tariff.country)
    const city = normalized(tariff.location)
    const knownCountry = !!country && !!countryKey(vps.country)
    const knownCity = !!city && !!normalized(vps.city)
    const sameCountry = knownCountry && country === countryKey(vps.country)
    const sameCity = knownCity && city === normalized(vps.city)
    const locationChange = !knownCountry ? 'Страна неизвестна'
      : !sameCountry ? 'Другая страна'
      : !knownCity ? 'Город неизвестен'
      : !sameCity ? 'Другой город' : 'Тот же город'

    // В каталоге один и тот же план может приходить с разными внешними ID.
    if (tariff.providerAccountId === vps.providerAccountId && tariff.vcpu === vps.vcpu
      && tariff.ramGb === vps.ramGb && tariff.diskGb === vps.diskGb
      && (!knownCountry || sameCountry) && (!knownCity || sameCity)
      && monthly === current) continue
    const identity = JSON.stringify([account.id, tariff.name || tariff.id, tariff.datacenterKey, country,
      city, tariff.vcpu, tariff.ramGb, tariff.diskGb, tariff.monthlyRate, tariff.currency])
    if (seen.has(identity)) continue
    seen.add(identity)
    const difference = roundMoney(monthly - current)
    rows.push({
      tariff, hoster: provider.name, account: account.name, monthly, difference,
      annualDifference: roundMoney(difference * 12), sameCountry, locationChange,
    })
  }
  rows.sort((a, b) => a.monthly - b.monthly)
  return result
}
