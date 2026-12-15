import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { RenewalCalendar } from '@/components/domain/renewal-calendar'
import { RenewalFunding } from '@/components/domain/renewal-funding'
import { snapshotFixture } from '@/test/snapshot'
import type { DataSnapshot } from '@/types/entities'
import { buildRenewalSchedule, renewalCsvRows } from './finance-renewals'
import { formatCurrency } from './format'
import { fundingForSchedule } from './renewal-funding'

const today = new Date(2026, 11, 1, 21)
const data: DataSnapshot = snapshotFixture()

it('показывает минимум к первому сроку отдельно от общей нехватки и сохраняет итог при выборе аккаунта', () => {
  const providerAccounts = data.providerAccounts.slice(0, 2).map(a => ({
    ...a, balanceApi: 200, balanceUpdatedAt: today.toISOString(), balanceCurrency: 'RUB',
  }))
  const vps = [0, 1, 0].map((index, i) => ({
    ...data.vps[0], id: String(i), providerAccountId: providerAccounts[index].id,
    providerId: providerAccounts[index].providerId, paidUntil: '2026-12-0' + (i + 2), monthlyRate: 300,
  }))
  const snapshot = { ...data, providerAccounts, vps }
  const accounts = fundingForSchedule(snapshot, buildRenewalSchedule(snapshot, null, today, 30))
  const html = renderToStaticMarkup(<RenewalFunding accounts={accounts} horizon="30"
    selected={providerAccounts[0].id} onSelect={() => {}} />).replace(/\s/g, ' ')
  expect(html).toContain('минимум 100 ₽')
  expect(html).toContain('400 ₽')
  expect(html).toContain('500 ₽')
  expect(html).toContain('aria-pressed="true"')
})

it('отмечает активный сервер без срока и исключает его из прогноза', () => {
  const server = { ...data.vps[0], paidUntil: undefined, id: 'without-date' }
  const snapshot = { ...data, vps: [server], payments: [] }
  expect(buildRenewalSchedule(snapshot, null, today, 30)).toMatchObject({ count: 0, undated: [server] })
  expect(buildRenewalSchedule(snapshot, null, today, 30, { accountId: 'other' }).undated).toEqual([])
  expect(buildRenewalSchedule(snapshot, null, today, 30, { search: 'other' }).undated).toEqual([])
})

it('считает вкладки до выбора срочности и синхронизирует поиск с таблицей, календарём и CSV', () => {
  const server = data.vps[0]
  const account = data.providerAccounts.find(a => a.id === server.providerAccountId)!
  const vps = ['2026-11-29', '2026-12-01', '2026-12-18', '2026-12-04'].map((paidUntil, i) => ({
    ...server, paidUntil, id: String(i), dns: i === 3 ? 'other' : 'proxy-' + i, monthlyRate: 250,
  }))
  const search = '  PROXY  ' + account.name + ' ' + server.ip
  const plan = buildRenewalSchedule({ ...data, vps }, null, today, 30, { search, tone: 'soon' })
  expect(plan.tabCounts).toEqual({ all: 3, overdue: 1, soon: 1, later: 1 })
  expect(plan.rows.map(row => row.vps.id)).toEqual(['1'])
  expect(plan.calendar.map(group => group.days)).toEqual([0])
  expect(renewalCsvRows(plan, 'RUB')).toMatchObject([{ 'ID VPS': '1', 'Прогноз за месяц в RUB': plan.total }])
})

it('сохраняет срок общего баланса при фильтрации и учитывает только выбранные VPS', () => {
  const vps = data.vps.filter(v => v.tariffType === 'daily')
  const providerAccounts = data.providerAccounts.map(a => ({ ...a, balanceUpdatedAt: '2026-12-01', balanceApi: 1030 }))
  const snapshot = { ...data, vps, providerAccounts }
  const filters = { accountId: vps[0].providerAccountId, providerId: vps[0].providerId, projectId: vps[0].projectId }
  const plan = buildRenewalSchedule(snapshot, null, today, 90, filters)
  expect(plan.groups[0].days).toBe(10)
  expect(plan).toMatchObject({ count: 1, total: 1080 })
  expect(renewalCsvRows(plan, 'RUB')).toMatchObject([{
    'Срок': '2026-12-11', 'Ставка': 36, 'Прогноз за месяц в RUB': 1080, 'Проект': 'Платформа',
  }])
  for (const change of [{ providerId: 'other' }, { accountId: 'other' }, { tone: 'soon' }]) {
    expect(buildRenewalSchedule(snapshot, null, today, 90, { ...filters, ...change }).count).toBe(0)
  }
})

it('выбор даты ограничивает список, прогноз и CSV, сохраняя остальные даты календаря', () => {
  const vps = ['2026-11-30', '2026-12-08', '2026-12-08', '2026-12-09'].map((paidUntil, i) => ({
    ...data.vps[0], paidUntil, id: String(i), monthlyRate: 500,
  }))
  const date = new Date(2026, 11, 8)
  const plan = buildRenewalSchedule({ ...data, vps }, null, today, 30, { date })
  expect(plan).toMatchObject({ count: 2, total: 1000, soon: 2, overdue: 0 })
  expect(plan.tabCounts).toEqual({ all: 2, overdue: 0, soon: 2, later: 0 })
  expect(renewalCsvRows(plan, 'RUB').map(row => row['ID VPS'])).toEqual(['1', '2'])
  const html = renderToStaticMarkup(<RenewalCalendar schedule={plan} selected={date} onSelect={() => {}} />)
  expect(plan.amounts).toEqual({ overdue: 0, soon: 1000, later: 0 })
  expect(html).toContain(`8 декабря 2026 г., 2 VPS, До 7 дней, прогноз на месяц ${formatCurrency(1000, 'RUB')}`)
  expect(html).toContain(`9 декабря 2026 г., 1 VPS, Позже, прогноз на месяц ${formatCurrency(500, 'RUB')}`)
  expect(html.match(/data-slot="tooltip-trigger"/g)).toHaveLength(3)
  expect(html).toContain('aria-selected="true"')
  expect(buildRenewalSchedule({ ...data, vps }, null, today, 30, { tone: 'overdue' })).toMatchObject({
    count: 1, total: 500, overdue: 1, soon: 0,
  })
})

it('без курса сохраняет исходную ставку в CSV и не показывает неполный итог', () => {
  const server = { ...data.vps[0], paidUntil: '2026-12-01', monthlyRate: 100 }
  const snapshot = { ...data, vps: [server, { ...server, id: 'usd', currency: 'USD', monthlyRate: 10 }] }
  const plan = buildRenewalSchedule(snapshot, null, today, 30)
  expect(plan.missingRates).toBe(1)
  expect(plan.total).toBeNaN()
  expect(plan.amounts.soon).toBeNaN()
  expect(renderToStaticMarkup(<RenewalCalendar schedule={plan} />)).toContain('прогноз на месяц Нет курса')
  expect(renewalCsvRows(plan, 'RUB')[1]).toMatchObject({
    'Ставка': 10, 'Валюта тарифа': 'USD', 'Прогноз за месяц в RUB': '',
  })
  expect(buildRenewalSchedule(snapshot, { base: 'USD', rates: { RUB: 90 } }, today, 30).total).toBe(1000)
})
