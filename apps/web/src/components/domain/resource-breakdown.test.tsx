import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { snapshotFixture } from '@/test/snapshot'
import { createFilter } from '@/components/reui/filters'
import { ResourceFilters, resourceFilterState } from '@/components/resource-filters'
import { allocateResources } from '@/lib/resource-allocation'
import type { DataSnapshot } from '@/types/entities'
import { ResourceBreakdown } from './resource-breakdown'

const data: DataSnapshot = snapshotFixture()

it('применяет поиск, категории и минимальную конфигурацию к одной выборке VPS', () => {
  const filters = resourceFilterState('SPB', [
    createFilter('project', 'is_any_of', ['Платформа']),
    createFilter('country', 'is_any_of', ['Россия']),
    createFilter('minDiskGb', 'gte', ['80']),
    createFilter('minVcpu', 'gte', ['8']),
    createFilter('minRamGb', 'gte', ['16']),
  ])
  const { rows, groups, total } = allocateResources(data, null, filters, 'providerId')
  expect(rows.map(row => row.dns)).toEqual(['spb-db01.example'])
  expect(groups[0].monthly).toBe(total.monthly)
})

it('показывает группы, выбор строк, доли и совпадающую по столбцам строку итогов', () => {
  const allocation = allocateResources(data, null, resourceFilterState('', []), 'project')
  const toolbar = <ResourceFilters allocation={allocation} providers={data.providers} by="project"
    onGroup={() => {}} search="" onSearch={() => {}} filters={[]} onChange={() => {}} />
  const html = renderToStaticMarkup(<ResourceBreakdown allocation={allocation} by="project"
    toolbar={toolbar} money={String} onFilter={() => {}} />)
  const root = document.createElement('div')
  root.innerHTML = html
  expect(root.querySelectorAll('tbody tr')).toHaveLength(allocation.groups.length)
  expect(root.querySelector('thead [role=checkbox]')).toBeTruthy()
  expect(root.querySelector('tfoot td:last-child')?.textContent?.trim()).toMatch(/^100\s*%$/)
  expect(root.querySelectorAll('tfoot td')).toHaveLength(root.querySelectorAll('tbody tr:first-child td').length)
  expect(root.querySelector('.list-search input')).toBeTruthy()
  expect(root.querySelector('button[aria-label="Вид"]')).toBeTruthy()
  expect(root.querySelector('button[aria-label="Фильтры"]')).toBeTruthy()
  expect(root.querySelector('[data-slot=frame] [data-slot=frame]')).toBeNull()
})
