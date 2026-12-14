import type {
  ProviderAccount,
  Provider,
  SyncLogRow,
  BalanceLedgerRow,
} from '@/types/entities'
import { isLowBalance } from '@cfdm/shared/utils/inventory-health'
import { isSyncApiType } from '@cfdm/shared/contracts/provider'
import { providerByIdMap } from '@/lib/provider-sync'
import {
  getBalanceMismatchAccountIds,
  getStaleSyncAccountIds,
} from '@/lib/inventory-health'

export type AccountHealthFlag = 'stale-sync' | 'low-balance' | 'balance-mismatch' | 'no-creds'

export const ACCOUNT_HEALTH_LABELS: Record<AccountHealthFlag, string> = {
  'stale-sync': 'Устаревший синк',
  'low-balance': 'Низкий баланс',
  'balance-mismatch': 'Расхождение ledger',
  'no-creds': 'Нет API-доступа',
}

export type AccountHealthContext = Map<string, AccountHealthFlag[]>

export interface AtRiskAccount {
  id: string
  name: string
  reason: string
  severity: 'warning' | 'destructive'
}

export function accountHealthFlags(
  accounts: ProviderAccount[],
  providers: Provider[],
  syncLog: SyncLogRow[],
  ledger: BalanceLedgerRow[],
): AccountHealthContext {
  const providerById = providerByIdMap(providers)
  const stale = new Set(getStaleSyncAccountIds(accounts, providers, syncLog))
  const mismatches = new Set(getBalanceMismatchAccountIds(accounts, ledger))
  const result: AccountHealthContext = new Map()
  for (const a of accounts) {
    const flags: AccountHealthFlag[] = []
    if (isSyncApiType(providerById.get(a.providerId)?.apiType) && !a.apiCredentialsSet) flags.push('no-creds')
    if (stale.has(a.id)) flags.push('stale-sync')
    if (isLowBalance(a)) flags.push('low-balance')
    if (mismatches.has(a.id)) flags.push('balance-mismatch')
    result.set(a.id, flags)
  }
  return result
}

export function buildAtRiskAccounts(
  accounts: ProviderAccount[],
  providers: Provider[],
  syncLog: SyncLogRow[] = [],
): AtRiskAccount[] {
  const stale = new Set(getStaleSyncAccountIds(accounts, providers, syncLog))
  const rows: AtRiskAccount[] = []
  for (const a of accounts) {
    if (isLowBalance(a)) {
      rows.push({ id: a.id, name: a.name, reason: ACCOUNT_HEALTH_LABELS['low-balance'], severity: 'destructive' })
    } else if (stale.has(a.id)) {
      rows.push({ id: a.id, name: a.name, reason: ACCOUNT_HEALTH_LABELS['stale-sync'], severity: 'warning' })
    }
  }
  return rows
}
