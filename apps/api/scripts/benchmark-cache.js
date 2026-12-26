// Node >=22.15. Build the target checkout first, then run with --root <checkout> --out <file.json>.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { cpus } from 'node:os'
import { resolve } from 'node:path'
import { mock } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: {
  root: { type: 'string' }, out: { type: 'string' }, baseline: { type: 'boolean' },
} })
const root = values.root ?? fileURLToPath(new URL('../../../', import.meta.url))
const moduleUrl = path => pathToFileURL(resolve(root, path)).href
const today = '2026-12-26'
const now = today + 'T12:00:00Z'
const warmup = 3, repetitions = 25
Object.assign(process.env, {
  DB_PATH: ':memory:', VITEST: 'true', AUTH_REQUIRED: 'true', AUTH_JWT_SECRET: 'benchmark-only-local',
  LOG_LEVEL: 'silent', TZ: 'UTC',
})
mock.timers.enable({ apis: ['Date'], now: Date.parse(now) })

// Count real call sites only in the benchmark process. Fail if the target build changes shape.
const hooks = registerHooks({
  load(url, context, next) {
    const mod = next(url, context)
    const snapshot = url.endsWith('/db/dist/repositories/snapshot.js')
    if (!snapshot && !url.endsWith('/api/dist/routes/inventory.js')) return mod
    const site = snapshot ? 'function getDashboardSnapshot(now = new Date()) {' : 'digest(row)'
    const source = mod.source.toString()
    assert.ok(source.includes(site), url)
    return { ...mod, source: source.replace(site, snapshot
      ? site + ' globalThis.snapshots++;' : '(globalThis.hashes++, digest(row))') }
  },
})
const { buildApp } = await import(moduleUrl('apps/api/dist/index.js'))
const { closeDb, getSqlite, MAIN_SPACE_ID } = await import(moduleUrl('packages/db/dist/index.js'))
const { spacesRepository } = await import(moduleUrl('packages/db/dist/repositories/spaces.js'))
hooks.deregister()
const report = {
  node: process.version, os: process.platform, cpu: cpus()[0].model,
  sqlite: getSqlite().prepare('SELECT sqlite_version()').pluck().get(),
  now, warmup, repetitions, results: [],
}
const statement = Object.getPrototypeOf(getSqlite().prepare('SELECT 1'))
let reads, history
for (const method of ['all', 'get', 'iterate']) {
  const execute = statement[method]
  statement[method] = function (...args) {
    reads++
    if (/\bfrom\s+"?(payments|balance_ledger)\b/i.test(this.source)) history++
    return execute.apply(this, args)
  }
}

function seed(db, size) {
  spacesRepository.create({ id: 'other', name: 'Other', slug: 'other' })
  for (const user of ['a','b']) {
    spacesRepository.ensurePersonalSpace(user)
    spacesRepository.addMember(MAIN_SPACE_ID, user, 'member')
    spacesRepository.addMember('other', user, 'member')
  }
  db.exec("UPDATE settings SET baseCurrency='RUB', ratesUrl=''")
  for (const space of [MAIN_SPACE_ID, 'other']) {
    db.prepare(`INSERT INTO providers(id,spaceId,name,baseCurrency) VALUES (?,?,'Hoster','RUB')`).run(space,space)
    db.prepare(`INSERT INTO provider_accounts (id,spaceId,name,providerId,currency,balance_api,balance_currency,balance_updated_at)
      VALUES (?,?,'Account',?,'RUB',20000,'RUB',?)`).run(space,space,space,now)
    db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<?)
      INSERT INTO vps (id,spaceId,providerAccountId,providerId,ip,status,tariffType,currency,dailyRate,createdAt,monitoringEnabled,last_health_status)
      SELECT ?||i,?,?,?,'192.0.2.1','active','daily','RUB',10,?,1,'up' FROM n`).run(size,space,space,space,space,now)
  }
}

async function run(app, size) {
  const db = getSqlite()
  seed(db, size)
  const headers = (sub, space = MAIN_SPACE_ID) => ({
    'x-space-id': space,
    authorization: 'Bearer ' + app.jwt.sign({
      sub, name: sub, email: sub + '@example.org', apps: ['vps'], iss: app.authConfig.issuer,
      permissions: ['vps:vps:read','vps:dashboard:read','vps:payments:write'],
    }),
  })
  const a = headers('a')
  const get = (url, headers = a) => app.inject({ url, headers })
  const inventory = '/api/inventory'
  const stats = '/api/dashboard/stats'
  const id = MAIN_SPACE_ID + '1'
  globalThis.hashes = globalThis.snapshots = 0
  const full = (await get(inventory)).json()
  assert.deepEqual([full.vps.length, globalThis.snapshots, globalThis.hashes], [size, 1, size])

  // Measure only the final A request. Setup, B, writes, response checks and explicit GC stay outside.
  async function measure(label, prepare, request, check) {
    globalThis.gc?.()
    const samples = []
    let cpuUs = 0, maxRss = 0
    const counts = { reads: 0, history: 0, snapshots: 0, hashes: 0 }
    for (let i = 0; i < warmup + repetitions; i++) {
      await prepare?.(i)
      await new Promise(resolve => setImmediate(resolve))
      reads = history = globalThis.snapshots = globalThis.hashes = 0
      const startCpu = process.cpuUsage()
      const start = performance.now()
      const response = await request()
      const ms = performance.now() - start
      const cpu = process.cpuUsage(startCpu)
      const rss = process.memoryUsage.rss()
      check(response, i)
      if (i < warmup) continue
      samples.push(ms)
      cpuUs += cpu.user + cpu.system
      maxRss = Math.max(maxRss, rss)
      counts.reads += reads
      counts.history += history
      counts.snapshots += globalThis.snapshots
      counts.hashes += globalThis.hashes
    }
    samples.sort((a,b) => a - b)
    const percentile = q => +samples[Math.ceil(repetitions * q) - 1].toFixed(3)
    const result = {
      size, label, medianMs: percentile(.5), p95Ms: percentile(.95), cpuMs: +(cpuUs / 1000 / repetitions).toFixed(3),
      maxRssMiB: +(maxRss / 2**20).toFixed(1), ...counts,
    }
    assert.equal(counts.snapshots, values.baseline && (label.includes('ABA') || label === 'health') ? repetitions : 0)
    assert.equal(counts.hashes, values.baseline && (label.startsWith('inventory ') || label === 'health') ? size * repetitions : 0)
    report.results.push(result)
    console.log(JSON.stringify(result))
  }

  for (const url of [stats, inventory]) {
    const name = url === stats ? 'stats' : 'inventory'
    for (const [label, b] of [['AA'], ['ABA same', headers('b')], ['ABA other', headers('b', 'other')]]) {
      await measure(name + ' ' + label, b && (async () => assert.equal((await get(url,b)).statusCode, 200)),
        () => get(url), res => {
          assert.equal(res.statusCode, 200)
          const data = res.json()
          if (url === stats) assert.equal(data.totalVpsCount, size)
          else assert.equal(data.revision, full.revision)
        })
    }
  }
  let revision = full.revision
  const poll = () => get(inventory + '?since=' + revision)
  await measure('unchanged', null, poll, res => assert.equal(res.statusCode, 204))
  const status = i => i % 2 ? 'up' : 'down'
  const update = db.prepare('UPDATE vps SET last_health_status=? WHERE id=?')
  await measure('health', i => update.run(status(i),id), poll, (res,i) => {
    const delta = res.json()
    assert.deepEqual([delta.base,delta.health,delta.vps], [revision,[[id,status(i)]],[]])
    revision = delta.revision
  })
  if (size !== 500) return

  // Two journals of 25,000 operations distributed across 730 days.
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i < 24999)
    INSERT INTO payments (id,type,date,providerAccountId,vpsId,currency,amount)
    SELECT 'p'||i,'direct',date('2026-12-26','-'||(i%730)||' days'),'space-main','space-main'||(i%500+1),'RUB',170 FROM n;
    INSERT INTO balance_ledger (id,type,date,providerAccountId,vpsId,currency,amount,direction)
    SELECT 'm'||id,'manual',date,providerAccountId,vpsId,currency,10,'debit' FROM payments;`)
  const plans = '/api/financial-plans'
  const created = await app.inject({ method: 'POST', url: plans, headers: a, payload: {
    kind: 'payment', date: '2026-12-30', type: 'provider_balance_topup', providerAccountId: MAIN_SPACE_ID,
    amount: 100, currency: 'RUB',
  } })
  assert.equal(created.statusCode, 201)
  for (const route of ['report','charts']) {
    const url = '/api/finance/' + route + '?period=3m&today=' + today
    const initial = await get(url)
    assert.equal(initial.headers['x-finance-cache'], 'miss')
    assert.equal(route === 'report' ? initial.json().operationCount : initial.json().expenseCount, route === 'report' ? 6090 : 24840)
    await measure(route + ' after plan edit', async i => {
      assert.equal((await get(url)).headers['x-finance-cache'], 'hit')
      const edited = await app.inject({ method: 'PUT', url: plans + '/' + created.json().id, headers: a, payload: { amount: 101+i } })
      assert.equal(edited.json().amount, 101+i)
    }, () => get(url), res => {
      assert.equal(res.headers['x-finance-cache'], values.baseline ? 'miss' : 'hit')
      assert.equal(res.body, initial.body)
      if (!values.baseline) assert.equal(history, 0)
    })
  }
}

for (const size of [500,5000]) {
  const app = await buildApp()
  try {
    await run(app, size)
  } finally {
    await app.close()
    closeDb()
  }
}
if (values.out) writeFileSync(values.out, JSON.stringify(report,null,2) + '\n')
