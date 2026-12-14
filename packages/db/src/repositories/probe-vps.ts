import { and, eq, inArray } from 'drizzle-orm'
import { getDb, schema } from '../index.js'

export type ProbeVpsInfo = {
  id: string
  ip: string
  dns: string
  providerId: string
  providerName: string
  country: string
  city: string
  datacenter: string
  vcpu: number
  ramGb: number
  diskGb: number
}

export function probeVpsById(rows: { matchedVpsId: string | null; spaceId: string }[]) {
  const ids = [...new Set(rows.flatMap((r) => r.matchedVpsId ? [r.matchedVpsId] : []))]
  const result = new Map<string, ProbeVpsInfo>()
  if (!ids.length) return result
  const { vps, providers } = schema
  const matches = getDb()
    .select({
      id: vps.id, ip: vps.ip, dns: vps.dns, providerId: vps.providerId, providerName: providers.name,
      country: vps.country, city: vps.city, datacenter: vps.datacenter,
      vcpu: vps.vcpu, ramGb: vps.ramGb, diskGb: vps.diskGb,
    })
    .from(vps)
    .leftJoin(providers, and(eq(vps.providerId, providers.id), eq(vps.spaceId, providers.spaceId)))
    .where(and(eq(vps.spaceId, rows[0]!.spaceId), inArray(vps.id, ids)))
    .all()
  for (const v of matches) {
    result.set(v.id, {
      id: v.id, ip: v.ip ?? '', dns: v.dns ?? '', providerId: v.providerId ?? '', providerName: v.providerName ?? '',
      country: v.country ?? '', city: v.city ?? '', datacenter: v.datacenter ?? '',
      vcpu: Number(v.vcpu) || 0, ramGb: Number(v.ramGb) || 0, diskGb: Number(v.diskGb) || 0,
    })
  }
  return result
}
