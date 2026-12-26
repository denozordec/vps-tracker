import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

import { BalanceReconciliation } from '@/components/domain/balance-reconciliation'
import { snapshotFixture } from '@/test/snapshot'
import type { DataSnapshot, ProviderAccount } from '@/types/entities'
import { balanceReconciliation } from './balance-reconciliation'
import * as csv from './finance-csv'

it('сверяет всю историю демо-журнала и считает разницу как API минус журнал', () => {
  const snapshot: DataSnapshot = snapshotFixture()
  const rows = balanceReconciliation(snapshot)
  expect(rows).toHaveLength(snapshot.providerAccounts.length)
  expect(rows.filter(row => row.status !== 'ok')).toEqual([
    expect.objectContaining({ id: 'a4', api: 6490, ledger: 7290, difference: -800, status: 'mismatch' }),
  ])
})

function reconcile(account: Partial<ProviderAccount>, currencies: string[] = ['USD', '$']) {
  return balanceReconciliation({
    providers: [], settings: [],
    providerAccounts: [{ id: 'a', providerId: 'p', name: 'Тест', balance_currency: 'USD', ...account }],
    balanceLedger: currencies.map((currency, index) => ({
      id: String(index), providerAccountId: 'a', date: index ? '2026-01-01' : '2024-01-01',
      amount: index ? 100 : 480, type: 'manual', direction: index ? 'debit' : 'credit', currency,
    })),
  })[0]!
}

it('использует общий допуск и сохраняет исходную валюту и дату обновления API', () => {
  const balanceUpdatedAt = '2026-11-15T12:00:00Z'
  expect(reconcile({ balance_api: 400, balanceUpdatedAt })).toMatchObject({
    currency: 'USD', ledger: 380, difference: 20, status: 'ok', updatedAt: balanceUpdatedAt,
  })
  expect(reconcile({ balanceApi: 401 })).toMatchObject({ difference: 21, status: 'mismatch' })
})

it('отличает ноль от отсутствия данных и не сверяет неполную сумму в разных валютах', () => {
  expect(reconcile({ balanceApi: 0 })).toMatchObject({ difference: -380, status: 'mismatch' })
  expect(reconcile({})).toMatchObject({ api: null, difference: null, status: 'missing' })
  expect(reconcile({ balanceApi: 0 }, [])).toMatchObject({ ledger: null, status: 'missing' })
  expect(reconcile({ balanceApi: 480 }, ['USD', 'EUR'])).toMatchObject({
    ledger: null, difference: null, status: 'missing',
  })
})

it('выгружает только найденные расхождения и открывает журнал выбранного аккаунта', () => {
  const snapshot: DataSnapshot = snapshotFixture()
  const node = document.createElement('div')
  const root = createRoot(node)
  const download = vi.spyOn(csv, 'downloadFinanceCsv').mockImplementation(() => {})
  const onOpenLedger = vi.fn()
  try {
    flushSync(() => root.render(createElement(BalanceReconciliation, { snapshot, rates: null, onOpenLedger })))
    const tabs = Array.from(node.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
    flushSync(() => tabs.find(tab => tab.textContent?.includes('Расхождения'))!.click())
    expect(node.querySelectorAll('tbody tr')).toHaveLength(1)
    node.querySelector<HTMLButtonElement>('[aria-label="Скачать выборку в CSV"]')!.click()
    expect(download).toHaveBeenCalledWith('balance-reconciliation.csv', [
      expect.objectContaining({ Аккаунт: 'Линия · Запад', 'Разница (API − журнал)': -800 }),
    ])
    node.querySelector<HTMLButtonElement>('tbody button[title="Открыть журнал"]')!.click()
    expect(onOpenLedger).toHaveBeenCalledWith('a4')
    const search = node.querySelector('input')!
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'маяк')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(node.textContent).toContain('Ничего не найдено')
    expect(node.querySelector<HTMLButtonElement>('[aria-label="Скачать выборку в CSV"]')!.disabled).toBe(true)
    flushSync(() => tabs.find(tab => tab.textContent?.includes('Все'))!.click())
    expect(node.querySelectorAll('tbody tr')).toHaveLength(2)
  } finally {
    download.mockRestore()
    root.unmount()
  }
})
