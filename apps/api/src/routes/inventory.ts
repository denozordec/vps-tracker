import { createHash } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { getCurrentSpaceId } from '@cfdm/db'
import { getInventorySnapshot, getVpsHistory, vpsDomainsRepository } from '@cfdm/db/repositories/snapshot'
import { localDateKey } from '@cfdm/shared/utils/paid-until'
import { dataRevision } from '../services/revisions.js'
import { dashboardSnapshot } from '../services/dashboard-stats.js'

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('base64url')
}

type Version = {
  scope: string
  rows: Map<string, { hash: string; status: string | null }>
  metadata: string
}

export const inventoryRoutes: FastifyPluginAsync = async (app) => {
  // Храним только отпечатки. После вытеснения или перезапуска отправим свежий инвентарь.
  const versions = new Map<string, Version>()
  let retainedRows = 0

  app.get<{ Querystring: { since?: string } }>('/api/inventory', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const user = request.authUser?.id
    const scope = JSON.stringify([user, getCurrentSpaceId(), request.spaceRole])
    const now = new Date()
    const versionId = dataRevision(user, 'inventory')
    const revision = digest([scope, versionId, localDateKey(now)])
    const base = request.query.since
    if (base === revision) return reply.code(204).send()
    const previous = base ? versions.get(base) : undefined
    const { vps, ...metadata } = getInventorySnapshot(dashboardSnapshot(now, versionId))
    const version = {
      scope,
      rows: new Map(vps.map(({ lastHealthStatus, ...row }) => [
        row.id, { hash: digest(row), status: lastHealthStatus },
      ])),
      metadata: digest(metadata),
    }
    if (!versions.has(revision)) {
      versions.set(revision, version)
      retainedRows += vps.length
      while (versions.size > 32 || retainedRows > 50_000) {
        const oldest = versions.keys().next().value!
        retainedRows -= versions.get(oldest)!.rows.size
        versions.delete(oldest)
      }
    }
    if (previous?.scope !== scope) return { ...metadata, revision, vps }

    const oldIds = [...previous.rows.keys()]
    const reordered = oldIds.length !== vps.length || vps.some((row, i) => row.id !== oldIds[i])
    const health: [string, string | null][] = []
    const changed = vps.filter(row => {
      const old = previous.rows.get(row.id)
      if (!old || old.hash !== version.rows.get(row.id)!.hash) return true
      if (old.status !== row.lastHealthStatus) health.push([row.id, row.lastHealthStatus])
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

  app.get<{ Params: { id: string } }>('/api/inventory/:id/history', async (request, reply) => {
    const details = getVpsHistory(request.params.id)
    if (!details) return reply.code(404).send({ error: 'VPS не найден' })
    return details
  })
}
