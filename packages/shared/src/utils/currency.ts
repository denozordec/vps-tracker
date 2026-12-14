/** Валюта: явная валюта аккаунта → baseCurrency хостера → fallback. */
export function resolveProviderCurrency(
  provider?: { baseCurrency?: string | null } | null,
  accountCurrency?: string | null,
  fallback = 'RUB',
): string {
  const fromAccount = (accountCurrency ?? '').trim()
  if (fromAccount) return fromAccount
  const fromProvider = (provider?.baseCurrency ?? '').trim()
  if (fromProvider) return fromProvider
  return fallback
}

const CURRENCY_SYMBOL_MAP: Record<string, string> = {
  '€': 'EUR', '$': 'USD', '₽': 'RUB', '£': 'GBP', '¥': 'JPY', '₴': 'UAH', '₸': 'KZT',
}

export function toIsoCurrency(currency?: string | null): string {
  if (!currency || typeof currency !== 'string') return 'USD'
  const trimmed = currency.trim()
  if (Object.hasOwn(CURRENCY_SYMBOL_MAP, trimmed)) return CURRENCY_SYMBOL_MAP[trimmed]!
  const upper = trimmed.toUpperCase()
  if (upper === 'RUR' || /^РУБ\.?$/.test(upper)) return 'RUB'
  if (trimmed.length === 3 && /^[A-Z]{3}$/i.test(trimmed)) return upper
  return 'XXX'
}

export function parseMoneyCurrency(value: string): string | null {
  const match = value.match(/(?:^|[^a-z])((?!day\b)[A-Z]{3})(?![a-z])|[€$₽£¥₴₸]|руб\.?/i)
  const code = match?.[1] ?? match?.[0]
  return code ? toIsoCurrency(code) : null
}

/** Первое число в сумме или ставке, без цифр из периода и описания. */
export function parseProviderNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (typeof raw !== 'string') return null
  const token = raw.replace(/\s/g, '').replace('−', '-').match(/[+-]?(?:\d+(?:[.,]\d+)*|[.,]\d+)/)?.[0]
  if (!token) return null
  const point = Math.max(token.lastIndexOf('.'), token.lastIndexOf(','))
  const n = point < 0 ? Number(token) : Number(token.slice(0, point).replace(/[.,]/g, '') + '.' + token.slice(point + 1))
  return Number.isFinite(n) ? n : null
}
