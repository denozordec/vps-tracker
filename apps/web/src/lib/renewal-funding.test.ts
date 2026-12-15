import { expect, it } from 'vitest'
import { snapshotFixture } from '@/test/snapshot'
import type { DataSnapshot } from '@/types/entities'
import { buildRenewalSchedule } from './finance-renewals'
import { fundingForSchedule, topUpTotals } from './renewal-funding'
import { localDateKey } from './format'

const demo: DataSnapshot = snapshotFixture()
const today = new Date(2026, 11, 15, 15)
const balanceUpdatedAt = today.toISOString()
const account = { ...demo.providerAccounts[0], balanceApi: 800, balanceUpdatedAt }
const data = { ...demo, providerAccounts: [account],
  vps: [30, 7, 7, -1, 50].map((days, i) => ({
    ...demo.vps[0], id: String(i), monthlyRate: 350, paidUntil: localDateKey(new Date(2026, 11, 15 + days)),
  })),
}
const plan = (horizon: number, snapshot: DataSnapshot = data) =>
  fundingForSchedule(snapshot, buildRenewalSchedule(snapshot, null, today, horizon))

it('показывает первое непокрытое продление с учётом просрочки и всех VPS в этот день', () => {
  const firstShortfall = new Date(2026, 11, 22)
  expect(plan(7).get(account.id)).toMatchObject({
    state: 'short', count: 3, required: 1050, gap: 250, firstShortfall, firstGap: 250,
  })
  expect(plan(30).get(account.id)).toMatchObject({
    count: 4, required: 1400, gap: 600, firstShortfall, firstGap: 250,
  })
  expect(plan(90).get(account.id)).toMatchObject({ count: 5, gap: 950 })
})

it('не переносит остаток между аккаунтами одного хостера и разделяет суммы по валютам', () => {
  const providerAccounts = [100, 1200, 0, 50, 0].map((balanceApi, i) => ({
    ...account, id: 'a' + i, currency: i === 2 ? 'USD' : 'RUB', balanceCurrency: i === 2 ? 'USD' : 'RUB',
    balanceApi, balanceUpdatedAt: i === 4 ? '2026-10-10' : balanceUpdatedAt,
  }))
  const vps = providerAccounts.map(({ id, currency }) => ({ ...data.vps[0], id, providerAccountId: id, currency }))
  const accounts = plan(30, { ...data, vps, providerAccounts })
  expect(topUpTotals(accounts)).toEqual(new Map([['RUB', 550], ['USD', 350]]))
  expect(accounts.get('a1')).toMatchObject({ state: 'covered', gap: 0 })
  expect(accounts.get('a4')).toMatchObject({ state: 'check', gap: null })
})

it('при неполной ставке не оставляет ложную дату нехватки или сумму к пополнению', () => {
  const accounts = plan(30, { ...data, vps: [...data.vps, { ...data.vps[0], id: 'unknown', monthlyRate: 0 }] })
  expect(accounts.get(account.id)).toMatchObject({ state: 'check', firstShortfall: null, gap: null })
  expect(topUpTotals(accounts).size).toBe(0)
})

it('учитывает валюту баланса API при несовпадении с валютой тарифа', () => {
  const accounts = plan(30, { ...data, providerAccounts: [{ ...account, balance_currency: 'USD' }] })
  expect(accounts.get(account.id)).toMatchObject({ currency: 'USD', state: 'check', gap: null })
  expect(topUpTotals(accounts).size).toBe(0)
})
