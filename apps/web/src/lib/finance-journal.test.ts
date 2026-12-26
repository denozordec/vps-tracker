import { describe, expect, it } from 'vitest'
import { snapshotFixture } from '@/test/snapshot'
import { transactionAmounts } from './chart-analytics'
import { financeCsv } from './finance-csv'
import { journalSelection, journalExport, journalContext } from './finance-journal'
import type { DataSnapshot, Payment } from '@/types/entities'

const data: DataSnapshot = snapshotFixture()
const money = transactionAmounts(data, null)
const server = data.vps[0]
const entry = { ...data.payments.find(p => p.vpsId === server.id)!, date: '2026-03-01', amount: 25, externalId: 'ref-15' }
const deposit: Payment = { ...entry, id: 'legacy', externalId: '', type: 'topup', amount: 50, vpsId: null }
const payments = [entry, deposit, { ...entry, id: 'other', date: '2026-03-02' }]

describe('Финансовые журналы', () => {
  it('подставляет счёт выбранного сервера и не выбирает произвольный счёт хостера', () => {
    const target = data.vps.find(v => v.providerAccountId === 'a4')!
    expect(journalContext(data, { vps: target.id })).toMatchObject({ providerAccountId: 'a4', vpsId: target.id })
    expect(journalContext(data, { account: 'a2' }).providerAccountId).toBe('a2')
    expect(journalContext(data, { provider: 'h2' }).providerAccountId).toBe('')
    expect(journalContext(data, { account: 'a2', vps: target.id }).vpsId).toBe('')
  })
  it('учитывает оба края периода, разделяет пополнения и услуги, пересчитывает вкладки до фильтра по типу', () => {
    const range = { from: entry.date, to: entry.date }
    const result = journalSelection(payments, data, money, range, '')
    expect(result.rows).toEqual([entry, deposit])
    expect(result.sums).toMatchObject({ direct: 25, topup: 50 })
    const filtered = journalSelection(payments, data, money, { ...range, kind: 'topup' }, '')
    expect(filtered.rows).toEqual([deposit])
    expect(filtered.counts).toMatchObject({ all: 2, direct: 1, topup: 1 })
    expect(filtered.total).toBe(50)
    expect(journalSelection(payments, data, money, { from: '2026-03-03', to: entry.date }, '').rows).toEqual([])
  })
  it('пересекает поиск по внешнему ID, IP и аккаунту с расшифровкой до VPS', () => {
    const filters = { account: server.providerAccountId, vps: server.id, provider: server.providerId }
    const result = journalSelection(payments, data, money, filters, ' REF-15 ' + server.ip)
    expect(result.rows).toHaveLength(2)
    expect(journalSelection(payments, data, money, { ...filters, account: 'absent' }, '').rows).toHaveLength(0)
    expect(journalSelection(payments, data, money, { currency: 'EUR' }, '').rows).toHaveLength(0)
  })
  it('показывает сальдо отфильтрованных движений с правильным знаком', () => {
    const credit = { ...data.balanceLedger[0], direction: 'credit' as const, amount: 10 }
    const debit = { ...credit, id: 'd', direction: 'debit' as const, amount: 12 }
    const result = journalSelection([credit, debit], data, money, {}, '')
    expect(result.total).toBe(-2)
    expect(journalExport(result.rows, data, money)[1]['Сумма']).toBe(-12)
  })
  it('не подменяет недостающий курс нулём или исходной валютой', () => {
    const result = journalSelection([entry, { ...deposit, currency: 'EUR' }], data, money, {}, '')
    expect(result.total).toBeNaN()
    expect(result.missing).toBe(1)
    expect(result.sums.direct).toBe(25)
    expect(journalExport(result.rows, data, money)[1]).toMatchObject({ 'Сумма в RUB': '' })
  })
  it('выгружает календарный день браузера и исходную метку в обоих журналах', () => {
    const date = new Date(2026, 11, 26, 0, 30).toISOString()
    const rows = journalExport([{ ...entry, date }, { ...data.balanceLedger[0], date }], data, money)
    for (const row of rows) expect(row).toMatchObject({ Дата: '2026-12-26', 'Исходная дата': date })
    expect(journalExport([entry], data, money)[0].Дата).toBe('2026-03-01')
  })
  it.each([100, 107, 109])('суммирует %i дробных курсов до округления и сохраняет курс ответа для CSV', n => {
    const providers = data.providers.map(p => ({ ...p, usdRate: '90.005' }))
    const context = transactionAmounts({ ...data, providers }, null)
    const rows = Array.from({ length: n }, (_, i) => ({
      ...entry, id: String(i), amount: 1, currency: 'USD', currentRate: 90.005, currentBase: 'RUB',
    }))
    const expected = Number((BigInt(n) * 90005n + 5n) / 10n) / 100
    expect(journalSelection(rows, data, context, {}, '').total).toBe(expected)
    const csvRows = journalExport(rows, { ...data, settings: [{ id: 's', baseCurrency: 'EUR' }] }, money)
    const millis = csvRows.reduce((sum, row) => sum + BigInt(row.Сумма) * BigInt(String(row.Курс).replace('.', '')), 0n)
    expect(Number((millis + 5n) / 10n) / 100).toBe(expected)
    expect(csvRows[0]).toMatchObject({ Курс: 90.005, 'Сумма в RUB': 90.01 })
    expect(financeCsv(csvRows)).toContain(';90,005;')
    expect(journalExport([{ ...entry, currentRate: null }], data, context)[0]).toMatchObject({ Курс: 'Нет курса', 'Сумма в RUB': '' })
  })
  it('сохраняет валюту истории и привязку VPS в журнале после обновления валюты остатка', () => {
    const account = data.providerAccounts.find(a => a.id === server.providerAccountId)!
    const changed = { ...data, providerAccounts: [{ ...account, currency: 'RUB', balanceCurrency: 'USD' }] }
    const amounts = transactionAmounts(changed, null)
    const row = { ...entry, type: 'manual', direction: 'debit' as const, currency: '' }
    const result = journalSelection([row], changed, amounts, { currency: 'RUB', vps: server.id }, '')
    expect(result.total).toBe(-25)
    expect(journalExport(result.rows, changed, amounts)).toMatchObject([
      { Валюта: 'RUB', Сумма: -25, 'Внешний ID': '', IP: server.ip, Проект: server.project },
    ])
  })
  it('защищает выгрузку от формул и сохраняет отрицательные числа и кавычки', () => {
    const csv = financeCsv([{ ID: '01', Сумма: -10, Поле: ' =1+1', Текст: 'про "ввод";\nплатежа' }])
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain("' =1+1")
    expect(csv).not.toContain("'-10")
    expect(csv).toContain('"про ""ввод"";\nплатежа"')
  })
})
