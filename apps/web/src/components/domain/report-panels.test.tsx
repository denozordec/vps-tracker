import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'

import { snapshotFixture } from '@/test/snapshot'
import type { DataSnapshot } from '@/types/entities'
import { formatCurrency } from '@/lib/format'
import { transactionAmounts } from '@/lib/chart-analytics'
import { MonthlyTrendChart, PaymentsPieChart, ProjectExpenseChart } from './charts'

it('показывает выбранный период и объединяет синонимы пополнений без повторного учёта платежей', () => {
  const snapshot: DataSnapshot = snapshotFixture()
  const payments = (['direct_vps_payment', 'provider_balance_topup', 'topup'] as const).map((type, i) => ({
    ...snapshot.payments[0], type, amount: [60, 25, 15][i],
  }))
  const props = { payments, settings: snapshot.settings, period: '3m' as const, transactionValue: transactionAmounts(snapshot, null).transactionValue }
  const trend = renderToStaticMarkup(<MonthlyTrendChart {...props} />)
  expect(trend).toContain('3 месяца')
  expect(trend).not.toContain('12 месяцев')
  const pie = renderToStaticMarkup(<PaymentsPieChart {...props} />)
  for (const amount of [100, 60, 40]) expect(pie).toContain(formatCurrency(amount, 'RUB'))
  expect(pie.match(/Пополнение баланса<\/span>/g)).toHaveLength(1)
  expect(renderToStaticMarkup(<PaymentsPieChart {...props} payments={[]} />)).toContain('Нет данных о платежах')
  expect(renderToStaticMarkup(<MonthlyTrendChart {...props} transactionValue={() => NaN} />)).toContain('Нет курса')
})

it('считает доли только для работающих VPS и не показывает нечисловые проценты', () => {
  const snapshot: DataSnapshot = snapshotFixture()
  const props = { vps: snapshot.vps, settings: snapshot.settings, providers: snapshot.providers, projects: snapshot.serverProjects ?? [], ratesData: null }
  const rows = renderToStaticMarkup(<ProjectExpenseChart {...props} total={16220} />)
  expect(rows).toContain(formatCurrency(10390, 'RUB'))
  expect(rows).toContain('64,1')
  const noRates = renderToStaticMarkup(<ProjectExpenseChart {...props} total={NaN} />)
  expect(noRates).toContain('Нет курса')
  expect(noRates).not.toContain('NaN')
})
