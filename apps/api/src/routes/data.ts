import type { FastifyPluginAsync } from 'fastify'
import { getSqlite } from '@cfdm/db'
import { getSnapshot } from '@cfdm/db/repositories/snapshot'
import { dataRevision } from '../services/revisions.js'
import { snapshotCache } from '../services/snapshot-cache.js'

export const dataRoutes: FastifyPluginAsync = async (app) => {
  // Keep encoded responses only. The revision includes the connection, space,
  // user, grants and external writes. Re-check it even on unconditional GET.
  const cache = snapshotCache<Buffer>(8, 16 * 1024 * 1024)
  app.get('/api/data', async (request, reply) => {
    const tag = `W/"${dataRevision(request.authUser?.id)}"`
    reply.header('Cache-Control', 'private, no-cache')
    reply.header('Vary', [reply.getHeader('Vary'), 'Authorization', 'X-Space-Id'].filter(Boolean).join(', '))
    reply.header('ETag', tag)
    if (request.headers['if-none-match'] === tag) return reply.code(304).send()
    reply.type('application/json; charset=utf-8')
    const cached = cache.get(tag)
    if (cached) return reply.send(cached)
    const data = getSqlite().transaction(getSnapshot)()
    const body = Buffer.from(JSON.stringify(data))
    cache.set(tag, body, body.length)
    return reply.send(body)
  })
}
