import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ServerIcon } from 'lucide-react'
import { columnDefFromDataGrid, FrameDataGrid } from './frame-data-grid'
import { inventoryMatches, type InventoryOptions } from './inventory'

const rows = [{ id: 'one', name: 'Cloud West', zone: 'EU' }, { id: 'two', name: 'Cloud East', zone: 'AP' }]
const inventory: InventoryOptions<typeof rows[number]> = {
  placeholder: 'Имя, зона…', search: row => [row.name, row.zone],
  facets: [{ label: 'Зона', value: row => row.zone }],
  segments: [{ label: 'Европа', test: row => row.zone === 'EU' }],
}

it('поиск и фасеты задают базу счётчиков до выбора сегмента', () => {
  expect(inventoryMatches(rows, inventory, 'west CLOUD', {})).toEqual([rows[0]])
  expect(inventoryMatches(rows, inventory, 'cloud', { Зона: 'AP' })).toEqual([rows[1]])
  expect(inventoryMatches(rows, inventory, 'west', { Зона: 'AP' })).toEqual([])
})

it('шапка, выбор, вид и пагинация общие для разных данных', () => {
  const columns = columnDefFromDataGrid<typeof rows[number]>([
    { key: 'name', header: 'Сервер', icon: ServerIcon, cell: row => row.name },
    { key: 'zone', header: 'Зона', cell: row => row.zone },
  ])
  const render = (data: typeof rows) => renderToStaticMarkup(
    <FrameDataGrid inventory={inventory} data={data} columns={columns} rowId={row => row.id} />,
  )
  const html = render(rows)
  for (const token of ['list-status-tabs', 'Имя, зона…', 'Европа', 'aria-label="Фильтры"', 'aria-label="Вид"',
    'data-slot="data-grid-table"', 'aria-label="Select all"', 'Строк на странице', 'Cloud East']) {
    expect(html).toContain(token)
  }
  expect(render([])).toContain('Имя, зона…')
})

it('выбор строки не открывает карточку, щелчок по данным открывает', () => {
  const node = document.createElement('div')
  const root = createRoot(node)
  const open = vi.fn()
  const columns = columnDefFromDataGrid<typeof rows[number]>([
    { key: 'name', header: 'Сервер', cell: row => row.name },
  ])
  try {
    flushSync(() => root.render(<FrameDataGrid inventory={inventory} data={rows}
      columns={columns} rowId={row => row.id} onRowClick={open} />))
    flushSync(() => node.querySelector<HTMLElement>('tbody [role=checkbox]')!.click())
    expect(open).not.toHaveBeenCalled()
    expect(node.textContent).toContain('Выбрано 1')
    node.querySelector<HTMLElement>('tbody td:last-child')!.click()
    expect(open).toHaveBeenCalledWith(rows[0])
  } finally {
    root.unmount()
  }
})
