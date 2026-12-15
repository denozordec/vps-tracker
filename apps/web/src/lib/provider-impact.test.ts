import { expect, it } from 'vitest'
import { snapshotFixture } from '@/test/snapshot'
import { providerInventory, outageImpact } from './provider-impact'

it('суммирует активные тарифы, оставляет архив в общем числе и отличает сбой от отсутствия мониторинга', () => {
  const data = snapshotFixture()
  const fleet = providerInventory(data, null)
  expect(fleet.monthly).toBe(16220)
  expect(fleet.rows.find(p => p.id === 'h4')).toMatchObject({ servers: 3, up: 1, down: 1, monthly: 4340 })
  expect(fleet.rows.find(p => p.id === 'h2')).toMatchObject({ servers: 5, up: 3, down: 0, unverified: 1 })
  expect(fleet.rows.find(p => p.id === 'h3')?.monthly).toBe(3090)
  data.vps[0]!.currency = 'USD'
  expect(providerInventory(data, null).monthly).toBeNull()
})

it('исключает нескольких хостеров и не засчитывает уже упавший резерв как доступный', () => {
  const data = snapshotFixture()
  const first = outageImpact(data, ['h1'])
  expect(first.affected).toHaveLength(3)
  expect(first.rows.find(r => r.fqdn === 'www.north.example')?.state).toBe('none')
  expect(first.rows.find(r => r.fqdn === 'edge.north.example')?.state).toBe('up')
  const both = outageImpact(data, ['h1', 'h2'])
  expect(both.rows.find(r => r.fqdn === 'edge.north.example')?.state).toBe('none')
  expect(both.rows.filter(r => r.fqdn === 'edge.north.example')).toHaveLength(1)
  expect(both.unbound.map(v => v.id)).toEqual(['v7'])
  expect(outageImpact(data, []).rows).toHaveLength(0)
})

it('различает неизвестный статус, дубликаты и неполные привязки', () => {
  const data = snapshotFixture()
  const edge = data.vpsDomains!.find(d => d.vpsId === 'v1')!
  data.vpsDomains!.push({ ...edge, id: 'copy' })
  data.vps[1]!.monitoringEnabled = false
  const run = () => outageImpact(data, ['h1']).rows.find(r => r.fqdn === edge.fqdn)!
  expect(run()).toMatchObject({ state: 'unknown', affected: [{ id: 'v1' }] })
  data.vps[1]!.status = 'paused'
  expect(run().state).toBe('none')
  data.vpsDomains!.push({ ...edge, id: 'orphan', vpsId: null, matchStatus: 'orphaned' })
  expect(run()).toMatchObject({ state: 'unknown', unresolved: 1 })
})
