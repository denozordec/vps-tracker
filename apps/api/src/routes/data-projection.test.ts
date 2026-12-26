import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getSqlite } from '@cfdm/db'
import { resetTestDb } from '@cfdm/db/test-setup'
import { getSnapshot, providersRepository, vpsRepository } from '@cfdm/db/repositories/snapshot'
import { buildApp } from '../index.js'

describe('GET /api/data — полное содержимое и повторные запросы', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  beforeEach(async () => {
    vi.stubEnv('AUTH_REQUIRED', 'false')
    vi.stubEnv('LOG_LEVEL', 'silent')
    resetTestDb()
    app = await buildApp()
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await app.close()
    closeDb()
    vi.unstubAllEnvs()
  })

  it.each([0, 10, 100])('сравнивает все поля и порядок при %i%% расширенных строк', async percent => {
    const db = getSqlite()
    for (const table of ['payments', 'balance_ledger']) {
      const direction = table === 'balance_ledger'
      const insert = db.prepare(`INSERT INTO ${table} (id,type,date,amount,note,currency${direction ? ',direction' : ''})
        VALUES (?, 'manual', ?, ?, ?, 'RUB'${direction ? ", 'debit'" : ''})`)
      for (let i = 0; i < 10; i++) insert.run(String(i), '2026-01-0' + (i % 3 + 1), i + 0.125, '₽ "тест"\n' + i)
      db.exec(`UPDATE ${table} SET fxBase='RUB',fxRate=1,fxDate=date,fxSource='identity';
        UPDATE ${table} SET serviceFrom='2026-01-01',serviceUntil='2026-01-31',fxRate=90.005,
          fxSource='provider' WHERE CAST(id AS INTEGER) < ${percent / 10}`)
    }
    // The reference projection runs without the fast path, outside the request's read transaction.
    const expected = JSON.parse(JSON.stringify(getSnapshot()))
    const response = await app.inject('/api/data')
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual(expected)
    for (const rows of [response.json().payments, response.json().balanceLedger]) {
      expect(rows).toHaveLength(10)
      expect(rows.filter((r: { fxRate?: number }) => r.fxRate === 90.005)).toHaveLength(percent / 10)
    }
  })

  it('сохраняет историческую валюту при пустой исходной валюте и неизвестный курс', async () => {
    getSqlite().exec(`INSERT INTO payments (id,type,date,amount,currency) VALUES
      ('a','topup','2026-01-01',1,NULL), ('b','topup','2026-01-02',2,char(9)), ('c','topup','2026-01-03',3,'USD');
      UPDATE payments SET fxRate=1,fxSource='identity',fxBase='RUB',fxDate=date WHERE id IN ('a','b');
      UPDATE payments SET fxRate=NULL,fxSource=NULL,fxBase='EUR',fxDate=date WHERE id='c'`)
    const { payments } = (await app.inject('/api/data')).json()
    expect(payments).toMatchObject([
      { id: 'c', fxBase: 'EUR', fxRate: null, fxSource: null },
      { id: 'b', fxBase: 'RUB', fxRate: 1, fxDate: '2026-01-02' },
      { id: 'a', fxBase: 'RUB', fxRate: 1, fxDate: '2026-01-01' },
    ])
  })

  it('пропускает пересборку до первой записи, включая изменение времени пробы', async () => {
    vpsRepository.create({ status: 'active' })
    const first = await app.inject('/api/data')
    const list = vi.spyOn(providersRepository, 'list')
    const conditional = () => app.inject({ url: '/api/data', headers: { 'if-none-match': first.headers.etag! } })
    const same = await conditional()
    expect([same.statusCode, same.body]).toEqual([304, ''])
    expect((await app.inject('/api/data')).body).toBe(first.body)
    expect(list).not.toHaveBeenCalled()
    getSqlite().exec("UPDATE vps SET last_health_checked_at='2026-12-01T10:00:00Z'")
    const updated = await conditional()
    expect(updated.statusCode).toBe(200)
    expect(updated.json().vps[0].lastHealthCheckedAt).toBe('2026-12-01T10:00:00Z')
    expect(list).toHaveBeenCalledOnce()
  })
})
