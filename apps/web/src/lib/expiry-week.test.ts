import { expect, it } from 'vitest'
import { snapshotFixture } from '@/test/snapshot'
import type { DataSnapshot } from '@/types/entities'
import { expiryWeek } from './expiry-week'

const data: DataSnapshot = snapshotFixture()
const today = new Date(2026, 11, 28, 16)

it('показывает покрытие и нехватку независимо для разных аккаунтов', () => {
  const providerAccounts = data.providerAccounts.map(a => ({ ...a, balanceUpdatedAt: today.toISOString() }))
  const vps = [data.vps[0], data.vps[5]].map(v => ({ ...v, paidUntil: '2026-12-29' }))
  const week = expiryWeek({ ...data, vps, providerAccounts }, null, today)
  expect(week.total).toBe(1680)
  expect(week.accounts.get('a1')).toMatchObject({ state: 'covered', gap: 0 })
  expect(week.accounts.get('a2')).toMatchObject({ state: 'short', gap: 670 })
})

it('включает сегодня и седьмой день через границу года, сортирует и считает общий баланс один раз', () => {
  const vps = ['2027-01-04', '2026-12-28', '2027-01-05', '2026-12-27'].map((paidUntil, i) => ({
    ...data.vps[0], paidUntil, id: String(i), monthlyRate: 500,
  }))
  const providerAccounts = [{ ...data.providerAccounts[0], balanceApi: 750, balanceUpdatedAt: today.toISOString() }]
  const week = expiryWeek({ ...data, vps, providerAccounts }, null, today)
  expect(week.rows.map(row => row.days)).toEqual([0, 7])
  expect(week.total).toBe(1000)
  expect(week.accounts.size).toBe(1)
  expect(week.accounts.get(vps[0].providerAccountId)).toMatchObject({ state: 'short', gap: 250, required: 1000 })
})

it('не обещает покрытие при неизвестном балансе, разных валютах или недостающем тарифе', () => {
  const vps = [{ ...data.vps[0], paidUntil: '2026-12-29' }]
  const account = data.providerAccounts[0]
  for (const patch of [{ balanceApi: undefined }, { balanceCurrency: 'EUR' }, { balanceUpdatedAt: '2026-11-18' }]) {
    const providerAccounts = [{ ...account, balanceUpdatedAt: today.toISOString(), ...patch }]
    expect(expiryWeek({ ...data, vps, providerAccounts }, null, today).accounts.get(account.id)?.state).toBe('check')
  }
  expect(expiryWeek({ ...data, vps: [{ ...vps[0], monthlyRate: 0 }] }, null, today).total).toBeNull()
})

it('показывает исчерпание суточного баланса как прогноз, без разового платежа за месяц', () => {
  const vps = data.vps.filter(v => v.tariffType === 'daily')
  const providerAccounts = data.providerAccounts.map(a => ({ ...a, balanceUpdatedAt: today.toISOString(), balanceApi: 206 }))
  const week = expiryWeek({ ...data, vps, providerAccounts }, null, today)
  expect(week.accounts.get(vps[0].providerAccountId)).toMatchObject({ gap: null, state: 'check' })
  expect(week.rows.map(row => row.days)).toEqual([2, 2, 2])
})
