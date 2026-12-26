// node --expose-gc apps/api/scripts/benchmark-journals.js [--root ../baseline] [--out journal.json]
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mock } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { seed, fixture, now } from './benchmark-fixture.js'

const { values } = parseArgs({ options: { root: { type: 'string' }, out: { type: 'string' } } })
const root = resolve(values.root ?? fileURLToPath(new URL('../../../', import.meta.url)))
Object.assign(process.env, { DB_PATH: ':memory:', VITEST: 'true', AUTH_REQUIRED: 'false', LOG_LEVEL: 'silent', TZ: fixture.timezone })
mock.timers.enable({ apis: ['Date'], now: Date.parse(now) })
const { buildApp } = await import(pathToFileURL(resolve(root, 'apps/api/dist/index.js')))
const { getSqlite, closeDb } = await import(pathToFileURL(resolve(root, 'packages/db/dist/index.js')))
const app = await buildApp()
const db = getSqlite()
const operations = 50000, warmup = 3, repetitions = 25
seed(db, operations)
await app.ready()
const results = []
const range = '&from=2026-12-24&to=2026-12-26'

// Instrument an extra request only. JS callbacks, their arguments and EXPLAIN distort timing.
async function diagnostics(url, table) {
  const callbacks = {}, plans = [], statements = []
  let idBytes = 0
  const register = db.function
  const statement = Object.getPrototypeOf(db.prepare('SELECT 1'))
  const methods = { get: statement.get, all: statement.all, iterate: statement.iterate }
  db.function = function (name, ...args) {
    const fn = args.pop()
    return register.call(this, name, ...args, new Proxy(fn, { apply(target, self, params) {
      callbacks[name] = (callbacks[name] ?? 0) + 1
      return Reflect.apply(target, self, params)
    } }))
  }
  for (const method of Object.keys(methods)) {
    statement[method] = function (...args) {
      const result = methods[method].apply(this, args)
      if (this.source.includes('FROM ' + table + ' j')) {
        if (typeof result === 'string') idBytes += Buffer.byteLength(result)
        const plan = methods.all.apply(db.prepare('EXPLAIN QUERY PLAN ' + this.source), args).map(row => row.detail)
        plans.push({ sql: this.source, plan })
        statements.push(args)
      }
      return result
    }
  }
  try {
    assert.equal((await app.inject({ url })).statusCode, 200)
  } finally {
    Object.assign(statement, methods)
    db.function = register
  }
  const calls = { ...callbacks }
  // Replay with the same indexes, counting candidate visits before residual predicates and LIMIT.
  let visits = 0
  db.function('journal_visited', () => { visits++; return 1 })
  for (const [i, query] of plans.entries()) {
    visits = 0
    const sql = query.sql.replace('j.spaceId = @space', 'j.spaceId = @space AND journal_visited()')
    db.prepare(sql).all(...statements[i])
    query.visits = visits
  }
  if (!values.root && url.includes(range)) {
    assert.equal(plans.filter(p => p.sql.includes('@from')).length, 2)
    for (const { plan } of plans.filter(p => p.sql.includes('@from'))) {
      assert.match(plan.join(' '), /spaceId=.*date>.*date</i)
    }
  }
  return { callbacks: calls, idBytes, plans }
}

for (const [path, table, amount, frequent] of [['payments', 'payments', 170, 'monthly'], ['balance-ledger', 'balance_ledger', -10, 'daily']]) {
  for (const dates of ['', range]) {
    for (const term of ['', 'checked', frequent]) {
      const expected = db.prepare(`SELECT id FROM ${table} WHERE spaceId='space-main'` +
        (dates ? " AND date BETWEEN '2026-12-24' AND '2026-12-26'" : '') +
        (term ? " AND note LIKE '%" + term + "%'" : '') + ' ORDER BY date DESC,id DESC').pluck().all()
      for (const offset of [0, 50]) {
        const url = `/api/${path}/journal?limit=50&offset=${offset}${dates}` + (term ? '&q=' + term : '')
        const times = []
        global.gc?.()
        const before = process.memoryUsage()
        let cold, payload
        for (let i = 0; i <= warmup + repetitions; i++) {
          await new Promise(resolve => setImmediate(resolve))
          const start = performance.now()
          const response = await app.inject({ url })
          const elapsed = performance.now() - start
          assert.equal(response.statusCode, 200)
          if (!i) {
            cold = { ms: +elapsed.toFixed(3), memory: process.memoryUsage() }
            const data = response.json()
            payload = response.rawPayload
            assert.deepEqual(data.rows.map(row => row.id), expected.slice(offset, offset + 50))
            assert.deepEqual([data.matched, data.counts.all, data.total, data.missing], [expected.length, expected.length, expected.length * amount || 0, 0])
          } else {
            assert.ok(payload.equals(response.rawPayload))
            if (i > warmup) times.push(elapsed)
          }
        }
        const memory = process.memoryUsage()
        times.sort((a, b) => a - b)
        const percentile = q => +times[Math.ceil(q * repetitions) - 1].toFixed(3)
        const row = { url, matched: expected.length, bytes: payload.length, median: percentile(0.5), p95: percentile(0.95), before, cold, memory,
          ...await diagnostics(url, table) }
        results.push(row)
        console.log(url, row.matched, cold.ms, row.median, row.p95, row.callbacks, row.idBytes)
      }
    }
  }
}
await app.close()
closeDb()
mock.timers.reset()
if (values.out) writeFileSync(values.out, JSON.stringify({ fixture, operations, warmup, repetitions, results }, null, 2))
