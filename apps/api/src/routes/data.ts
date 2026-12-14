import { createHash, randomUUID } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { getCurrentSpaceId, getSqlite } from '@cfdm/db'
import { getSnapshot } from '@cfdm/db/repositories/snapshot'

export const dataRoutes: FastifyPluginAsync = async (app) => {
  const epochs = new WeakMap<ReturnType<typeof getSqlite>, string>()

  app.get('/api/data', async (request, reply) => {
    const db = getSqlite()
    if (!epochs.has(db)) epochs.set(db, randomUUID())
    // total_changes видит свои записи, data_version — коммиты других соединений.
    const revision = db.prepare('SELECT total_changes(), data_version FROM pragma_data_version').raw().get()
    const hash = createHash('sha256')
      .update(JSON.stringify([epochs.get(db), getCurrentSpaceId(), request.authUser?.id, revision]))
      .digest('base64url')
    const tag = `W/"${hash}"`
    reply.header('Cache-Control', 'private, no-cache')
    reply.header('Vary', [reply.getHeader('Vary'), 'Authorization', 'X-Space-Id'].filter(Boolean).join(', '))
    reply.header('ETag', tag)
    if (request.headers['if-none-match'] === tag) return reply.code(304).send()
    return getSnapshot()
  })
}
