import { resolveProviderCurrency } from './currency.js'

/** Баланс API аккаунта (camelCase из API и snake_case в типах). */
export function accountBalanceApi(account: {
  balance_api?: number | null
  balanceApi?: number | null
}): number | null {
  const raw = account.balance_api ?? account.balanceApi
  if (raw == null) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

export function accountBalanceCurrency(account: {
  balance_currency?: string | null
  balanceCurrency?: string | null
  currency?: string | null
}): string {
  return account.balance_currency?.trim() || account.balanceCurrency?.trim() || account.currency?.trim() || 'RUB'
}

export function effectiveAccountBalanceCurrency(
  account: {
    balance_currency?: string | null
    balanceCurrency?: string | null
    currency?: string | null
  },
  provider?: { baseCurrency?: string | null } | null,
  fallback = 'RUB',
): string {
  return resolveProviderCurrency(provider, account.currency?.trim() || account.balance_currency?.trim() || account.balanceCurrency, fallback)
}

export function syncFallbackCurrency(
  account: { currency?: string | null; providerBaseCurrency?: string | null; balanceCurrency?: string | null },
  options?: { balanceCurrency?: string | null },
): string {
  const accountCur = (account.currency ?? '').trim()
  if (accountCur) return accountCur
  const freshBalanceCur = (options?.balanceCurrency ?? '').trim()
  if (freshBalanceCur) return freshBalanceCur
  const storedBalanceCur = (account.balanceCurrency ?? '').trim()
  if (storedBalanceCur) return storedBalanceCur
  return resolveProviderCurrency({ baseCurrency: account.providerBaseCurrency }, null)
}
