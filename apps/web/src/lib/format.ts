import type { Settings, RatesData, Provider } from '@/types/entities'
import { calendarDate } from '@/lib/paid-until'
import { toIsoCurrency } from '@cfdm/shared/utils/currency'
import { convertCurrency, convertWithProviderRate, vpsTariffComparableDailyRate, vpsTariffMonthlyBurn } from '@cfdm/shared/utils/billing'
import { COUNTRIES, COUNTRY_BY_CODE, COUNTRY_BY_NAME_RU } from '@cfdm/shared/geo'

export { toIsoCurrency }
export {
  convertCurrency,
  convertVpsMonthlyBurnToBase,
  convertWithProviderRate,
  effectiveVpsTariffCurrency,
  normalizeRatesPayload,
  parseProviderFxRate,
  vpsTariffComparableDailyRate,
  vpsTariffMonthlyBurn,
  type ConvertedWithProvider,
} from '@cfdm/shared/utils/billing'

const COUNTRY_BY_NAME_EN: Record<string, { code: string }> = Object.fromEntries(
  COUNTRIES.map((c) => [c.nameEn.toLowerCase(), c]),
)

export function uid(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

export function normalizeWebsiteUrl(website?: string): string {
  if (!website) return ''
  if (website.startsWith('http://') || website.startsWith('https://')) return website
  return `https://${website}`
}

export function faviconUrlFromWebsite(website?: string): string {
  const normalized = normalizeWebsiteUrl(website)
  if (!normalized) return ''
  try {
    const { hostname } = new URL(normalized)
    return `https://www.google.com/s2/favicons?domain=${hostname}&sz=32`
  } catch {
    return ''
  }
}

const COUNTRY_CODE_BY_NAME: Record<string, string> = {
  germany: 'DE', netherlands: 'NL', russia: 'RU', usa: 'US', 'united states': 'US',
  ukraine: 'UA', poland: 'PL', france: 'FR', spain: 'ES', italy: 'IT',
  estonia: 'EE', finland: 'FI', sweden: 'SE', norway: 'NO', latvia: 'LV',
  lithuania: 'LT', czechia: 'CZ', czech: 'CZ', singapore: 'SG', japan: 'JP',
  canada: 'CA', brazil: 'BR', turkey: 'TR', georgia: 'GE', kazakhstan: 'KZ',
}

/** ISO 3166-1 alpha-2 по русскому/английскому названию или коду. */
export function resolveCountryCode(country?: string): string | undefined {
  if (!country) return undefined
  const normalized = country.trim()
  const lower = normalized.toLowerCase()
  if (/^[a-z]{2}$/i.test(normalized)) {
    const upper = normalized.toUpperCase()
    if (COUNTRY_BY_CODE[upper]) return upper
  }
  return (
    COUNTRY_BY_NAME_RU[lower]?.code
    ?? COUNTRY_BY_NAME_EN[lower]?.code
    ?? COUNTRY_CODE_BY_NAME[lower]
  )
}

/** URL SVG-флага (flagcdn). */
export function getCountryFlagUrl(code?: string): string | undefined {
  if (!code || code.length !== 2) return undefined
  return `https://flagcdn.com/${code.toLowerCase()}.svg`
}

export function getCountryFlagEmoji(country?: string): string {
  const code = resolveCountryCode(country)
  if (!code) return '🌐'
  return getCountryFlagEmojiByCode(code)
}

/** Флаг по ISO 3166-1 alpha-2 коду страны. */
export function getCountryFlagEmojiByCode(code?: string): string {
  if (!code || code.length !== 2) return '🌐'
  return code.toUpperCase().split('').map((c) => String.fromCodePoint(127397 + c.charCodeAt(0))).join('')
}

const PAYMENT_TYPE_LABELS: Record<string, string> = {
  direct_vps_payment: 'Прямой платеж за VPS',
  provider_balance_topup: 'Пополнение баланса хостера',
  topup: 'Пополнение баланса хостера',
  daily_debit: 'Ежедневное списание',
  monthly_debit: 'Ежемесячное списание',
}

/** Синонимы типов из разных API → единый ключ для отчётов и агрегации. */
const PAYMENT_TYPE_CANONICAL: Record<string, string> = {
  topup: 'provider_balance_topup',
}

export function canonicalPaymentType(type: string): string {
  const key = String(type ?? '').trim()
  return PAYMENT_TYPE_CANONICAL[key] ?? key
}

export function paymentTypeLabel(type: string): string {
  return PAYMENT_TYPE_LABELS[type] ?? PAYMENT_TYPE_LABELS[canonicalPaymentType(type)] ?? type
}

const VPS_STATUS_LABELS: Record<string, string> = {
  active: 'Активен', paused: 'Приостановлен', archived: 'Архив',
}

export function vpsStatusLabel(status: string): string {
  return VPS_STATUS_LABELS[status] ?? status
}

const BILLING_MODE_LABELS: Record<string, string> = {
  daily: 'Ежедневно', monthly: 'Ежемесячно',
}

export function billingModeLabel(mode: string): string {
  return BILLING_MODE_LABELS[mode] ?? mode
}

/** Относительное время для дат синка и обновлений. */
export function formatRelativeTime(isoOrMs: string | number | null | undefined): string {
  if (isoOrMs == null) return '—'
  const t = typeof isoOrMs === 'number' ? isoOrMs : new Date(isoOrMs).getTime()
  if (Number.isNaN(t)) return '—'
  const diffMs = Date.now() - t
  if (diffMs < 0) return 'только что'
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 1) return 'только что'
  if (mins < 60) return `${mins} мин назад`
  const hours = Math.floor(mins / 60)
  if (hours < 48) return `${hours} ч назад`
  const days = Math.floor(hours / 24)
  return `${days} дн назад`
}

