import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Storage } from 'happy-dom'
import { ProjectBudgets } from '@/components/domain/project-budgets'
import { snapshotFixture } from '@/test/snapshot'
import { buildProjectRows } from './project-analytics'
import { budgetKey, budgetRow, budgetSchema, readBudget, saveBudget, warningAmount } from './project-budgets'

const data = snapshotFixture()
const projects = buildProjectRows(data, { providers: data.providers, settings: data.settings, ratesData: null })
const key = budgetKey('main', 'RUB', 'p1')

beforeEach(() => { vi.stubGlobal('localStorage', new Storage()) })
afterEach(() => { vi.unstubAllGlobals() })

it('начинает без лимитов и учитывает только сохранённые бюджеты в своём пространстве и валюте', () => {
  for (const project of projects) {
    expect(readBudget(budgetKey('main', 'RUB', project.id))).toEqual({ budget: null })
  }
  saveBudget(key, { amount: 2000, threshold: 80 })
  saveBudget(budgetKey('main', 'RUB', 'p2'), { amount: 10000, threshold: 90 })
  saveBudget(budgetKey('main', 'RUB', 'p3'), { amount: 3000, threshold: 85 })
  const rows = projects.map(p => budgetRow(p, readBudget(budgetKey('main', 'RUB', p.id)).budget))
  expect(rows.map(p => [p.id, p.cost, p.remaining, p.usage, p.status])).toEqual([
    ['p1', 1240, 760, 62, 'В норме'],
    ['p2', 10390, -390, 103.9, 'Перерасход'],
    ['p3', 2700, 300, 90, 'Порог достигнут'],
    ['p4', 1890, null, null, 'Без бюджета'],
  ])
  expect(readBudget(budgetKey('other', 'RUB', 'p1')).budget).toBeNull()
  expect(readBudget(budgetKey('main', 'USD', 'p1')).budget).toBeNull()
})

it('сравнивает копейки без ошибок на границах и не считает неизвестный курс нулём', () => {
  const check = (monthlyBurn: number) => budgetRow({ ...projects[0], monthlyBurn }, { amount: 0.1, threshold: 70 })
  expect(check(0.07).status).toBe('Порог достигнут')
  expect(warningAmount({ amount: 100.01, threshold: 1 })).toBe(1.01)
  expect(check(0.1)).toMatchObject({ remaining: 0, usage: 100, status: 'Порог достигнут' })
  expect(check(0.11)).toMatchObject({ remaining: -0.01, status: 'Перерасход' })
  expect(check(NaN)).toMatchObject({ cost: null, remaining: null, usage: null, status: 'Нет курса' })
})

it('отклоняет повреждённые, отрицательные и дробные значения из хранилища', () => {
  for (const [amount, threshold] of [[-5, 80], [0, 90], [1e-10, 90], [0.001, 90], [5, 101], [5, 0], [5, 85.5], ['5', 50]]) {
    localStorage.setItem(key, JSON.stringify({ amount, threshold }))
    expect(readBudget(key)).toMatchObject({ invalid: true, budget: null })
  }
  localStorage.setItem(key, '{')
  expect(readBudget(key)).toMatchObject({ invalid: true, budget: null })
  expect(budgetSchema.safeParse({ amount: Infinity, threshold: 50 }).success).toBe(false)
  expect(() => saveBudget(key, { amount: 10, threshold: -1 })).toThrow()
  expect(localStorage.getItem(key)).toBe('{')
})

it('задаёт лимит и порог через диалог и очищает только выбранный бюджет', async () => {
  const otherKey = budgetKey('other', 'RUB', 'p1')
  saveBudget(otherKey, { amount: 500, threshold: 75 })
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
  await router.load()
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const open = (action: string) => flushSync(() =>
    node.querySelector<HTMLButtonElement>('[aria-label="' + action + ' бюджет · Сеть"]')!.click())
  const fill = (id: string, value: string) => {
    const input = document.getElementById(id)!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    flushSync(() => input.dispatchEvent(new Event('input', { bubbles: true })))
  }
  try {
    flushSync(() => root.render(<RouterContextProvider router={router}>
      <ProjectBudgets projects={projects} spaceId="main" currency="RUB" />
    </RouterContextProvider>))
    expect(node.querySelectorAll('tbody tr')).toHaveLength(4)
    open('Задать')
    fill('budget-amount', '1300,50')
    fill('budget-threshold', '95')
    flushSync(() => document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click())
    expect(readBudget(key)).toEqual({ budget: { amount: 1300.5, threshold: 95 } })
    expect(node.querySelector('tbody tr')?.textContent).toContain('Порог достигнут')
    open('Изменить')
    flushSync(() => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      .find(button => button.textContent === 'Очистить')!.click())
    expect(localStorage.getItem(key)).toBeNull()
    expect(readBudget(otherKey).budget).toEqual({ amount: 500, threshold: 75 })
    expect(node.querySelector('tbody tr')?.textContent).toContain('Без бюджета')
  } finally {
    root.unmount()
    node.remove()
  }
})
