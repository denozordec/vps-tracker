import { expect, it } from 'vitest'
import { snapshotFixture } from '@/test/snapshot'
import type { DataSnapshot, Vps } from '@/types/entities'
import { calendarDaysBetween } from './paid-until'
import { vpsDetails } from './vps-details'

const data: DataSnapshot = snapshotFixture()
const server = (id: string) => data.vps.find(v => v.id === id)!

it('различает доступность сервера v5 и неудачную попытку синхронизации его аккаунта', () => {
  const view = vpsDetails(server('v5'), { ...data, syncLog: [...data.syncLog].reverse() })
  expect(view.health).toBe('up')
  expect(view.sync[0]).toMatchObject({ accountId: 'a4', status: 'error' })
  expect(view.sync).toHaveLength(3)
  expect(view.payments).toHaveLength(6)
  expect(view.payments.every(p => p.vpsId === 'v5')).toBe(true)
  expect(view.payments.reduce((sum, p) => sum + p.amount, 0)).toBe(19140)
  expect(view.fields).toContainEqual({ label: 'Команда', value: 'Платформа' })
  expect(view.days).toBe(11)
})

it('объединяет платежи в рублях по коду, символу и валюте аккаунта', () => {
  const payment = data.payments.find(p => p.vpsId === 'v5')!
  const payments = ['RUB', '₽', ''].map(currency => ({ ...payment, currency }))
  const view = vpsDetails(server('v5'), { ...data, payments })
  expect(view.payments.map(p => p.currency)).toEqual(['RUB', 'RUB', 'RUB'])
})

it('исключает пополнения аккаунта даже с привязкой к VPS, сохраняет все виды расходов', () => {
  const payment = data.payments.find(p => p.vpsId === 'v5')!
  const types = ['direct_vps_payment', 'daily_debit', 'monthly_debit', 'topup', 'provider_balance_topup'] as const
  const payments = types.map(type => ({ ...payment, id: type, type }))
  const view = vpsDetails(server('v5'), { ...data, payments })
  expect(view.payments.map(p => p.type)).toEqual(['direct_vps_payment', 'daily_debit', 'monthly_debit'])
})

it('не выдаёт отключённый мониторинг за доступность и понимает просрочку', () => {
  expect(vpsDetails(server('v4'), data)).toMatchObject({ days: -2, health: 'down' })
  for (const id of ['v11','v13','v14']) expect(vpsDetails(server(id), data).health).toBe('disabled')
  expect(vpsDetails(server('v14'), data).paidUntil).toBeNull()
  expect(vpsDetails({ ...server('v1'), lastHealthStatus: undefined } as Vps, data).health).toBe('unknown')
})

it('для посуточного тарифа учитывает весь аккаунт, не приписывает серверу пополнения', () => {
  const view = vpsDetails(server('v3'), data)
  const updated = new Date(view.account!.balanceUpdatedAt!)
  expect(calendarDaysBetween(view.paidUntil!, updated)).toBe(Math.floor(2050 / 103))
  expect(view.payments).toHaveLength(0)
  expect(view.domains[0].serviceSlug).toBe('api')
  expect(view.sync[0].status).toBe('ok')
})

it('сохраняет подписи защищённых полей и обрабатывает отсутствие связей', () => {
  const vps = { ...server('v5'), providerId: '', providerAccountId: '', userOverrides: '["os","monthlyRate"]' }
  const view = vpsDetails(vps, data)
  expect(view.protectedFields).toEqual(['ОС','Ставка/мес'])
  expect(view.sync).toHaveLength(0)
  expect(view.provider).toBeUndefined()
})
