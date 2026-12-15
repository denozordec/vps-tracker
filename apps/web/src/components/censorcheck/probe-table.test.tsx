import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { probeFixture } from '@/test/censorcheck'
import { filterCensorcheckRuns, serviceMatrixRows } from './blocking-filters'
import { BlockingServiceGrid, BlockingVpsGrid } from './blocking-grid'
import { useProbeTable } from './probe-layout'
import { CENSORCHECK_STATUS_LABELS, type CensorcheckRunDto } from './types'

it('сохраняет поиск в обеих группировках и оставляет панель при пустой выборке', async () => {
  const runs: CensorcheckRunDto[] = ['203.0.113.10', '203.0.113.11'].map((probePublicIp, i) =>
    probeFixture({ id: String(i), runId: String(i), probePublicIp, matchedVpsId: null, vps: null }))
  const select = vi.fn()
  function Matrix() {
    const table = useProbeTable(runs, filterCensorcheckRuns, serviceMatrixRows, CENSORCHECK_STATUS_LABELS, 'Поиск')
    return table.group === 'vps'
      ? <BlockingVpsGrid {...table.gridProps} runs={table.filtered} serviceKeys={table.serviceKeys} onRowClick={select} />
      : <BlockingServiceGrid {...table.gridProps} runs={table.filtered} groups={table.serviceGroups} onProbeClick={select} />
  }
  const node = document.createElement('div')
  const root = createRoot(node)
  const input = () => node.querySelector<HTMLInputElement>('input[placeholder="Поиск"]')!
  const search = (text: string) => flushSync(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), text)
    input().dispatchEvent(new Event('input', { bubbles: true }))
  })
  try {
    flushSync(() => root.render(<Matrix />))
    expect(node.querySelectorAll('tbody tr')).toHaveLength(2)
    expect(node.querySelectorAll('thead th[data-pinned=start]')).toHaveLength(2)
    expect(node.querySelector('[aria-label="Вид"]')).toBeTruthy()
    expect(node.querySelector('[aria-label="Фильтры"]')).toBeTruthy()
    search(`YOUTUBE ${runs[0]!.probePublicIp}`)
    expect(node.querySelectorAll('tbody tr')).toHaveLength(1)
    expect(node.querySelectorAll('tbody .probe-result')).toHaveLength(1)
    flushSync(() => node.querySelectorAll<HTMLButtonElement>('[role=tab]')[1]!.click())
    expect(node.querySelectorAll('tbody tr')).toHaveLength(1)
    expect(node.querySelector('.probe-service')?.textContent).toContain('youtube')
    node.querySelector<HTMLButtonElement>('.probe-result > button[aria-label*="youtube"]')!.click()
    expect(select).toHaveBeenCalledWith(runs[0])
    search('несуществующий сервис')
    expect(node.textContent).toContain('Ничего не найдено')
    search('')
    expect(node.querySelectorAll('tbody tr').length).toBeGreaterThan(1)
  } finally {
    root.unmount()
  }
})
