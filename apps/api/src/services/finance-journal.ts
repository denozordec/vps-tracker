import { getCurrentSpaceId, getSqlite } from '@cfdm/db'
import { providerAccountsRepository, providersRepository, settingsRepository } from '@cfdm/db/repositories/snapshot'
import { journalQuery, paymentTypeLabel, type JournalKind, type JournalPage, type JournalQuery } from '@cfdm/shared/contracts/finance-journal'
import { normalizeRatesPayload, type RatesData } from '@cfdm/shared/utils/billing'
import { transactionAmounts, type FinanceOperation } from '@cfdm/shared/utils/finance'
import { localDateKey } from '@cfdm/shared/utils/paid-until'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { fetchSavedRates } from './rates.js'

type Bucket = FinanceOperation & { category: JournalKind, n: number, recent: number, recentAmount: number }
const paymentKind = `CASE trim(j.type)
  WHEN 'provider_balance_topup' THEN 'topup' WHEN 'topup' THEN 'topup'
  WHEN 'direct_vps_payment' THEN 'direct' ELSE 'charges' END`
const day = 'CASE WHEN length(j.date)=10 THEN j.date ELSE cfdm_day(j.date) END'

function readJournal(ledger: boolean, f: JournalQuery, rates: RatesData | null): JournalPage<unknown> | { rows: unknown[] } {
  const db = getSqlite()
  const money = transactionAmounts({
    settings: settingsRepository.list(), providers: providersRepository.list(), providerAccounts: providerAccountsRepository.list(),
  }, rates)
  const plan = f.status !== 'posted'
  const table = plan ? 'financial_plans' : ledger ? 'balance_ledger' : 'payments'
  const category = ledger ? 'j.direction' : paymentKind
  const space = 'j.spaceId = @space' + (plan ? ' AND j.kind = @journal AND j.status = @status' : '')
  const now = new Date()
  const today = localDateKey(now)
  now.setDate(now.getDate() - 29)
  const params = { ...f, space: getCurrentSpaceId(), journal: ledger ? 'ledger' : 'payment', today, recent: localDateKey(now), matches: '' }

  const conditions = [space]
  if (f.account) conditions.push('j.providerAccountId = @account')
  if (f.provider) conditions.push('a.providerId = @provider')
  if (f.vps) conditions.push('v.id = @vps')
  if (f.project) conditions.push('v.project = @project')
  if (f.from) conditions.push(`${day} >= @from`)
  if (f.to) conditions.push(`${day} <= @to`)
  const joins = [
    (f.provider || f.sort === 'account') && 'LEFT JOIN provider_accounts a ON a.id=j.providerAccountId AND a.spaceId=j.spaceId',
    f.sort === 'account' && 'LEFT JOIN providers p ON p.id=a.providerId AND p.spaceId=j.spaceId',
    (f.vps || f.project) && 'LEFT JOIN vps v ON v.id=j.vpsId AND v.spaceId=j.spaceId',
  ].filter(Boolean).join(' ')
  // The statements below run synchronously in one read transaction, with this space's rates.
  const currencyRow = (id: unknown, currency: unknown, amount = 0): FinanceOperation => ({
    id: '', type: '', date: '', amount, providerAccountId: String(id ?? ''), currency: String(currency ?? ''),
  })
  if (f.currency) {
    db.function('journal_currency', (id, currency) => money.transactionCurrency(currencyRow(id, currency)))
    conditions.push('journal_currency(j.providerAccountId,j.currency) = @currency')
  }
  if (f.q) {
    const terms = f.q.toLowerCase().split(/\s+/)
    const accountTerms = new Map<string, string>()
    for (const [id, account] of money.accounts) {
      const provider = money.providerById.get(account.providerId)
      accountTerms.set(id, [account.name, provider?.name].join(' ').toLowerCase())
    }
    const serverTerms = new Map<string, string>()
    const servers = db.prepare('SELECT id,ip,dns,project FROM vps WHERE spaceId=?').all(params.space) as
      { id: string, ip: string, dns: string, project: string }[]
    for (const v of servers) serverTerms.set(v.id, [v.ip, v.dns, v.project].join(' ').toLowerCase())
    const labels = new Map<unknown, string>()
    const currencies = new Map<unknown, string>()
    // SQLite lower() is ASCII-only. Match each term literally, including Cyrillic and decimal commas.
    db.function('journal_match', (id, accountId, vpsId, currency, type, amount, date, note) => {
      if (!labels.has(type)) {
        const label = ledger ? (type === 'credit' ? 'Приход' : 'Списание')
          : paymentTypeLabel(String(type)) + (type === 'direct_vps_payment' ? ' оплата vps' : '')
        labels.set(type, label.toLowerCase())
      }
      const key = String(currency ?? '').trim() || 'account:' + accountId
      if (!currencies.has(key)) currencies.set(key, money.transactionCurrency(currencyRow(accountId, currency)).toLowerCase())
      const text = [id, note, date].join(' ').toLowerCase()
      return Number(terms.every(term => text.includes(term) || labels.get(type)?.includes(term)
        || currencies.get(key)?.includes(term) || accountTerms.get(String(accountId))?.includes(term)
        || serverTerms.get(String(vpsId))?.includes(term) || String(amount).includes(term.replace(',', '.'))))
    })
    conditions.push(`journal_match(j.id,j.providerAccountId,j.vpsId,j.currency,${ledger ? 'j.direction' : 'j.type'},j.amount,j.date,j.note)`)
  }
  if (f.sort === 'amount') {
    db.function('journal_value', (id, currency, amount) => money.transactionValue(currencyRow(id, currency, Number(amount))))
  }
  const sort = {
    date: 'j.date', note: 'j.note COLLATE NOCASE', type: ledger ? 'j.direction' : "CASE WHEN j.type='topup' THEN 'provider_balance_topup' ELSE j.type END",
    account: "concat_ws(' ',p.name,a.name) COLLATE NOCASE", amount: 'journal_value(j.providerAccountId,j.currency,j.amount)',
  }[f.sort]
  let source = `FROM ${table} j ${joins} WHERE ${conditions.join(' AND ')}`
  if (f.q && !f.export) {
    // Share hit IDs between the aggregate and the page in this read transaction.
    params.matches = db.prepare(`SELECT json_group_array(j.rowid) ${source}`).pluck().get(params) as string
    source = `FROM ${table} j ${f.sort === 'account' ? joins : ''} WHERE ${space} AND j.rowid IN (SELECT value FROM json_each(@matches))`
  }
  const fields = plan
    ? 'j.id,j.date,j.type,j.currency,j.amount,j.note,j.providerAccountId,j.vpsId,j.status,j.serviceFrom,j.serviceUntil' + (ledger ? ',j.direction' : '')
    : `j.*, (SELECT fp.id FROM financial_plans fp WHERE fp.spaceId=j.spaceId AND fp.kind=@journal AND fp.postedId=j.id) AS planId`
  const rows = db.prepare(`SELECT ${fields} ${source} ${f.kind ? `AND ${category} = @kind` : ''}
    ORDER BY ${sort} ${f.order}, j.id ${f.order} ${f.export ? '' : 'LIMIT @limit OFFSET @offset'}`).all(params)
  if (f.export) return { rows }

  // Group before conversion. The number of groups scales with account/currency pairs, not operations.
  const group = (from: string, recent: boolean) => db.prepare(`
    SELECT j.providerAccountId,j.currency,${category} AS category, COUNT(*) AS n, SUM(j.amount) AS amount
      ${recent ? `, COUNT(*) FILTER(WHERE ${day} BETWEEN @recent AND @today) AS recent,
        SUM(j.amount) FILTER(WHERE ${day} BETWEEN @recent AND @today) AS recentAmount` : ''}
    ${from} GROUP BY j.providerAccountId,j.currency,category`).all(params) as Bucket[]
  const all = group(`FROM ${table} j WHERE ${space}`, !ledger)
  const selected = conditions.length === 1 ? all : group(source, false)
  const counts = { all: 0, direct: 0, topup: 0, charges: 0, credit: 0, debit: 0 }
  const sums = { direct: 0, topup: 0, charges: 0, credit: 0, debit: 0 }
  const originals = new Map<string, number>()
  const currencies = new Set<string>()
  const recent = { count: 0, total: 0 }
  let size = 0
  let missing = 0
  for (const bucket of all) {
    size += bucket.n
    currencies.add(money.transactionCurrency(bucket))
    if (bucket.recent) {
      recent.count += bucket.recent
      recent.total += money.transactionValue({ ...bucket, amount: bucket.recentAmount })
    }
  }
  for (const bucket of selected) {
    const kind = bucket.category
    counts.all += bucket.n
    counts[kind] += bucket.n
    if (f.kind && f.kind !== kind) continue
    const currency = money.transactionCurrency(bucket)
    originals.set(currency, (originals.get(currency) ?? 0) + (kind === 'debit' ? -bucket.amount : bucket.amount))
    const value = money.transactionValue(bucket)
    if (!Number.isFinite(value)) missing += bucket.n
    sums[kind] += value
  }
  const total = sums.credit - sums.debit + sums.direct + sums.topup + sums.charges
  return {
    rows, counts, sums, size, missing, total, recent, matched: counts[f.kind ?? 'all'],
    currencies: [...currencies].sort(), originals: [...originals],
  }
}

export function journalHandler(ledger: boolean) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const parsed = journalQuery.safeParse(req.query)
    const kind = parsed.success && parsed.data.kind
    if (!parsed.success || (kind && ledger !== (kind === 'credit' || kind === 'debit'))) {
      return reply.code(400).send({ error: { code: 'VALIDATION', message: 'Некорректные параметры журнала' } })
    }
    const url = settingsRepository.getBySpace()?.ratesUrl?.trim()
    const rates = url ? normalizeRatesPayload(await fetchSavedRates(url).catch(() => null)) : null
    return getSqlite().transaction(() => readJournal(ledger, parsed.data, rates))()
  }
}

export function journalReferencesValid(row: { providerAccountId?: string | null, vpsId?: string | null }) {
  const db = getSqlite()
  const space = getCurrentSpaceId()
  return (!row.providerAccountId || !!db.prepare('SELECT 1 FROM provider_accounts WHERE spaceId=? AND id=?').get(space, row.providerAccountId))
    && (!row.vpsId || !!db.prepare('SELECT 1 FROM vps WHERE spaceId=? AND id=?').get(space, row.vpsId))
}
