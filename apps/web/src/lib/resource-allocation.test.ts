import { expect, it, vi } from 'vitest'
import { snapshotFixture } from '@/test/snapshot'
import { buildDefaultVpsFilters } from '@/components/vps-filters'
import type { DataSnapshot } from '@/types/entities'
import { allocateResources } from './resource-allocation'
import { buildProjectRows } from './project-analytics'
import { providerInventory } from './provider-impact'
import { exportActiveVpsCsv } from './export-csv'
import * as format from './format'

const data: DataSnapshot = snapshotFixture()
const filters = buildDefaultVpsFilters()

it('сохраняет группы, суммы, имена и CSV общих VPS без финансовой истории', () => {
  const full = snapshotFixture()
  full.vps[0] = { ...full.vps[0], access: 'shared', grantPermission: 'read', providerAccountId: '' }
  const inventory = { ...full, balanceLedger: [], payments: [], syncLog: [], activeTariffs: [], vpsDomains: [] }
  const ctx = { providers: full.providers, settings: full.settings, ratesData: null }
  expect(buildProjectRows(inventory, ctx)).toEqual(buildProjectRows(full, ctx))
  expect(providerInventory(inventory, null)).toEqual(providerInventory(full, null))
  for (const by of ['project', 'providerId'] as const) {
    for (const filter of [filters, { ...filters, search: full.vps[0].dns! }]) {
      const actual = allocateResources(inventory, null, filter, by)
      const expected = allocateResources(full, null, filter, by)
      expect(actual).toEqual(expected)
      expect(actual.rows.some(v => v.access === 'shared')).toBe(true)
    }
  }
  const download = vi.spyOn(format, 'downloadTextFile').mockImplementation(() => {})
  try {
    for (const source of [full, inventory]) {
      exportActiveVpsCsv(allocateResources(source, null, filters, 'project').rows)
    }
    expect(download).toHaveBeenCalledTimes(2)
    expect(download.mock.calls[1]).toEqual(download.mock.calls[0])
    expect(download.mock.calls[1][1]).toContain(full.vps[0].ip)
  } finally { download.mockRestore() }
})

it('сохраняет цвет проекта в сводке и у сервера без ID проекта', () => {
  const project = data.serverProjects![0]
  const vps = [{ ...data.vps[0], projectId: '', project: project.name.toLowerCase() }]
  const { groups, rows } = allocateResources({ ...data, vps }, null, filters, 'project')
  expect(groups[0].color).toBe(project.color)
  expect(rows[0].projectColor).toBe(project.color)
})

it('считает конфигурации активных VPS, включая недоступный сервер и посуточные тарифы', () => {
  const { rows, groups, total } = allocateResources(data, null, filters, 'project')
  expect(rows).toHaveLength(12)
  expect(total).toMatchObject({ vcpu: 50, ramGb: 100, diskGb: 1800, monthly: 16220 })
  expect(groups.find(g => g.name === 'Платформа')).toMatchObject({ count: 6, vcpu: 32, monthly: 10390 })
  expect(groups.reduce((sum, group) => sum + group.diskGb, 0)).toBe(total.diskGb)
})

it('сочетает фильтры, объединяет аккаунты хостера и пересчитывает стоимость', () => {
  const { groups } = allocateResources(data, null, filters, 'providerId')
  expect(groups.find(g => g.name === 'Маяк Хост')).toMatchObject({ count: 4, monthly: 6120 })
  const exact = { ...filters, project: ['Платформа'], country: ['Россия'], minDiskGb: 80 }
  const { total } = allocateResources(data, null, exact, 'providerId')
  expect(total).toMatchObject({ count: 3, vcpu: 16, ramGb: 32, diskGb: 480, monthly: 4760 })
  const { rows } = allocateResources(data, null, { ...exact, minVcpu: 8, minRamGb: 16, search: 'SPB' }, 'project')
  expect(rows.map(row => row.dns)).toEqual(['spb-db01.example'])
})

it('обрабатывает пустую выборку, отсутствующий проект и недостающий курс', () => {
  const empty = allocateResources(data, null, { ...filters, project: ['Сеть'], providerId: ['h3'] }, 'providerId')
  expect(empty.groups).toHaveLength(0)
  expect(empty.total.monthly).toBe(0)
  const vps = [{ ...data.vps[0], projectId: '', project: '', currency: 'USD' }]
  const result = allocateResources({ ...data, vps }, null, filters, 'project')
  expect(result.groups[0].name).toBe('Без проекта')
  expect(result.total.monthly).toBeNaN()
})
