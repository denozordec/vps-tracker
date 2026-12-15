import { z } from 'zod'
import { roundMoney } from '@cfdm/shared/utils/billing'
import type { ProjectRow } from './project-analytics'

export const budgetSchema = z.object({
  amount: z.number().finite().min(0.01).multipleOf(0.01).max(Number.MAX_SAFE_INTEGER / 100),
  threshold: z.number().int().min(1).max(100),
})

export type Budget = z.infer<typeof budgetSchema>

export function budgetKey(spaceId: string, currency: string, projectId: string) {
  return ['vps-budget', spaceId, currency, projectId].map(encodeURIComponent).join(':')
}

export function readBudget(key: string) {
  try {
    const raw = localStorage.getItem(key)
    return { budget: raw === null ? null : budgetSchema.nullable().parse(JSON.parse(raw)) }
  } catch {
    return { budget: null, invalid: true }
  }
}

export function saveBudget(key: string, value: Budget | null) {
  if (value === null) return localStorage.removeItem(key)
  localStorage.setItem(key, JSON.stringify(budgetSchema.parse(value)))
}

// Если порог попал между копейками, предупреждаем с первой суммы, достигшей его.
export function warningAmount({ amount, threshold }: Budget) {
  return Math.ceil(Math.round(amount * 100) * threshold / 100) / 100
}

export function budgetRow(project: ProjectRow, budget: Budget | null) {
  const cost = Number.isFinite(project.monthlyBurn) ? roundMoney(project.monthlyBurn) : null
  const remaining = budget && cost != null ? roundMoney(budget.amount - cost) : null
  const usage = budget && cost != null ? cost * 100 / budget.amount : null
  const status = !budget ? 'Без бюджета' : cost == null ? 'Нет курса'
    : cost > budget.amount ? 'Перерасход' : cost >= warningAmount(budget) ? 'Порог достигнут' : 'В норме'
  return { ...project, budget, cost, remaining, usage, status } as const
}
