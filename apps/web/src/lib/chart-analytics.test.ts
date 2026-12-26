import { describe, expect, it } from 'vitest'

import {
  aggregateDashboardExpensesByMonthYear,
  aggregatePaymentsByMonthYear,
  isExpensePayment,
  transactionAmounts,
} from './chart-analytics'
import { aggregateBurnByProject, filterPaymentsByPeriod, filterVpsByProjectKeys } from './project-analytics'
import { convertWithProviderRate, convertCurrency, normalizeRatesPayload } from './format'
import type { Payment, Settings, Vps } from '@/types/entities'

const settings: Settings[] = [{ id: 's1', baseCurrency: 'RUB' }]
const asOf = new Date(2026, 2, 1)

const activeVps: Vps = {
  id: 'v1',
  ip: '1.2.3.4',
  providerId: 'pr1',
  providerAccountId: 'a1',
  vcpu: 1,
  ramGb: 1,
  diskGb: 10,
  status: 'active',
  tariffType: 'monthly',
  currency: 'RUB',
  dailyRate: null,
  monthlyRate: 1500,
  createdAt: '2026-01-01',
}

describe('chart-analytics', () => {
  it('keeps cents on actual payments, including the first day of a month', () => {
    const p: Payment = { id: 'p', type: 'monthly_debit', amount: 0.15, currency: 'RUB', date: '2026-03-01', providerAccountId: 'a' }
    const result = aggregateDashboardExpensesByMonthYear([p], [], [activeVps], [], 2026, settings, null, undefined, asOf)
    expect(result.mode).toBe('actual')
    expect(result.rows[2]?.amount).toBe(0.15)
    const missing = aggregateDashboardExpensesByMonthYear([{ ...p, currency: 'EUR' }], [], [activeVps], [], 2026, settings, null, undefined, asOf)
    expect(missing.mode).toBe('actual')
    expect(missing.rows[2]?.amount).toBeNaN()
  })

  it('uses the exchange base, valid parity and the actual provider rate when available', () => {
    const rates = normalizeRatesPayload({ base: 'usd', rates: { eur: 1, rub: 85 } })
    expect(convertCurrency(2, 'RUB', 'EUR', rates)).toBeCloseTo(2 / 85)
    expect(convertWithProviderRate(2, 'EUR', null, { baseCurrency: 'USD' }, rates))
      .toEqual({ value: 2, source: 'global', currency: 'USD' })
    expect(convertWithProviderRate(2, 'EUR', { baseCurrency: 'RUB', eurRate: '94,5' }, settings, rates).value).toBe(189)
    expect(convertWithProviderRate(2, 'EUR', { eurRate: '94,5' }, settings, rates))
      .toEqual({ value: 170, source: 'global', currency: 'RUB' })
    expect(convertWithProviderRate(2, 'GBP', null, settings, rates))
      .toEqual({ value: 2, source: 'no-rates', currency: 'GBP' })
  })

  it('counts calendar months through today without rolling past February', () => {
    const payments: Payment[] = ['2025-12-31', '2026-01-01', '2026-03-31', '2026-04-01'].map((date) => ({
      id: date, type: 'monthly_debit', currency: 'RUB', amount: 1, date, providerAccountId: 'a',
    }))
    expect(filterPaymentsByPeriod(payments, '3m', new Date(2026, 2, 31))).toEqual(payments.slice(1, 3))
  })

  it('assigns the VPS once by project id even if the old name points elsewhere', () => {
    const projects = [{ id: 'p', name: 'Old' }, { id: 'q', name: 'New' }]
    const vps = [{ ...activeVps, monthlyRate: 1.25, projectId: 'q', project: 'Old' }]
    expect(filterVpsByProjectKeys(vps, ['p'], projects)).toHaveLength(0)
    expect(aggregateBurnByProject(vps, projects, { settings, providers: [], ratesData: null }))
      .toMatchObject([{ key: 'q', expense: 1.25 }])
  })

  it('applies the account provider rate to both payments and debits', () => {
    const providers = [{ id: 'p', name: 'host', apiType: 'billmanager' as const, baseCurrency: 'RUB', eurRate: '95' }]
    const providerAccounts = [{ id: 'a', name: 'account', providerId: 'p', balanceCurrency: 'EUR' }]
    const { transactionValue } = transactionAmounts({ settings, providers, providerAccounts }, null)
    const row = { id: '1', date: '2026-03-01', providerAccountId: 'a', currency: 'EUR', amount: 0.1 }
    expect(transactionValue({ ...row, type: 'topup', currency: '' })).toBe(9.5)
    const result = aggregateDashboardExpensesByMonthYear(
      [{ ...row, type: 'direct_vps_payment' }], [{ ...row, id: '2', type: 'manual', direction: 'debit' }],
      [], providers, 2026, settings, null, transactionValue, asOf,
    )
    expect(result.rows[2]?.amount).toBe(19)
  })

  it('treats topups as income, not expense', () => {
    expect(isExpensePayment('provider_balance_topup')).toBe(false)
    expect(isExpensePayment('direct_vps_payment')).toBe(true)
  })

  it('aggregates topups only in payments chart', () => {
    const payments: Payment[] = [
      {
        id: 'p1',
        type: 'provider_balance_topup',
        date: '2026-03-15',
        amount: 1000,
        currency: 'RUB',
        providerAccountId: 'a1',
        vpsId: null,
        note: '',
      },
    ]

    const { transactionValue } = transactionAmounts({ settings, providers: [], providerAccounts: [] }, null)
    const all = aggregatePaymentsByMonthYear(payments, 2026, transactionValue, 'all')
    const expenseOnly = aggregatePaymentsByMonthYear(payments, 2026, transactionValue, 'expense')

    expect(all[2]?.amount).toBe(1000)
    expect(expenseOnly[2]?.amount).toBe(0)
  })

  it('falls back to VPS burn estimate for current month only when no expense records', () => {
    const payments: Payment[] = [
      {
        id: 'p1',
        type: 'provider_balance_topup',
        date: '2026-03-15',
        amount: 1000,
        currency: 'RUB',
        providerAccountId: 'a1',
        vpsId: null,
        note: '',
      },
    ]

    const { rows, mode } = aggregateDashboardExpensesByMonthYear(
      payments,
      [],
      [activeVps],
      [],
      new Date().getFullYear(),
      settings,
      null,
    )

    expect(mode).toBe('estimate')
    const currentMonth = new Date().getMonth()
    expect(rows[currentMonth]?.amount).toBe(1500)
    for (let i = 0; i < 12; i++) {
      if (i === currentMonth) continue
      expect(rows[i]?.amount).toBe(0)
    }
  })

  it('uses actual expense payments when present', () => {
    const payments: Payment[] = [
      {
        id: 'p1',
        type: 'direct_vps_payment',
        date: '2026-02-10',
        amount: 2000,
        currency: 'RUB',
        providerAccountId: 'a1',
        vpsId: 'v1',
        note: '',
      },
    ]

    const { rows, mode } = aggregateDashboardExpensesByMonthYear(
      payments,
      [],
      [activeVps],
      [],
      2026,
      settings,
      null,
      undefined,
      asOf,
    )

    expect(mode).toBe('actual')
    expect(rows[1]?.amount).toBe(2000)
    expect(rows[2]?.amount).toBe(0)
  })
})
