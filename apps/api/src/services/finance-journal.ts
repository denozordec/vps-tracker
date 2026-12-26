import { getCurrentSpaceId, getSqlite } from '@cfdm/db'
import { providerAccountsRepository, providersRepository, settingsRepository } from '@cfdm/db/repositories/snapshot'
import { journalQuery, journalTotals, paymentLabels, type JournalKind, type JournalPage, type JournalQuery } from '@cfdm/shared/contracts/finance-journal'
import type { RatesData } from '@cfdm/shared/utils/billing'
import { financeDay, transactionAmounts, type FinanceOperation } from '@cfdm/shared/utils/finance'
import { MoneySum } from '@cfdm/shared/utils/money'
import { localDateKey } from '@cfdm/shared/utils/paid-until'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { readWithRates } from './rates.js'

type Bucket = FinanceOperation & { category: JournalKind, n: number, recent: number }
const paymentKind = `CASE trim(j.type)
  WHEN 'provider_balance_topup' THEN 'topup' WHEN 'topup' THEN 'topup'
  WHEN 'direct_vps_payment' THEN 'direct' ELSE 'charges' END`

// Keep raw operation types searchable only when there is no translated label.
const labels = Object.entries({ ...paymentLabels, direct_vps_payment: paymentLabels.direct_vps_payment + ' оплата vps' })

