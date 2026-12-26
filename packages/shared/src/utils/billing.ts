import { toIsoCurrency } from './currency.js'
import { MoneySum } from './money.js'
import { accountBalanceApi, accountBalanceCurrency } from './account-balance.js'
import type { PaidUntilVps, PaidUntilAccount } from './paid-until.js'

export interface RatesData {
  base: string
  rates: Record<string, number>
  date?: string
}

export interface Provider {
  baseCurrency?: string | null
  usdRate?: string | number | null
  eurRate?: string | number | null
}

type Settings = { baseCurrency?: string | null }
type Vps = PaidUntilVps & { providerId?: string | null }

function tariffRateNumber(value: number | string | null | undefined): number | null {
  if (value == null || !String(value).trim()) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/**
 * Сопоставимая суточная стоимость (единый знаменатель для сортировки).
 * Месячный тариф → / 30; суточный → dailyRate (fallback: monthly/30).
 */
export function vpsTariffComparableDailyRate(vps: {
  tariffType?: string | null
  dailyRate?: number | string | null
  monthlyRate?: number | string | null
}): number {
  const daily = tariffRateNumber(vps.dailyRate)
  const monthly = tariffRateNumber(vps.monthlyRate)
  if (vps.tariffType === 'daily') {
    if (daily != null && daily >= 0) return daily
    if (monthly != null && monthly > 0) return monthly / 30
    return 0
  }
  if (monthly != null && (monthly > 0 || (monthly === 0 && vps.tariffType === 'monthly'))) return monthly / 30
  if (daily != null && daily > 0) return daily
  return 0
}

/** Месячный burn-rate для сортировки и отчётов (= comparable daily × 30). */
export function vpsTariffMonthlyBurn(vps: {
  tariffType?: string | null
  dailyRate?: number | string | null
  monthlyRate?: number | string | null
}): number {
  const monthly = tariffRateNumber(vps.monthlyRate)
  if (vps.tariffType !== 'daily' && monthly != null && monthly > 0) return monthly
  return vpsTariffComparableDailyRate(vps) * 30
}

export function hasTariffRate(vps: Pick<PaidUntilVps, 'tariffType' | 'dailyRate' | 'monthlyRate'>, forecast = false) {
  const raw = vps.tariffType === 'daily' ? vps.dailyRate : vps.tariffType === 'monthly' ? vps.monthlyRate : null
  if (raw != null && String(raw).trim()) return Number.isFinite(Number(raw)) && Number(raw) >= 0
  const fallback = vpsTariffMonthlyBurn(vps)
  return !forecast && Number.isFinite(fallback) && fallback > 0
}

export function isFreeTariff(vps: Pick<PaidUntilVps, 'tariffType' | 'dailyRate' | 'monthlyRate'>) {
  return vps.tariffType === 'daily' ? tariffRateNumber(vps.dailyRate) === 0
    : vps.tariffType === 'monthly' && tariffRateNumber(vps.monthlyRate) === 0
}

export function effectiveVpsTariffCurrency(vps: Vps, provider?: Provider | null): string {
  const ownRaw = (vps?.currency || '').trim()
  if (ownRaw) return toIsoCurrency(ownRaw)
  const provRaw = (provider?.baseCurrency || '').trim()
  if (provRaw) return toIsoCurrency(provRaw)
  return 'RUB'
}

export function parseProviderFxRate(raw: unknown): number {
  if (raw == null) return NaN
  const s = String(raw).trim()
  if (!s) return NaN
  if (s.toLowerCase() === 'auto') return NaN
  const n = Number(s.replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0) return NaN
  return n
}

export function normalizeRatesPayload(payload: unknown): RatesData | null {
  if (!payload || typeof payload !== 'object') return null
  const p = payload as Record<string, unknown>
  if (typeof p.base === 'string' && /^[a-z]{3}$/i.test(p.base) && p.rates && typeof p.rates === 'object') {
    const rates: Record<string, number> = {}
    for (const [code, raw] of Object.entries(p.rates)) {
      const rate = Number(raw)
      if (/^[a-z]{3}$/i.test(code) && Number.isFinite(rate) && rate > 0) rates[code.toUpperCase()] = rate
    }
    return { base: p.base.toUpperCase(), rates, date: typeof p.date === 'string' ? p.date : '' }
  }
  const valute = p.Valute as Record<string, { CharCode?: string; Value?: number; Nominal?: number }> | undefined
  if (valute && typeof valute === 'object') {
    const rates: Record<string, number> = {}
    for (const v of Object.values(valute)) {
      const code = v?.CharCode
      const val = Number(v?.Value)
      const nom = Number(v?.Nominal ?? 1)
      if (typeof code === 'string' && code.length === 3 && Number.isFinite(val) && val > 0 && Number.isFinite(nom) && nom > 0) {
        rates[code.toUpperCase()] = nom / val
      }
    }
    if (Object.keys(rates).length === 0) return null
    return { base: 'RUB', rates, date: typeof p.Date === 'string' ? p.Date : '' }
  }
  return null
}

export function convertCurrency(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  ratesData: RatesData | null,
): number {
  const safeAmount = Number(amount)
  if (!Number.isFinite(safeAmount)) return 0
  const from = toIsoCurrency(fromCurrency)
  const to = toIsoCurrency(toCurrency)
  if (from === to || safeAmount === 0) return safeAmount
  const base = ratesData?.base?.toUpperCase()
  if (!base || !ratesData?.rates) return NaN
  const rateFrom = from === base ? 1 : Number(ratesData.rates[from])
  const rateTo = to === base ? 1 : Number(ratesData.rates[to])
  if (!Number.isFinite(rateFrom) || rateFrom <= 0 || !Number.isFinite(rateTo) || rateTo <= 0) return NaN
  return (safeAmount / rateFrom) * rateTo
}

export interface ConvertedWithProvider {
  value: number
  currency: string
  source: 'native' | 'provider' | 'global' | 'no-rates'
}

export function convertWithProviderRate(
  amount: number,
  currency: string,
  provider: Provider | null | undefined,
  appSettings: Settings[] | Settings | null,
  ratesData: RatesData | null,
): ConvertedWithProvider {
  const safeAmount = Number(amount)
  const settings: Partial<Settings> = Array.isArray(appSettings)
    ? (appSettings[0] ?? {})
    : (appSettings ?? {})
  const appBase = toIsoCurrency(settings.baseCurrency || 'RUB')
  if (!Number.isFinite(safeAmount)) return { value: 0, currency: appBase, source: 'global' }
  const fromCurrency = toIsoCurrency(currency || appBase)
  if (fromCurrency === appBase) return { value: safeAmount, currency: appBase, source: 'native' }

  // Котировка хостера выражена в его валюте. Без явной пары число неоднозначно.
  if (provider?.baseCurrency?.trim() && appBase !== 'XXX' && toIsoCurrency(provider.baseCurrency) === appBase) {
    const rate = parseProviderFxRate(fromCurrency === 'USD' ? provider.usdRate : fromCurrency === 'EUR' ? provider.eurRate : null)
    if (Number.isFinite(rate)) return { value: safeAmount * rate, currency: appBase, source: 'provider' }
  }
  const converted = convertCurrency(safeAmount, fromCurrency, appBase, ratesData)
  return Number.isFinite(converted)
    ? { value: converted, currency: appBase, source: 'global' }
    : { value: safeAmount, currency: fromCurrency, source: 'no-rates' }
}

/** Месячный burn-rate VPS, сконвертированный в базовую валюту приложения. */
export function convertVpsMonthlyBurnToBase(
  vps: Vps,
  provider: Provider | null | undefined,
  appSettings: Settings[] | Settings | null | undefined,
  ratesData: RatesData | null,
): number {
  if (vps.status !== 'active') return 0
  const burn = vpsTariffMonthlyBurn(vps)
  if (!Number.isFinite(burn) || burn <= 0) return 0
  const fromCurrency = effectiveVpsTariffCurrency(vps, provider)
  const result = convertWithProviderRate(burn, fromCurrency, provider, appSettings ?? null, ratesData)
  return result.source === 'no-rates' ? NaN : result.value
}

export function roundMoney(amount: number): number {
  return new MoneySum().add(amount).rounded()
}

export function dashboardTotals(
  snapshot: {
    vps: Vps[]
    providers: (Provider & { id: string })[]
    providerAccounts: (PaidUntilAccount & { providerId: string })[]
    settings: Settings[]
  },
  rates: RatesData | null,
) {
  const providers = new Map(snapshot.providers.map((p) => [p.id, p]))
  const baseCurrency = toIsoCurrency(snapshot.settings[0]?.baseCurrency || 'RUB')
  let burn = 0
  let balance = 0
  let pricedVpsCount = 0
  let balanceAccountCount = 0
  let activeVpsCount = 0
  for (const v of snapshot.vps) {
    if (v.status !== 'active') continue
    activeVpsCount++
    const amount = convertVpsMonthlyBurnToBase(v, providers.get(v.providerId ?? ''), snapshot.settings, rates)
    if (amount !== 0 || hasTariffRate(v)) pricedVpsCount++
    burn += amount
  }
  for (const a of snapshot.providerAccounts) {
    const amount = accountBalanceApi(a)
    if (amount == null) continue
    balanceAccountCount++
    const provider = providers.get(a.providerId)
    const currency = accountBalanceCurrency(a, provider, baseCurrency)
    const result = convertWithProviderRate(amount, currency, provider, snapshot.settings, rates)
    balance += result.source === 'no-rates' ? NaN : result.value
  }
  return {
    baseCurrency,
    activeVpsCount,
    pricedVpsCount,
    balanceAccountCount,
    monthlyBurnEstimate: Number.isFinite(burn) && (pricedVpsCount || !activeVpsCount) ? roundMoney(burn) : null,
    totalBalanceApi: Number.isFinite(balance) && balanceAccountCount ? roundMoney(balance) : null,
  }
}
