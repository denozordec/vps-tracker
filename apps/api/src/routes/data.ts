import type { FastifyPluginAsync } from 'fastify'
import { getSnapshot } from '@cfdm/db/repositories/snapshot'
import { dataRevision } from '../services/revisions.js'

export const dataRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/data', async (request, reply) => {
    const tag = `W/"${dataRevision(request.authUser?.id)}"`
    reply.header('Cache-Control', 'private, no-cache')
    reply.header('Vary', [reply.getHeader('Vary'), 'Authorization', 'X-Space-Id'].filter(Boolean).join(', '))
    reply.header('ETag', tag)
    if (request.headers['if-none-match'] === tag) return reply.code(304).send()
    return getSnapshot()
  })
}
