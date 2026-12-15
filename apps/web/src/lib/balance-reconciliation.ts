import { roundMoney } from '@cfdm/shared/utils/billing'
import { toIsoCurrency } from '@cfdm/shared/utils/currency'
import { ledgerBalances } from '@cfdm/shared/utils/paid-until'

import { accountBalanceApi, effectiveAccountBalanceCurrency } from '@/lib/account'
import { getBalanceMismatchAccountIds } from '@/lib/inventory-health'
import { providerByIdMap } from '@/lib/provider-sync'
import type { DataSnapshot } from '@/types/entities'

export function balanceReconciliation({
  providerAccounts, balanceLedger, providers, settings,
}: Pick<DataSnapshot, 'providerAccounts' | 'balanceLedger' | 'providers' | 'settings'>) {
  const providerById = providerByIdMap(providers)
  const balances = ledgerBalances(providerAccounts, balanceLedger)
  const mismatches = new Set(getBalanceMismatchAccountIds(providerAccounts, balanceLedger))

  // ledgerBalances пропускает строки в другой валюте. Для сверки нужен весь журнал.
  const ledgerCurrency = new Map<string, string>()
  for (const row of balanceLedger) {
    if (!row.currency?.trim()) continue
    const current = toIsoCurrency(row.currency)
    const previous = ledgerCurrency.get(row.providerAccountId)
    ledgerCurrency.set(row.providerAccountId, previous && previous !== current ? 'XXX' : current)
  }

  return providerAccounts.map(account => {
    const { id, name, balanceUpdatedAt } = account
    const provider = providerById.get(account.providerId)
    const api = accountBalanceApi(account)
    const currency = toIsoCurrency(effectiveAccountBalanceCurrency(account, provider, settings[0]?.baseCurrency))
    const apiCurrency = toIsoCurrency(account.balance_currency?.trim() || account.balanceCurrency?.trim() || currency)
    const incompatible = currency === 'XXX' || (ledgerCurrency.get(id) ?? currency) !== currency ||
      (api != null && apiCurrency !== currency)
    const balance = balances.get(id)
    const ledger = incompatible || balance == null ? null : roundMoney(balance)
    const difference = api == null || ledger == null ? null : roundMoney(api - ledger)
    const status = difference == null ? 'missing' : mismatches.has(id) ? 'mismatch' : 'ok'
    const label = incompatible ? 'Разные валюты'
      : api == null ? (ledger == null ? 'Нет данных' : 'Нет суммы API')
      : ledger == null ? 'Нет движений'
      : status === 'mismatch' ? 'Расхождение' : difference === 0 ? 'Сходится' : 'В допуске'
    const updatedAt = balanceUpdatedAt && Number.isFinite(Date.parse(balanceUpdatedAt)) ? balanceUpdatedAt : null
    return { id, name, provider, currency: api == null ? currency : apiCurrency, api, ledger, difference, status, label, updatedAt } as const
  })
}