function readJournal(ledger: boolean, f: JournalQuery, rates: RatesData | null, onMissingRate?: () => void): JournalPage<unknown> | { rows: unknown[] } {
  const db = getSqlite()
  const money = transactionAmounts({
    settings: settingsRepository.list(), providers: providersRepository.list(), providerAccounts: providerAccountsRepository.list(),
  }, rates, 'current', onMissingRate)
  const plan = f.status !== 'posted'
  const table = plan ? 'financial_plans' : ledger ? 'balance_ledger' : 'payments'
  const category = ledger ? 'j.direction' : paymentKind
  const space = 'j.spaceId = @space' + (plan ? ' AND j.kind = @journal AND j.status = @status' : '')
  const normalize = f.zone && financeDay(f.zone)
  if (normalize) db.function('journal_day', normalize)
  const day = `CASE WHEN length(j.date)=10 THEN j.date ELSE ${normalize ? 'journal_day' : 'cfdm_day'}(j.date) END`
  const today = normalize ? normalize(new Date().toISOString()) : localDateKey()
  const params = { ...f, space: getCurrentSpaceId(), journal: ledger ? 'ledger' : 'payment', today }

  const conditions = [space]
  if (f.account) conditions.push('j.providerAccountId = @account')
  if (f.provider) conditions.push('a.providerId = @provider')
  if (f.vps) conditions.push('v.id = @vps')
  if (f.project) conditions.push('v.project = @project')
  // Two extra days on either side cover the largest difference between ISO and viewer offsets.
  if (f.from) conditions.push("j.date >= date(@from, '-2 days')")
  if (f.to) conditions.push("j.date < coalesce(date(@to, '+3 days'), '9999-12-32')")
  if (f.from && f.to) conditions.push(`${day} BETWEEN @from AND @to`)
  else if (f.from) conditions.push(`${day} >= @from`)
  else if (f.to) conditions.push(`${day} <= @to`)
  const joins = [
    (f.provider || f.sort === 'account') && 'LEFT JOIN provider_accounts a ON a.id=j.providerAccountId AND a.spaceId=j.spaceId',
    f.sort === 'account' && 'LEFT JOIN providers p ON p.id=a.providerId AND p.spaceId=j.spaceId',
    (f.vps || f.project) && 'LEFT JOIN vps v ON v.id=j.vpsId AND v.spaceId=j.spaceId',
  ].filter(Boolean).join(' ')
  // The statements below run synchronously in one read transaction, with this space's rates.
  const currencyRow = (id: unknown, currency: unknown, amount = 0): FinanceOperation => ({
    id: '', type: '', date: '', amount, providerAccountId: String(id ?? ''), currency: String(currency ?? ''),
  })
  if (f.currency || f.q) {
    db.function('journal_currency', (id, currency) => money.transactionCurrency(currencyRow(id, currency)))
  }
  if (f.currency) conditions.push('journal_currency(j.providerAccountId,j.currency) = @currency')
  if (f.q) {
    db.function('journal_lower', value => String(value ?? '').toLowerCase())
    db.function('journal_amount', amount => String(amount))
    const terms = [...new Set(f.q.toLowerCase().split(/\s+/))].sort((a, b) => b.length - a.length)
    for (const [i, term] of terms.entries()) {
      // LIKE is case-insensitive for ASCII. Keep wildcard characters literal and fold Unicode in JS.
      const literal = term.includes('\0') || /[%_\u0080-\uffff]/.test(term)
      Object.assign(params, { ['term' + i]: term, ['like' + i]: '%' + term + '%' })
      const has = (text: string) => literal ? `instr(journal_lower(${text}), @term${i})` : `${text} LIKE @like${i}`
      const parts = [
        has('j.note'), has('j.id'),
        `j.providerAccountId IN (SELECT a.id FROM provider_accounts a LEFT JOIN providers p
          ON p.id=a.providerId AND p.spaceId=a.spaceId WHERE a.spaceId=@space AND ${has("concat_ws(' ',a.name,p.name)")})`,
        `j.vpsId IN (SELECT id FROM vps WHERE spaceId=@space AND ${has("concat_ws(' ',ip,dns,project)")})`,
      ]
      if (ledger) {
        if ('приход'.includes(term)) parts.push("j.direction='credit'")
        if ('списание'.includes(term)) parts.push("j.direction IS NOT 'credit'")
      } else {
        for (const [type, label] of labels) if (label.toLowerCase().includes(term)) parts.push(`trim(j.type)='${type}'`)
        const exclude = labels.filter(([type]) => type.includes(term)).map(([type]) => `'${type}'`)
        parts.push(has('j.type') + (exclude.length ? ` AND trim(j.type) NOT IN (${exclude})` : ''))
      }
      if (/^[\dtz:+.-]+$/.test(term)) parts.push(has('j.date'))
      if (/^[a-z]{1,3}$/.test(term)) parts.push(has('journal_currency(j.providerAccountId,j.currency)'))
      if (/^[\d.,+e-]+$/.test(term)) parts.push(`instr(journal_amount(j.amount),replace(@term${i},',','.'))`)
      conditions.push('(' + parts.join(' OR ') + ')')
    }
  }
  if (f.sort === 'amount') {
    db.function('journal_value', (id, currency, amount) => money.transactionValue(currencyRow(id, currency, Number(amount))))
  }
  const sort = {
    date: 'j.date', note: 'j.note COLLATE NOCASE', type: ledger ? 'j.direction' : "CASE WHEN j.type='topup' THEN 'provider_balance_topup' ELSE j.type END",
    account: "concat_ws(' ',p.name,a.name) COLLATE NOCASE", amount: 'journal_value(j.providerAccountId,j.currency,j.amount)',
  }[f.sort]
  const source = `FROM ${table} j ${joins} WHERE ${conditions.join(' AND ')}`
  const fields = plan
    ? 'j.id,j.date,j.type,j.currency,j.amount,j.note,j.providerAccountId,j.vpsId,j.status,j.serviceFrom,j.serviceUntil' + (ledger ? ',j.direction' : '')
    : `j.*, (SELECT fp.id FROM financial_plans fp WHERE fp.spaceId=j.spaceId AND fp.kind=@journal AND fp.postedId=j.id) AS planId`
  const rows = db.prepare(`SELECT ${fields} ${source} ${f.kind ? `AND ${category} = @kind` : ''}
    ORDER BY ${sort} ${f.order}, j.id ${f.order} ${f.export ? '' : 'LIMIT @limit OFFSET @offset'}`).all(params) as FinanceOperation[]
  for (const row of rows) Object.assign(row, { currentRate: money.transactionRate(row), currentBase: money.base })
  if (f.export) return { rows }

  // Count equal amounts instead of summing REALs before decimal conversion.
  const group = (from: string, recent: boolean) => db.prepare(`
    SELECT j.providerAccountId,j.currency,${category} AS category, COUNT(*) AS n, j.amount
      ${recent ? `, COUNT(*) FILTER(WHERE j.date >= date(@today,'-31 days') AND j.date < date(@today,'+3 days')
        AND ${day} BETWEEN date(@today,'-29 days') AND @today) AS recent` : ''}
    ${from} GROUP BY j.providerAccountId,j.currency,${ledger ? 'j.direction' : 'j.type'},j.amount`).iterate(params) as Iterable<Bucket>
  const counts = { all: 0, direct: 0, topup: 0, charges: 0, credit: 0, debit: 0 }
  const totals = journalTotals()
  const currencies = new Set<string>()
  const recent = new MoneySum()
  let recentCount = 0
  let size = 0
  function include(bucket: Bucket) {
    const kind = bucket.category
    counts.all += bucket.n
    // Older ledger rows can have no direction. They belong only to the unfiltered count.
    if (ledger && kind !== 'credit' && kind !== 'debit') return
    counts[kind] += bucket.n
    if (!f.kind || f.kind === kind) {
      totals.add(kind, bucket.amount, money.transactionCurrency(bucket), money.transactionRate(bucket), bucket.n)
    }
  }
  for (const bucket of group(`FROM ${table} j WHERE ${space}`, !ledger)) {
    size += bucket.n
    currencies.add(money.transactionCurrency(bucket))
    if (bucket.recent) {
      recentCount += bucket.recent
      recent.add(bucket.amount, money.transactionRate(bucket), bucket.recent)
    }
    if (conditions.length === 1) include(bucket)
  }
  if (conditions.length > 1) for (const bucket of group(source, false)) include(bucket)
  const { originals, ...amounts } = totals.result()
  return {
    rows, counts, size, ...amounts, recent: { count: recentCount, total: recent.rounded() }, matched: counts[f.kind ?? 'all'],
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
    const { result } = await readWithRates(url, (rates, onMissingRate) =>
      getSqlite().transaction(() => readJournal(ledger, parsed.data, rates, onMissingRate))())
    return result
  }
}

export function journalReferencesValid(row: { providerAccountId?: string | null, vpsId?: string | null }) {
  const db = getSqlite()
  const space = getCurrentSpaceId()
  return (!row.providerAccountId || !!db.prepare('SELECT 1 FROM provider_accounts WHERE spaceId=? AND id=?').get(space, row.providerAccountId))
    && (!row.vpsId || !!db.prepare('SELECT 1 FROM vps WHERE spaceId=? AND id=?').get(space, row.vpsId))
}
