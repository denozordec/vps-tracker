import { z } from 'zod'
import { calendarDate } from '../utils/paid-until.js'

export const operationDate = z.string().length(10).refine(value => !!calendarDate(value), 'Некорректная дата')
const boundary = z.union([operationDate, z.literal('').transform(() => null)]).nullish()
export const servicePeriodFields = { serviceFrom: boundary, serviceUntil: boundary }

type Period = { serviceFrom?: string | null, serviceUntil?: string | null }
export function validServicePeriod({ serviceFrom, serviceUntil }: Period) {
  return !serviceFrom && !serviceUntil || !!serviceFrom && !!serviceUntil && serviceFrom <= serviceUntil
}
export const periodError = {
  path: ['serviceUntil'], message: 'Укажите обе даты услуги. Конец периода не может быть раньше начала.',
}
