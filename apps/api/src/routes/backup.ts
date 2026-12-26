import type { FastifyPluginAsync } from 'fastify'
import { existsSync } from 'node:fs'
import {
  getDbPath,
  InvalidDatabaseBackupError,
  readDatabaseFileBuffer,
  reloadDatabaseFromBuffer,
} from '@cfdm/db'
import { spacesRepository } from '@cfdm/db/repositories/spaces'

import { importJsonSnapshot } from '../services/backup-import.js'
import {
  FULL_BACKUP_VERSION,
  getFullBackupSnapshot,
  importFullBackup,
  InvalidBackupError,
} from '../services/backup-full.js'
import { restartScheduler } from '../services/scheduler.js'
import { clearRatesCache } from '../services/rates.js'
import { requireGlobalAdmin } from '../plugins/space.js'

/** Лимит тела для импорта бэкапа (Fastify default = 1 MiB → 413). */
function backupBodyLimitBytes(): number {
  const raw = process.env.BACKUP_BODY_LIMIT_BYTES
  if (raw) {
    const n = Number(raw)
    if (Number.isFinite(n) && n > 0) return Math.floor(n)
  }
  return 100 * 1024 * 1024 // 100 MiB
}

export const backupRoutes: FastifyPluginAsync = async (app) => {
  const bodyLimit = backupBodyLimitBytes()

  app.addHook('preHandler', async (req, reply) => {
    if (!requireGlobalAdmin(req, reply)) return reply
  })

  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit },
    (_req, body, done) => {
      done(null, body)
    },
  )

  app.get('/api/backup/json', async (_req, reply) => {
    const snapshot = getFullBackupSnapshot()
    reply.header('Content-Type', 'application/json; charset=utf-8')
    reply.header('Content-Disposition', 'attachment; filename="vps-tracker-backup.json"')
    return reply.send(JSON.stringify(snapshot, null, 2))
  })

  app.get('/api/backup/database', async (req, reply) => {
    const dbPath = getDbPath()
    if (!existsSync(dbPath)) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Файл базы не найден' } })
    }
    let buf: Buffer
    try {
      buf = readDatabaseFileBuffer()
    } catch (err) {
      req.log.error(err)
      return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Не удалось создать копию базы' } })
    }
    reply.header('Content-Type', 'application/octet-stream')
    reply.header('Content-Disposition', 'attachment; filename="vps-tracker.db"')
    return reply.send(buf)
  })

  app.post(
    '/api/backup/json',
    { bodyLimit },
    async (req, reply) => {
      const payload = req.body
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return reply.code(400).send({ error: { code: 'VALIDATION', message: 'Неверное тело запроса' } })
      }
      try {
        const data = payload as Record<string, unknown>
        if (data.backupVersion === FULL_BACKUP_VERSION || data.backupVersion === 2) {
          importFullBackup(data.tables, data.backupVersion)
        } else if ((data.backupVersion === 1 || data.backupVersion === undefined) && !('tables' in data)) {
          importJsonSnapshot(data)
        } else {
          throw new InvalidBackupError('Неподдерживаемая версия резервной копии')
        }
        clearRatesCache()
        spacesRepository.getMain()
        restartScheduler()
        return { ok: true }
      } catch (err) {
        if (err instanceof InvalidBackupError || (err instanceof Error && 'code' in err
          && String(err.code).startsWith('SQLITE_CONSTRAINT'))) {
          const message = err instanceof InvalidBackupError ? err.message : 'Нарушена целостность данных копии'
          return reply.code(400).send({ error: { code: 'VALIDATION', message } })
        }
        req.log.error(err)
        const message = 'Импорт не удался'
        return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message } })
      }
    },
  )

  app.post(
    '/api/backup/database',
    { bodyLimit },
    async (req, reply) => {
      const buf = req.body as Buffer
      if (!Buffer.isBuffer(buf) || !buf.length) {
        return reply.code(400).send({ error: { code: 'VALIDATION', message: 'Пустой файл' } })
      }
      try {
        reloadDatabaseFromBuffer(buf)
        clearRatesCache()
        spacesRepository.getMain()
        restartScheduler()
        return { ok: true }
      } catch (err) {
        if (err instanceof InvalidDatabaseBackupError) {
          return reply.code(400).send({ error: { code: 'VALIDATION', message: err.message } })
        }
        req.log.error(err)
        return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Восстановление не удалось' } })
      }
    },
  )
}
