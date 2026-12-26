import type { DataSnapshot, RatesData, SyncLogRow, Vps } from '@/types/entities'
import { isExpensePayment, transactionAmounts } from '@/lib/chart-analytics'
import { calendarDaysBetween, getPaidUntilDate, type PaidUntilContext } from '@/lib/paid-until'
import { parseCustomFieldDefs, parseCustomData, formatCustomFieldValue } from '@/lib/custom-fields'
import { VPS_SYNC_OVERRIDE_FIELDS, parseUserOverrides } from '@/lib/vps-sync-fields'

export function syncTime(row: SyncLogRow) {
  return row.finishedAt || row.startedAt || ''
}

export function vpsHealth(vps: Vps & { lastHealthStatus?: string }) {
  const status = vps.lastHealthStatus
  if (!vps.monitoringEnabled) return 'disabled'
  return status === 'up' || status === 'down' ? status : 'unknown'
}

export function vpsDetails(vps: Vps & { lastHealthStatus?: string; userOverrides?: unknown }, data: DataSnapshot,
  rates: RatesData | null = null, estimates?: PaidUntilContext['estimates'], now = new Date()) {
  const account = data.providerAccounts.find(a => a.id === vps.providerAccountId)
  const provider = data.providers.find(p => p.id === vps.providerId)
  const project = data.serverProjects?.find(p => p.id === vps.projectId)
  const paidUntil = getPaidUntilDate(vps, { ...data, rates, now, estimates })
  const sync = (data.syncLog ?? []).filter(r => account && r.accountId === account.id)
    .sort((a, b) => syncTime(b).localeCompare(syncTime(a)))
  const { transactionCurrency } = transactionAmounts(data, null)
  const payments = data.payments.filter(p => p.vpsId === vps.id && isExpensePayment(p.type))
    .map(p => ({ ...p, currency: transactionCurrency(p) }))
    .sort((a,b) => b.date.localeCompare(a.date))
  const domains = data.vpsDomains?.filter(d => d.vpsId === vps.id) ?? []
  const custom = parseCustomData(vps.customData)
  const defs = parseCustomFieldDefs((data.settings[0] as { customFields?: unknown } | undefined)?.customFields)
  const fields = defs.filter(f => custom[f.key] != null && custom[f.key] !== '')
    .map(f => ({ label: f.label, value: formatCustomFieldValue(f, custom[f.key]) }))
  const protectedFields = parseUserOverrides(vps.userOverrides).map(key =>
    VPS_SYNC_OVERRIDE_FIELDS.find(f => f.key === key)?.label ?? key)
  return {
    vps, account, provider, project, payments, domains, sync, fields, protectedFields, paidUntil,
    days: paidUntil ? calendarDaysBetween(paidUntil, now) : null,
    health: vpsHealth(vps),
  }
}

export type VpsDetails = ReturnType<typeof vpsDetails>
