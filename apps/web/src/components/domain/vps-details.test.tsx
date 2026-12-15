import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { snapshotFixture } from '@/test/snapshot'
import { formatCurrency } from '@/lib/format'
import { vpsDetails } from '@/lib/vps-details'
import type { DataSnapshot } from '@/types/entities'
import { Finance } from './vps-details'

const data: DataSnapshot = snapshotFixture()
const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
await router.load()

function renderFinance(id: string, snapshot = data) {
  const detail = vpsDetails(snapshot.vps.find(v => v.id === id)!, snapshot)
  return renderToStaticMarkup(
    <RouterContextProvider router={router}>
      <Finance detail={detail} snapshot={snapshot} rates={null} />
    </RouterContextProvider>,
  )
}

it('показывает расходы VPS и сверку общего баланса в разных журналах', () => {
  const html = renderFinance('v5')
  expect(html).toContain('/payments?vps=v5')
  expect(html).toContain('/balance?account=a4')
  expect(html).toContain(formatCurrency(19140, 'RUB'))
  expect(html).toContain('Расхождение')
  expect(html).toContain(formatCurrency(-800, 'RUB'))
})

it('показывает в таблице платежи выбранного VPS и открывает операцию по нажатию', () => {
  const detail = vpsDetails(data.vps.find(v => v.id === 'v5')!, data)
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    flushSync(() => root.render(
      <RouterContextProvider router={router}>
        <Finance detail={detail} snapshot={data} rates={null} />
      </RouterContextProvider>,
    ))
    const journal = container.querySelector('section[aria-label="Платежи за VPS"]')!
    expect(journal.textContent).toContain('За 30 дней')
    expect(journal.querySelector('input[placeholder*="сумма"]')).toBeTruthy()
    const table = journal.querySelector('table')!
    const operations = table.querySelectorAll<HTMLButtonElement>('tbody button[aria-haspopup="dialog"]')
    expect(operations).toHaveLength(detail.payments.length)
    expect(table.textContent).toContain('Заметка')
    expect(table.textContent).toContain('Сумма')
    expect(table.textContent).not.toContain('Пополнение баланса')
    flushSync(() => table.querySelector<HTMLElement>('tbody [role="checkbox"]')!.click())
    expect(table.querySelectorAll('tbody [role="checkbox"][aria-checked="true"]')).toHaveLength(1)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    flushSync(() => table.querySelectorAll<HTMLButtonElement>('tbody button[aria-haspopup="dialog"]')[1]!.click())
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(detail.payments[1]!.id)
  } finally {
    root.unmount()
  }
})

it('отмечает расчёт по суточному тарифу как оценку при отсутствии отдельных платежей', () => {
  const html = renderFinance('v3')
  expect(html).toContain('Оценка на 30 дней')
  expect(html).toContain(formatCurrency(36 * 30, 'RUB'))
  expect(html).toContain('нет отдельных платежей')
  expect(html).not.toContain('Списано за всё время')
  expect(html).toContain('/balance?account=a3')
})

it('сохраняет журнал платежей при отсутствии аккаунта', () => {
  const html = renderFinance('v5', { ...data, providerAccounts: [] })
  expect(html).toContain('/payments?vps=v5')
  expect(html).not.toContain('/balance?account=')
  expect(html).toContain('Аккаунт хостера недоступен')
})
