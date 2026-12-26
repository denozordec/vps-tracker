// pnpm --filter @cfdm/api build && node apps/api/scripts/benchmark.js
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus, release } from 'node:os'
import { resolve } from 'node:path'
import { mock } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { today, now, fixture, seed } from './benchmark-fixture.js'

const { values } = parseArgs({ options: {
  root: { type: 'string' }, out: { type: 'string' }, compare: { type: 'string' }, revision: { type: 'string' },
} })
const root = resolve(values.root ?? fileURLToPath(new URL('../../../', import.meta.url)))
const revision = values.revision ?? (existsSync(resolve(root, '.git'))
  ? execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() : 'archive')
const rounds = 2, warmup = 3, repetitions = 25
const report = {
  revision, fixture, rounds, warmup, repetitions,
  environment: { node: process.version, os: process.platform, release: release(), arch: process.arch, cpu: cpus()[0]?.model },
  results: [], unavailable: [], errors: [],
}
Object.assign(process.env, { DB_PATH: ':memory:', VITEST: 'true', AUTH_REQUIRED: 'false', LOG_LEVEL: 'silent', TZ: fixture.timezone })
mock.timers.enable({ apis: ['Date'], now: Date.parse(now) })
const { buildApp } = await import(pathToFileURL(resolve(root, 'apps/api/dist/index.js')))
const { getSqlite, closeDb } = await import(pathToFileURL(resolve(root, 'packages/db/dist/index.js')))

// Считаем исполнения, включая повторные вызовы подготовленного запроса, только в процессе замера.
let reads, requests
const statement = Object.getPrototypeOf(getSqlite().prepare('SELECT 1'))
for (const method of ['all', 'get', 'iterate']) {
  const execute = statement[method]
  statement[method] = function (...args) {
    const result = execute.apply(this, args)
    reads?.push({ sql: this.source, args, rows: method === 'all' ? result.length : undefined })
    return result
  }
}
report.environment.sqlite = getSqlite().prepare('SELECT sqlite_version()').pluck().get()

function financePlans(queries, ranged) {
  return ['payments', 'balance_ledger'].map(table => {
    const sources = queries.filter(q => q.sql.toLowerCase().replaceAll('"', '').includes('from ' + table))
    const query = sources.find(q => /select id,spaceId,type,date/i.test(q.sql) &&
      q.sql.toLowerCase().split('union all')[0].includes('from ' + table)) ?? sources.at(-1)
    assert.ok(query, `Нет чтения ${table}`)
    const db = getSqlite()
    // Для iterate() считаем строки вне замера, без обёртки на каждую запись.
    const rows = query.rows ?? db.prepare(`SELECT count(*) FROM (${query.sql})`).pluck().get(...query.args)
    const plan = db.prepare('EXPLAIN QUERY PLAN ' + query.sql).all(...query.args).map(row => row.detail)
    if (ranged) assert.match(plan.join(' '), /USING .*INDEX .*spaceId=.*date>.*date</i, `${table}: ${plan}`)
    const probe = sources.find(q => /^SELECT 1 FROM/i.test(q.sql))
    const index = probe && db.prepare('EXPLAIN QUERY PLAN ' + probe.sql).all(...probe.args).map(row => row.detail)
    if (index) assert.match(index.join(' '), /snapshot_extra/)
    return { table, rows, plan, index }
  })
}

function unique(rows, count) {
  assert.equal(rows.length, count)
  assert.equal(new Set(rows.map(row => row.id)).size, count)
}

async function probe(send) {
  requests = 0
  reads = []
  const start = performance.now()
  const cpu = process.cpuUsage()
  const response = await send()
  const elapsed = performance.now() - start
  const { user, system } = process.cpuUsage(cpu)
  const queries = reads
  reads = undefined
  assert.equal(requests, 1, `HTTP: ${requests} вместо 1`)
  return { response, elapsed, queries, cpuMs: (user + system) / 1000 }
}

