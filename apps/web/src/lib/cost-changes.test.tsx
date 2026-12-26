import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { CostChanges } from '@/components/domain/cost-changes'
import { snapshotFixture } from '@/test/snapshot'
import type { DataSnapshot } from '@/types/entities'
import { transactionAmounts } from './chart-analytics'
import { costChanges } from './cost-changes'
import { financeReport } from './finance-reports'

async function fixture() {
  const data: DataSnapshot = snapshotFixture()
  data.payments = ['2025-10-01', '2025-11-07', '2025-12-13', '2026-01-03', '2026-02-05', '2026-03-15'].map((date, i) => {
    const server = data.vps[[0, 1, 2, 0, 1, 3][i]]
    return {
      date, id: 'item-' + i, providerAccountId: server.providerAccountId, vpsId: server.id,
      currency: 'RUB', amount: [100, 400, 100, 200, 300, 100][i], type: 'direct_vps_payment',
    }
  })
  data.balanceLedger = []
  return data
}

function report(data: DataSnapshot, period: '3m' | '6m' | 'all' = '3m') {
  return financeReport(data, transactionAmounts(data, null), data.vps, false, period, new Date(2026, 2, 15))
}

it('сохраняет встречное движение при нулевой разнице и различает VPS с одинаковыми IP', async () => {
  const data = await fixture()
  data.vps[3].ip = data.vps[2].ip
  const result = costChanges(report(data), 'vps', data.vps)!
  expect(result).toMatchObject({ increase: 200, decrease: -200, delta: 0, rounding: 0 })
  expect(result.rows).toHaveLength(4)
  expect(result.rows.find(row => row.key === data.vps[3].id)).toMatchObject({ difference: 100, presence: 'Только сейчас' })
  expect(result.rows.find(row => row.key === data.vps[2].id)).toMatchObject({ difference: -100, presence: 'Только ранее' })
})

it('сводит все разрезы с отчётом и не относит списание без VPS к конкретному проекту', async () => {
  const data = await fixture()
  const { date, currency, providerAccountId } = data.payments[3]
  data.balanceLedger = [{ date, currency, providerAccountId, amount: 25, type: 'manual', direction: 'debit', id: 'journal' }]
  data.payments.push({ date, currency, providerAccountId, amount: 500, type: 'topup', id: 'deposit' })
  const source = report(data)
  for (const by of ['provider', 'project', 'vps'] as const) {
    const { rows, increase, decrease, delta } = costChanges(source, by, data.vps)!
    expect(delta).toBe(25)
    expect(increase + decrease).toBe(delta)
    expect(rows.flatMap(r => r.current)).toHaveLength(4)
    expect(rows.flatMap(r => r.previous)).toHaveLength(3)
    if (by !== 'provider') expect(rows.find(r => r.name === 'Без привязки к VPS')?.after).toBe(25)
  }
})

it('не объявляет отсутствие истории или валютного курса снижением', async () => {
  const data = await fixture()
  expect(costChanges(report(data, 'all'), 'vps', data.vps)).toBeNull()
  const sparse = costChanges(report(data, '6m'), 'project', data.vps)!
  expect(sparse).toMatchObject({ incomplete: true, delta: null })
  expect(sparse.rows.every(r => r.difference === null)).toBe(true)
  data.payments[0].currency = 'GBP'
  const source = report(data)
  expect(costChanges(source, 'provider', data.vps)).toMatchObject({ missing: ['GBP'], delta: null })
  const html = renderToStaticMarkup(<CostChanges report={source} snapshot={data} rates={null}
    currency="RUB" projectOnly={false} onCompare={() => {}} />)
  expect(html).toContain('Нет курса для GBP')
  expect(html).not.toContain('NaN')
})

it('отдельно учитывает копейку от округления валютных сумм по группам', async () => {
  const data = await fixture()
  for (const provider of data.providers) provider.eurRate = 100.004
  for (const p of data.payments.slice(3, 5)) Object.assign(p, { amount: 1, currency: 'EUR' })
  const { increase, decrease, rounding, delta } = costChanges(report(data), 'vps', data.vps)!
  expect(rounding).toBe(0.01)
  expect(increase + decrease + rounding).toBeCloseTo(delta!, 2)
})

it('открывает список операций обеих выборок и конкретную запись журнала', async () => {
  const data = await fixture()
  data.balanceLedger = [{ date: '2026-03-01', amount: 10, id: 'debit-xyz', providerAccountId: data.vps[0].providerAccountId, type: 'manual', direction: 'debit' }]
  const node = document.createElement('div')
  const root = createRoot(node)
  try {
    flushSync(() => root.render(<CostChanges report={report(data)} snapshot={data} rates={null}
      currency="RUB" projectOnly={false} onCompare={() => {}} />))
    node.querySelector<HTMLElement>('[data-slot=scroll-area-viewport]')!.getAnimations = () => []
    node.querySelector<HTMLButtonElement>('button[aria-label$="Северный узел"]')!.click()
    await vi.waitFor(() => expect(document.querySelectorAll('.cost-operation')).toHaveLength(3))
    document.querySelector<HTMLButtonElement>('.cost-operation')!.click()
    await vi.waitFor(() => expect(document.body.textContent).toContain('debit-xyz'))
  } finally {
    root.unmount()
  }
})
