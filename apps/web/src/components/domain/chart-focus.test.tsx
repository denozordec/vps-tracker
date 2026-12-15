import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { beforeEach, expect, it, vi } from 'vitest'
import { snapshotFixture } from '@/test/snapshot'
import { resourceFilterState } from '@/components/resource-filters'
import { allocateResources } from '@/lib/resource-allocation'
import { formatCurrency } from '@/lib/format'
import { DashboardPaymentsChart, ReportPie } from './charts'
import { ResourceBreakdown } from './resource-breakdown'

beforeEach(() => {
  const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 320, 200))
  return () => bounds.mockRestore()
})

it('показывает месяц и сумму без анимации при фокусе графика дашборда', async () => {
  const node = document.body.appendChild(document.createElement('div'))
  const root = createRoot(node)
  const year = new Date().getFullYear()
  try {
    flushSync(() => root.render(<DashboardPaymentsChart settings={[]} transactionValue={row => row.amount}
      payments={[{ id: 'one', date: year + '-01-01', type: 'topup', currency: 'RUB', amount: 125, providerAccountId: 'a' }]} />))
    node.querySelector<SVGElement>('.recharts-surface')!.focus()
    await vi.waitFor(() => expect(node.querySelector('.chart-reading')?.textContent).toContain(formatCurrency(125, 'RUB')))
    expect(node.querySelector('.chart-reading')?.textContent).toContain('янв ' + year)
    expect(node.querySelector<HTMLElement>('.recharts-tooltip-wrapper')!.style.transition).toBe('')
  } finally {
    root.unmount()
    node.remove()
  }
})

it('показывает сумму категории при фокусе легенды и возвращает итог после ухода', () => {
  const node = document.body.appendChild(document.createElement('div'))
  const root = createRoot(node)
  try {
    flushSync(() => root.render(<ReportPie baseCurrency="RUB" description="3 месяца" rows={[
      { type: 'direct_vps_payment', amount: 80 }, { type: 'provider_balance_topup', amount: 20 },
    ]} />))
    const label = node.querySelector<HTMLElement>('li:last-child')!
    expect(label.tabIndex).toBe(0)
    flushSync(() => label.focus())
    expect(label.dataset.chartActive).toBe('true')
    const center = node.querySelector('[data-slot=chart] + div')!
    expect(center.textContent).toContain(formatCurrency(20, 'RUB'))
    flushSync(() => label.blur())
    expect(center.textContent).toContain(formatCurrency(100, 'RUB'))
  } finally {
    root.unmount()
    node.remove()
  }
})

it('связывает строку с диаграммой ресурсов без смены фильтра при наведении', async () => {
  const data = snapshotFixture()
  const allocation = allocateResources(data, null, resourceFilterState('', []), 'project')
  const node = document.createElement('div')
  const root = createRoot(node)
  const onFilter = vi.fn()
  try {
    flushSync(() => root.render(<ResourceBreakdown allocation={allocation} by="project"
      toolbar={null} onFilter={onFilter} money={String} />))
    node.querySelector<HTMLElement>('[data-slot=scroll-area-viewport]')!.getAnimations = () => []
    const row = node.querySelector<HTMLElement>('tbody tr[data-row-id]')!
    row.querySelector('td:last-child')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    await vi.waitFor(() => expect(node.querySelector('.allocation-ring')?.textContent).toContain(row.dataset.rowId))
    const sectors = node.querySelectorAll('.recharts-pie-sector path')
    sectors[1].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    await vi.waitFor(() => expect(node.querySelector('tbody tr:nth-child(2) [data-chart-active]')).toBeTruthy())
    expect(node.querySelector('.chart-reading')?.textContent).toContain('ГБ')
    expect(onFilter).not.toHaveBeenCalled()
    row.querySelector<HTMLButtonElement>('.allocation-filter')!.click()
    expect(onFilter).toHaveBeenCalledWith(row.dataset.rowId)
  } finally {
    root.unmount()
  }
})
