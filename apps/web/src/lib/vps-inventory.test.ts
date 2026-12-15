import { expect, it } from 'vitest'
import { snapshotFixture } from '@/test/snapshot'
import { applyVpsFilters, buildDefaultVpsFilters } from '@/components/vps-filters'
import type { DataSnapshot } from '@/types/entities'
import { localDateKey } from './format'
import { paidUntilDates } from './paid-until'
import { vpsHealth } from './vps-details'
import { canEditVps, summarizeHealth, visibleSelection, vpsUpdatePayload } from './vps-inventory'

const data: DataSnapshot = snapshotFixture()
const rows = data.vps

it('при сохранении VPS сохраняет параметры карточки, которых нет в форме', () => {
  const fields = { ipv6: '2001:db8::1', additionalIps: ['192.0.2.31'], os: 'Debian', diskType: 'SSD',
    virtualization: 'KVM', bandwidthTb: 2, sshPort: 2202, rootUser: 'user', purpose: 'API',
    environment: 'prod' as const, backupEnabled: true, createdAt: '2025-01-21' }
  const current = { ...rows[0], ...fields }
  expect(canEditVps(current)).toBe(true)
  expect(vpsUpdatePayload(current, { notes: 'тест' })).toEqual({ ...fields, notes: 'тест' })
})

it('учитывает разрешения общих VPS и не перезаписывает скрытую привязку к хостеру', () => {
  const read = { ...rows[0], access: 'shared' as const, grantPermission: 'read' as const, providerAccountId: '' }
  const write = { ...read, id: 'shared-2', grantPermission: 'write' as const }
  expect(canEditVps(read)).toBe(false)
  expect(canEditVps(write)).toBe(true)
  expect(visibleSelection([read, write], { [read.id]: true, [write.id]: true })).toEqual({})
  expect(vpsUpdatePayload(write, { providerId: 'other', providerAccountId: '', notes: 'test' })).toEqual({ notes: 'test' })
})

it('различает выключенный мониторинг, отсутствие замера и недоступность', () => {
  expect(summarizeHealth(rows)).toEqual({ up: 10, down: 1, disabled: 3, unknown: 0 })
  expect(summarizeHealth([{ ...rows[0], monitoringEnabled: true, lastHealthStatus: undefined }])).toMatchObject({ unknown: 1 })
  expect(vpsHealth(rows.find(v => v.id === 'v4')!)).toBe('down')
})

it('после поиска массовые действия относятся только к оставшимся отмеченным VPS', () => {
  const matches = applyVpsFilters(rows, { ...buildDefaultVpsFilters(), search: 'ams-db01' })
  const checked = { v1: true, v5: true } as const
  expect(visibleSelection(matches, checked)).toEqual({ v5: true })
  expect(visibleSelection([], checked)).toEqual({})
  expect(visibleSelection(rows, checked)).toEqual({ v1: true, v5: true })
})

it('отбор по проекту и сроку использует тот же прогноз, что и карточка VPS', () => {
  const dates = paidUntilDates(data)
  const date = dates.get('v3')!
  const filter = { ...buildDefaultVpsFilters(), project: ['Платформа'], paidUntilOperator: 'is' as const,
    paidUntilStart: localDateKey(date) }
  expect(applyVpsFilters(rows, filter, dates).map(v => v.id)).toEqual(['v3'])
})
