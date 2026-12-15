import type { DataSnapshot, RatesData, Vps, VpsDomain } from '@/types/entities'
import { convertVpsMonthlyBurnToBase, vpsTariffMonthlyBurn } from './format'
import { vpsHealth } from './vps-details'
import { roundMoney } from '@cfdm/shared/utils/billing'

export function providerInventory(data: DataSnapshot, rates: RatesData | null) {
  const groups = new Map(data.providers.map(p => [p.id, {
    ...p, accounts: 0, servers: 0, active: [] as Vps[], up: 0, down: 0, unverified: 0,
    monthly: 0 as number | null, vcpu: 0, ram: 0, disk: 0,
  }]))
  for (const account of data.providerAccounts) {
    const group = groups.get(account.providerId)
    if (group) group.accounts++
  }
  for (const v of data.vps) {
    const group = groups.get(v.providerId)
    if (!group) continue
    group.servers++
    if (v.status !== 'active') continue
    group.active.push(v)
    group.vcpu += v.vcpu
    group.ram += v.ramGb
    group.disk += v.diskGb
    const status = vpsHealth(v)
    group[status === 'up' || status === 'down' ? status : 'unverified']++
    const value = convertVpsMonthlyBurnToBase(v, group, data.settings, rates)
    if (!Number.isFinite(value) || vpsTariffMonthlyBurn(v) <= 0) group.monthly = null
    else if (group.monthly != null) group.monthly += value
  }
  const rows = [...groups.values()]
  for (const p of rows) if (p.monthly != null) p.monthly = roundMoney(p.monthly)
  const monthly = rows.some(p => p.monthly == null)
    ? null : roundMoney(rows.reduce((sum, p) => sum + (p.monthly ?? 0), 0))
  return { rows, monthly, currency: data.settings[0]?.baseCurrency || 'RUB' }
}

export type ProviderSummary = ReturnType<typeof providerInventory>['rows'][number]

export function outageImpact(data: DataSnapshot, ids: string[]) {
  const excluded = new Set(ids)
  const servers = new Map(data.vps.map(v => [v.id, v]))
  const affected = data.vps.filter(v => v.status === 'active' && excluded.has(v.providerId))
  const unbound = new Set(affected)
  const services = new Map<string, {
    domain: VpsDomain; nodes: Set<Vps>; unresolved: number
  }>()
  for (const d of data.vpsDomains ?? []) {
    const key = JSON.stringify([d.cfdmServiceId, d.fqdn.toLowerCase().replace(/\.$/, '')])
    const group = services.get(key) ?? { domain: d, nodes: new Set<Vps>(), unresolved: 0 }
    const server = d.matchStatus === 'matched' && d.vpsId ? servers.get(d.vpsId) : undefined
    if (!server) group.unresolved++
    else if (server.status === 'active') {
      group.nodes.add(server)
      unbound.delete(server)
    }
    services.set(key, group)
  }

  const rows = [...services].flatMap(([id, { domain, nodes, unresolved }]) => {
    const lost = [...nodes].filter(v => excluded.has(v.providerId))
    if (!lost.length) return []
    const remaining = [...nodes].filter(v => !excluded.has(v.providerId))
    const up = remaining.filter(v => vpsHealth(v) === 'up').length
    // Неизвестный результат мониторинга не подтверждает доступность резерва.
    const uncertain = unresolved > 0 || remaining.some(v => ['unknown', 'disabled'].includes(vpsHealth(v)))
    const state: 'up' | 'unknown' | 'none' = up ? 'up' : uncertain ? 'unknown' : 'none'
    return [{ ...domain, id, affected: lost, remaining, up, unresolved, state }]
  })
  const priority: Record<string, number> = { none: 0, unknown: 1, up: 2 }
  rows.sort((a,b) => priority[a.state] - priority[b.state] || a.fqdn.localeCompare(b.fqdn))
  return { affected, unbound: [...unbound], rows }
}

export type AffectedService = ReturnType<typeof outageImpact>['rows'][number]