const TARIFF_TYPE_LABELS: Record<string, string> = {
  daily: 'Суточный', monthly: 'Месячный',
}

export function tariffTypeLabel(type: string): string {
  return TARIFF_TYPE_LABELS[type] ?? type
}

/** Сумма тарифа в валюте провайдера: суточная или месячная — по tariffType. */
export function vpsTariffRateAmount(vps: {
  tariffType?: string | null
  dailyRate?: number | string | null
  monthlyRate?: number | string | null
}): number {
  return vps.tariffType === 'daily' ? vpsTariffComparableDailyRate(vps) : vpsTariffMonthlyBurn(vps)
}

const ENVIRONMENT_LABELS: Record<string, string> = {
  prod: 'Production', dev: 'Development', staging: 'Staging',
}

export function environmentLabel(env: string): string {
  return ENVIRONMENT_LABELS[env] ?? env
}

const currencyFormats = new Map<string, Intl.NumberFormat>()

export function formatCurrency(amount: number, currency = 'USD'): string {
  if (!Number.isFinite(amount)) return 'Нет курса'
  const isoCurrency = toIsoCurrency(currency)
  let formatter = currencyFormats.get(isoCurrency)
  if (!formatter) {
    formatter = new Intl.NumberFormat('ru-RU', {
      style: 'currency', currency: isoCurrency, minimumFractionDigits: 2,
    })
    currencyFormats.set(isoCurrency, formatter)
  }
  return formatter.format(amount)
}

export function formatInBaseCurrency(
  amount: number,
  currency: string,
  appSettings: Settings[] | Settings | null | undefined,
  ratesData: RatesData | null,
): string {
  const settings: Partial<Settings> = Array.isArray(appSettings)
    ? (appSettings[0] ?? {})
    : (appSettings ?? {})
  const baseCurrency = settings.baseCurrency || 'RUB'
  const autoConvert = settings.autoConvert !== false
  if (!autoConvert) return formatCurrency(amount, currency)
  const converted = convertCurrency(amount, currency, baseCurrency, ratesData)
  return Number.isFinite(converted) ? formatCurrency(converted, baseCurrency) : formatCurrency(amount, currency)
}

export function formatInProviderCurrency(
  amount: number,
  currency: string,
  provider: Provider | null | undefined,
  appSettings: Settings[] | Settings | null,
  ratesData: RatesData | null,
): string {
  const settings: Partial<Settings> = Array.isArray(appSettings)
    ? (appSettings[0] ?? {})
    : (appSettings ?? {})
  const autoConvert = settings.autoConvert !== false
  if (!autoConvert) return formatCurrency(amount, currency)
  const converted = convertWithProviderRate(amount, currency, provider, appSettings, ratesData)
  return formatCurrency(converted.value, converted.currency)
}

export function localDateKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function monthKey(dateString: string): string {
  const date = calendarDate(dateString)
  if (!date) return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return ''
  const headers = Object.keys(rows[0])
  const escapeValue = (value: unknown) => {
    const str = `${value ?? ''}`
    if (str.includes('"') || str.includes(',') || str.includes('\n')) {
      return `"${str.replaceAll('"', '""')}"`
    }
    return str
  }
  const lines = [headers.join(',')]
  for (const row of rows) {
    lines.push(headers.map((h) => escapeValue(row[h])).join(','))
  }
  return lines.join('\n')
}

export function downloadTextFile(fileName: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  URL.revokeObjectURL(url)
}

export function downloadBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  URL.revokeObjectURL(url)
}