async function run(app, operations, round) {
  const n = operations / 2
  // В каждом из последних 179 дней есть по 4 или 35 пар (170 ₽ + 10 ₽).
  const pairs = operations === 5000 ? 4 : 35
  const stats = '/api/dashboard/stats'
  const snapshot = '/api/data'
  const summary = '/api/finance/report?period=3m&today=' + today
  const details = summary + '&detail=1'
  const charts = '/api/finance/charts?year=2026&today=' + today
  app.addHook('onRequest', async () => { requests++ })
  await app.ready()

  async function measure(url, maxBytes, maxReads, check, { tag, invalidate } = {}) {
    const label = tag ? url + ' 304' : invalidate ? url + ' miss' : url
    if (values.root && url !== snapshot && url !== stats && !app.hasRoute({ method: 'GET', url: url.split('?')[0] })) {
      if (!report.unavailable.includes(label)) report.unavailable.push(label)
      return
    }
    const headers = tag ? { 'if-none-match': tag } : {}
    const result = { operations, round, label, maxBytes, maxReads, requests: 0, sqlReads: 0, errors: 0 }
    report.results.push(result)
    const times = [], cpu = []
    let lastTag
    let first
    try {
      for (let i = 0; i < 1 + warmup + repetitions; i++) {
        // Даём Fastify завершить предыдущий ответ и освободить буферы вне замера.
        await new Promise(resolve => setImmediate(resolve))
        invalidate?.(i)
        const { response, elapsed, queries, cpuMs } = await probe(() => app.inject({ url, headers }))
        const bytes = response.rawPayload.length
        assert.equal(response.statusCode, tag ? 304 : 200)
        if (url === snapshot && invalidate) {
          assert.notEqual(response.headers.etag, lastTag)
          lastTag = response.headers.etag
        }
        assert.ok(bytes <= maxBytes, `байты: ${bytes} > ${maxBytes}`)
        assert.ok(queries.length <= maxReads, `SQL: ${queries.length} > ${maxReads}`)
        if (url === summary || url === charts) assert.equal(response.headers['x-finance-cache'], first && !invalidate ? 'hit' : 'miss')
        if (!first) {
          first = response
          result.cold = { ms: +elapsed.toFixed(3), bytes, requests, sqlReads: queries.length, memory: process.memoryUsage() }
          if (!tag) {
            const data = response.json()
            check(data)
            if (url === summary) result.selectedRows = data.selectedRows
          }
          if (!tag && [snapshot, summary, details].includes(url)) result.plans = financePlans(queries, url !== snapshot)
        } else {
          assert.ok(first.rawPayload.equals(response.rawPayload), 'повторный ответ отличается от первого')
          if (i <= warmup) continue
          result.requests += requests
          result.sqlReads = Math.max(result.sqlReads, queries.length)
          result.bytes = bytes
          times.push(elapsed)
          cpu.push(cpuMs)
        }
      }
      times.sort((a, b) => a - b)
      const percentile = q => +times[Math.ceil(q * repetitions) - 1].toFixed(3)
      result.medianMs = percentile(0.5)
      result.p95Ms = percentile(0.95)
      result.cpuMs = +(cpu.reduce((a, b) => a + b, 0) / cpu.length).toFixed(3)
      result.memory = process.memoryUsage()
      console.log(JSON.stringify(result))
      return first.headers.etag
    } catch (error) {
      result.errors++
      throw new Error(`${label} (${operations}, прогон ${round}): ${error.message}`, { cause: error })
    }
  }

  await measure(stats, 2000, 12, data => {
    assert.deepEqual([data.totalVpsCount, data.activeVpsCount, data.accountCount], [500, 500, 25])
    assert.deepEqual([data.monthlyBurnEstimate, data.totalBalanceApi], [150000, 500000])
  })
  const checkSnapshot = data => {
    unique(data.vps, 500)
    unique(data.providerAccounts, 25)
    unique(data.payments, n)
    unique(data.balanceLedger, n)
    assert.ok(data.payments.every(row => row.amount === 170 && row.currency === 'RUB'))
    assert.ok(data.balanceLedger.every(row => row.amount === 10 && row.direction === 'debit'))
  }
  const etag = await measure(snapshot, 410000 + operations * 190, 20, checkSnapshot)
  assert.ok(etag, 'У снимка отсутствует ETag')
  await measure(snapshot, 0, 5, null, { tag: etag })
  // Two real edits with a stable final payload. A new ETag must force a full rebuild.
  const change = getSqlite().prepare("UPDATE payments SET note = ? WHERE id = 'pay1'")
  const invalidate = getSqlite().transaction(() => {
    change.run('changed')
    change.run('Monthly payment')
  })
  await measure(snapshot, 410000 + operations * 190, 20, checkSnapshot, { invalidate })
  await measure('/api/inventory', 430000, 15, data => {
    unique(data.vps, 500)
    unique(data.providerAccounts, 25)
    assert.equal(data.balanceLedger.reduce((sum, row) => sum + row.amount, 0), 10 * n)
  })
  await measure('/api/inventory/estimates', 12000, 15, data => {
    assert.equal(data.estimates.length, fixture.accounts)
    assert.ok(data.estimates.every(([, value]) => value.amount === 20000))
  })
  for (const [path, amount] of [['payments', 170], ['balance-ledger', -10]]) {
    for (const search of ['', '&q=checked']) {
      const matched = search ? n / 100 : n
      await measure(`/api/${path}/journal?limit=50&offset=0${search}`, 20000, 12, data => {
        unique(data.rows, Math.min(50, matched))
        assert.deepEqual([data.counts.all, data.matched, data.total, data.missing], [matched, matched, matched * amount, 0])
        if (search) assert.ok(data.rows.every(row => row.note.includes('checked')))
      })
    }
  }
  function checkReport(data) {
    assert.equal(data.selectedRows, 179 * pairs * 2)
    assert.equal(data.operationCount, 87 * pairs * 2)
    assert.equal(data.current.total, 87 * pairs * 180)
    assert.equal(data.previous.total, 88 * pairs * 180)
  }
  await measure(summary, 4000, 12, checkReport)
  // Смена курса до запроса сбрасывает кеш и не меняет рублёвые суммы.
  const rate = getSqlite().prepare("UPDATE providers SET usdRate = ? WHERE id = 'p'")
  await measure(summary, 4000, 12, checkReport, { invalidate: i => rate.run(90 + i % 2) })
  let detailRevision
  await measure(details, 30000 + 179 * pairs * 2 * 190, 12, data => {
    unique(data.payments, 179 * pairs)
    unique(data.balanceLedger, 179 * pairs)
    detailRevision = data.revision
  })
  if (!values.root || detailRevision) {
    const current = summary + '&detail=current'
    await measure(current, 30000 + 87 * pairs * 2 * 190, 12, data => {
      unique(data.payments, 87 * pairs)
      unique(data.balanceLedger, 87 * pairs)
    })
    assert.match(detailRevision, /^[a-f0-9]{64}$/)
    await measure(current + '&revision=' + detailRevision, 64, 5, data => assert.deepEqual(data, { unchanged: true }))
  }
  await measure(charts, 4000, 12, data => {
    const annualPairs = operations === 5000 ? 1390 : 12420
    assert.equal(data.expenseCount, annualPairs * 2)
    assert.equal(data.expenses.reduce((sum, value) => sum + value, 0), annualPairs * 180)
    assert.equal(data.payments[11], 26 * pairs * 170)
    assert.equal(data.expenses[11], 26 * pairs * 180)
  })
  if (round === 1 && operations === 5000) {
    // Контрольная регрессия вне замера. Счётчик обязан заметить лишнюю загрузку снимка.
    await assert.rejects(probe(async () => {
      await app.inject(snapshot)
      return app.inject(stats)
    }), /HTTP: 2 вместо 1/)
  }
}

