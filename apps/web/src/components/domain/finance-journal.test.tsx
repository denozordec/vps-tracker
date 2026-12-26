import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

import { snapshotFixture } from '@/test/snapshot'
import { transactionAmounts } from '@/lib/chart-analytics'
import { formatCurrency } from '@/lib/format'
import type { BalanceLedgerRow, DataSnapshot, Payment } from '@/types/entities'
import { journalColumns, journalDate } from './finance-journal'
import { TransactionSheet } from './transaction-sheet'

it('отличает пополнение от оплаты VPS и привязывает адрес к нужной строке', async () => {
  const snapshot: DataSnapshot = snapshotFixture()
  const payment = snapshot.payments.find(p => p.vpsId)!
  const ip = snapshot.vps.find(v => v.id === payment.vpsId)!.ip
  const inspect = vi.fn()
  const cols = journalColumns<Payment>(transactionAmounts(snapshot, null), () => null, new Map([[payment.vpsId!, ip]]), inspect)
  const operation = cols.find(c => c.key === 'type')!
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    flushSync(() => root.render(operation.cell(payment, 0)))
    const button = container.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!
    expect(button.textContent).toContain('Оплата VPS')
    expect(button.textContent).toContain(ip)
    button.click()
    expect(inspect).toHaveBeenCalledWith(payment)
  } finally {
    root.unmount()
  }
  const topup = { ...payment, type: 'topup' as const, vpsId: null }
  expect(renderToStaticMarkup(<>{operation.cell(topup, 0)}</>)).toContain('Пополнение баланса')
  expect(journalDate('2026-12-14')).toContain('14 дек')
})

it('сохраняет знак и исходную валюту строки при сортировке в базовой валюте', async () => {
  const snapshot: DataSnapshot = snapshotFixture()
  const money = transactionAmounts(snapshot, { base: 'RUB', rates: { USD: 1 / 91 } })
  const cols = journalColumns<BalanceLedgerRow>(money, () => null, undefined, vi.fn())
  const sum = cols.find(c => c.key === 'amount')!
  for (const direction of ['credit', 'debit'] as const) {
    const row = { ...snapshot.balanceLedger[0], direction, currency: 'USD', amount: 25.5 }
    const html = renderToStaticMarkup(<>{sum.cell(row, 0)}</>)
    expect(html).toContain((direction === 'credit' ? '+' : '−') + formatCurrency(25.5, 'USD'))
    expect(sum.sortValue?.(row)).toBeCloseTo(money.transactionValue(row))
  }
})

it('показывает сумму списания, ID и доступность пересчёта в деталях операции', async () => {
  const snapshot: DataSnapshot = snapshotFixture()
  const row = { ...snapshot.balanceLedger[0], direction: 'debit' as const, currency: 'USD', amount: 25.5 }
  const root = createRoot(document.createElement('div'))
  const props = { row, snapshot, onClose: vi.fn() }
  try {
    flushSync(() => root.render(<TransactionSheet {...props} rates={null} />))
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Нет курса'))
    const sheet = document.querySelector('[role="dialog"]')!
    expect(sheet.textContent).toContain('−' + formatCurrency(row.amount, row.currency))
    expect(sheet.textContent).toContain(row.id)
    sheet.querySelector<HTMLButtonElement>('[aria-label="Скопировать ID операции"]')!.click()
    expect(await navigator.clipboard.readText()).toBe(row.id)
    flushSync(() => root.render(<TransactionSheet {...props} rates={{ base: 'RUB', rates: { USD: 1 / 91 } }} />))
    expect(sheet.textContent).toContain('−' + formatCurrency(row.amount * 91, 'RUB'))
    expect(sheet.textContent).not.toContain('Нет курса')
    flushSync(() => root.render(<TransactionSheet {...props} row={{ ...row, currentRate: 0.9, currentBase: 'EUR' }} rates={null} />))
    expect(sheet.textContent).toContain('−' + formatCurrency(22.95, 'EUR'))
    flushSync(() => root.render(<TransactionSheet {...props} row={{ ...row, currentRate: null, currentBase: 'EUR' }}
      rates={{ base: 'USD', rates: { EUR: 0.9 } }} />))
    expect(sheet.textContent).toContain('Нет курса')
    sheet.querySelector<HTMLButtonElement>('[data-slot="sheet-close"]')!.click()
    await vi.waitFor(() => expect(props.onClose).toHaveBeenCalledOnce())
  } finally {
    root.unmount()
  }
})
