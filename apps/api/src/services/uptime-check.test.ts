import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getSqlite, runWithSpace } from '@cfdm/db'
import { resetTestDb } from '@cfdm/db/test-setup'
import { spacesRepository } from '@cfdm/db/repositories/spaces'
import { createConnection } from 'node:net'
import { listRecentHealthChecks, runVpsUptimeChecks } from './uptime-check.js'

vi.mock('node:net', () => ({
  createConnection: vi.fn(() => {
    const socket = Object.assign(new EventEmitter(), { destroy: vi.fn() })
    queueMicrotask(() => socket.emit('connect'))
    return socket
  }),
}))

describe('uptime', () => {
  beforeEach(resetTestDb)
  afterEach(closeDb)

  it('проверяет только активные VPS своего пространства и не смешивает историю', async () => {
    spacesRepository.create({ id: 'other', name: 'Other', slug: 'other' })
    getSqlite().exec(`
      INSERT INTO vps (id, spaceId, status, monitoringEnabled, ip, last_health_status) VALUES
        ('a','space-main','active',1,'192.0.2.1','down'),
        ('b','other','active',1,'192.0.2.2','down'),
        ('c','space-main','paused',1,'192.0.2.3','down'),
        ('d','space-main','active',0,'192.0.2.4','down')
    `)
    const result = await runVpsUptimeChecks()
    expect(result).toMatchObject({ checked: 1, down: 0, newlyUp: [{ id: 'a' }] })
    expect(createConnection).toHaveBeenCalledTimes(1)
    expect(listRecentHealthChecks('a')).toHaveLength(1)
    expect(runWithSpace('other', () => listRecentHealthChecks('a'))).toEqual([])
  })
})
