import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeDb, getSqlite, runWithSpace } from '../index.js'
import { resetTestDb, seedTestProvider } from '../test-setup.js'
import { ipregionRepository } from './ipregion.js'
import { censorcheckRepository } from './censorcheck.js'

describe.each([
  ['ipregion', ipregionRepository, '"group"'],
  ['censorcheck', censorcheckRepository, 'category'],
] as const)('%s', (table, repo, field) => {
  beforeEach(() => {
    resetTestDb()
    seedTestProvider()
    getSqlite().exec(`
      INSERT INTO spaces (id,name,slug,createdAt) VALUES ('other','Other','other','2026-01-01');
      INSERT INTO vps (id, providerId) VALUES ('v', 'prov-1');
      INSERT INTO ${table}_runs (id, runId, spaceId, probePublicIp, matchedVpsId, status, createdAt, completedAt) VALUES
        ('a','a','space-main','192.0.2.1','v','complete','2026-01-01','2026-01-01'),
        ('b','b','space-main','192.0.2.1','v','complete','2026-01-01','2026-01-01'),
        ('c','c','space-main','192.0.2.2',NULL,'complete','2026-01-02','2026-01-02'),
        ('d','d','other','192.0.2.1','v','complete','2026-01-03','2026-01-03');
      INSERT INTO ${table}_results (id,runId,serviceKey,serviceLabel,status,${field})
        SELECT id, id, 'key-' || id, 'service', 'ok', 'primary' FROM ${table}_runs;
    `)
  })
  afterEach(closeDb)

  it('выбирает последний запуск для каждого IP и сохраняет результаты при пагинации', () => {
    expect(repo.listCurrent()).toMatchObject([
      { id: 'c', vps: null, results: [{ serviceKey: 'key-c' }] },
      { id: 'b', vps: { providerName: 'Test Host' }, results: [{ serviceKey: 'key-b' }] },
    ])
    const page = repo.listHistory({ limit: 2 })
    expect(page.items.map((r) => r.id)).toEqual(['c', 'b'])
    expect(repo.listHistory({ cursor: page.nextCursor! }).items).toMatchObject([
      { id: 'a', results: [{ serviceKey: 'key-a' }] },
    ])
    expect(runWithSpace('other', () => repo.listCurrent())).toMatchObject([{ id: 'd', vps: null }])
  })
})
