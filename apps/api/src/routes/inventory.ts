import { createHash } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { getCurrentSpaceId } from '@cfdm/db'
import {
  activeTariffsRepository, getInventorySnapshot, getVpsHistory, paymentsRepository,
  syncLogRepository, vpsDomainsRepository,
} from '@cfdm/db/repositories/snapshot'
import { localDateKey } from '@cfdm/shared/utils/paid-until'
import { inventoryRevision } from '../services/revisions.js'
import { snapshotCache } from '../services/snapshot-cache.js'
import { dashboardSnapshot } from '../services/dashboard-stats.js'

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('base64url')
}

type Version = {
  scope: string
  rows: Map<string, { hash: string; status: string | null }>
  statuses?: Map<string, string | null>
  metadata: string
}

export const inventoryRoutes: FastifyPluginAsync = async (app) => {
  // Храним только отпечатки. После вытеснения или перезапуска отправим свежий инвентарь.
  const versions = snapshotCache<Version>(32, 50_000)

  app.get<{ Querystring: { since?: string } }>('/api/inventory', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const user = request.authUser
    const { id: versionId, epoch, health: transition } = inventoryRevision(user?.id)
    const scope = digest([epoch, user?.id, user?.permissions, user?.isAdmin, getCurrentSpaceId(), request.spaceRole])
    const now = new Date()
    const revisionFor = (id: string) => digest([scope, id, localDateKey(now)])
    const revision = revisionFor(versionId)
    const base = request.query.since
    if (base === revision) return reply.code(204).send()
    const previous = base ? versions.get(base) : undefined
    const cached = versions.get(revision)
    if (transition && previous?.scope === scope && base === revisionFor(transition.previous)
        && previous.rows.has(transition.id)) {
      const { id, status } = transition
      if (!cached) {
        // Share row fingerprints without mutating the base held by another tab.
        const statuses = new Map(previous.statuses).set(id, status)
        versions.set(revision, { ...previous, statuses }, previous.rows.size + statuses.size)
      }
      return { base, revision, vps: [], health: [[id, status]] }
    }
    const { vps, ...metadata } = getInventorySnapshot(dashboardSnapshot(now, versionId))
    const version = cached ?? {
      scope,
      rows: new Map(vps.map(({ lastHealthStatus, ...row }) => [
        row.id, { hash: digest(row), status: lastHealthStatus },
      ])),
      metadata: digest(metadata),
    }
    if (!cached) versions.set(revision, version, vps.length)
    if (previous?.scope !== scope) return { ...metadata, revision, vps }

    const oldIds = [...previous.rows.keys()]
    const reordered = oldIds.length !== vps.length || vps.some((row, i) => row.id !== oldIds[i])
    const health: [string, string | null][] = []
    const changed = vps.filter(row => {
      const old = previous.rows.get(row.id)
      if (!old || old.hash !== version.rows.get(row.id)!.hash) return true
      const status = previous.statuses?.has(row.id) ? previous.statuses.get(row.id) : old.status
      if (status !== row.lastHealthStatus) health.push([row.id, row.lastHealthStatus])
      return false
    })
    return {
      base, revision,
      vps: changed,
      health: health.length ? health : undefined,
      order: reordered ? [...version.rows.keys()] : undefined,
      metadata: previous.metadata !== version.metadata ? metadata : undefined,
    }
  })

  app.get('/api/inventory/domains', async () => vpsDomainsRepository.list())
  app.get('/api/inventory/tariffs', async () => activeTariffsRepository.list())
  app.get('/api/inventory/sync-log', async () => syncLogRepository.listRecent(50))
  app.get('/api/inventory/payment-dates', async () => paymentsRepository.latestDatesByVps())

  app.get<{ Params: { id: string } }>('/api/inventory/:id/history', async (request, reply) => {
    const details = getVpsHistory(request.params.id)
    if (!details) return reply.code(404).send({ error: 'VPS не найден' })
    return details
  })
}