function compare(base) {
  assert.deepEqual(base.fixture, fixture)
  assert.deepEqual(base.environment, report.environment)
  assert.deepEqual([base.rounds, base.warmup, base.repetitions], [rounds, warmup, repetitions])
  assert.deepEqual(base.errors, [])
  report.base = base.revision
  report.comparison = []
  for (const { label, operations, round } of report.results) {
    if (round !== 1) continue
    const sample = run => run.results.filter(row => row.label === label && row.operations === operations)
    const before = sample(base), after = sample(report)
    if (!before.length) continue
    assert.equal(before.length, rounds)
    const range = (rows, key) => rows.map(row => row[key]).sort((a, b) => a - b)
    for (const key of ['medianMs', 'p95Ms']) {
      const old = range(before, key), current = range(after, key)
      const slower = current[0] > old.at(-1)
      report.comparison.push({ label, operations, key, old, current, slower })
      if (slower) console.warn(`${label} (${operations}) ${key}: ${old.join('–')} → ${current.join('–')}`)
    }
  }
}

try {
  for (let round = 1; round <= rounds; round++) {
    for (const operations of fixture.operations) {
      const app = await buildApp()
      try {
        const start = performance.now()
        seed(getSqlite(), operations)
        const seedMs = performance.now() - start
        report.writes ??= []
        report.writes.push({ round, operations, seedMs: +seedMs.toFixed(3) })
        await run(app, operations, round)
      } finally {
        await app.close()
        closeDb()
      }
    }
  }
  if (values.compare) compare(JSON.parse(readFileSync(values.compare, 'utf8')))
} catch (error) {
  report.errors.push(error.message)
  throw error
} finally {
  if (values.out) writeFileSync(values.out, JSON.stringify(report, null, 2) + '\n')
}
