import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { snapshotFixture } from '@/test/snapshot'
import { formatCurrency } from '@/lib/format'
import { matchTariffs } from '@/lib/tariff-match'
import type { DataSnapshot } from '@/types/entities'
import { TariffMatchTable } from './tariff-match'

const data: DataSnapshot = snapshotFixture()
const [arn, , nsk] = data.vps
const msk = data.activeTariffs[1]

it('показывает действующие альтернативы, исключает текущий тариф и копии', () => {
  const { current, rows } = matchTariffs(data, arn, null)
  expect(current).toBe(690)
  expect(rows[0]).toMatchObject({ monthly: 550, difference: -140, annualDifference: -1680, locationChange: 'Другая страна' })
  expect(rows.some(r => r.tariff.datacenterKey === arn.datacenter)).toBe(false)
  expect(matchTariffs(data, data.vps[1], null).rows.filter(r => r.tariff.datacenterKey === arn.datacenter)).toHaveLength(1)
  expect(matchTariffs(data, data.vps[9], null).rows).toHaveLength(0)
  expect(matchTariffs(data, data.vps.at(-1)!, null).rows).toHaveLength(0)
})

it('считает суточную ставку за 30 дней и нормализует страны', () => {
  const { current, rows } = matchTariffs(data, { ...nsk, country: 'RU' }, null)
  expect(current).toBe(1080)
  expect(rows[0]).toMatchObject({ monthly: 990, difference: -90, annualDifference: -1080, sameCountry: true, locationChange: 'Другой город' })
  expect(rows.some(r => !r.sameCountry)).toBe(true)
})

it('пропускает меньшие ресурсы, несовместимые, недоступные и неполные предложения', () => {
  const activeTariffs = [
    { vcpu: 1 }, { ramGb: 1 }, { diskGb: 39 }, { vcpu: NaN }, { ramGb: undefined },
    { diskType: 'SSD' }, { virtualization: undefined }, { virtualization: 'LXC' },
    { orderAvailable: false }, { orderAvailable: undefined }, { monthlyRate: 0 }, { currency: '' },
  ].map(patch => ({ ...msk, ...patch }))
  expect(matchTariffs({ ...data, activeTariffs }, arn, null).rows).toHaveLength(0)
  expect(matchTariffs(data, { ...arn, diskType: '' }, null).issue).toBeTruthy()
  expect(matchTariffs(data, { ...arn, monthlyRate: null }, null).rows).toHaveLength(0)
})

it('сортирует по сопоставимым ценам и не считает исходную валюту базовой без курса', () => {
  const snapshot = { ...data, activeTariffs: [msk, { ...data.activeTariffs[3], currency: 'USD', monthlyRate: 9.5 }] }
  const missing = matchTariffs(snapshot, arn, null)
  expect(missing.missingPrices).toBe(1)
  expect(missing.rows).toHaveLength(1)
  const { rows } = matchTariffs(snapshot, arn, { base: 'RUB', rates: { USD: 1 / 91 } })
  expect(rows.map(r => r.monthly)).toEqual([550, 864.5])
  expect(rows[1]).toMatchObject({ difference: 174.5, annualDifference: 2094 })
})

it('ограничивает таблицу страной VPS и восстанавливает все предложения', () => {
  const node = document.createElement('div')
  document.body.append(node)
  const root = createRoot(node)
  const client = new QueryClient()
  try {
    flushSync(() => root.render(<QueryClientProvider client={client}>
      <TariffMatchTable snapshot={{ ...data, settings: [] }} vpsId={nsk.id} onSelect={() => {}} />
    </QueryClientProvider>))
    expect(node.textContent).toContain(formatCurrency(1080, 'RUB'))
    expect(node.querySelector('tbody tr')?.textContent).toContain(formatCurrency(-90, 'RUB'))
    expect(node.querySelector('tbody')?.textContent).toContain('Франкфурт')
    const checkbox = node.querySelector<HTMLElement>('.list-filters-bar [role=checkbox]')!
    flushSync(() => checkbox.click())
    expect(checkbox.getAttribute('aria-checked')).toBe('true')
    expect(node.querySelector('tbody')?.textContent).not.toContain('Франкфурт')
    expect(node.querySelector('tbody')?.textContent).toContain('Москва')
    flushSync(() => checkbox.click())
    expect(node.querySelector('tbody')?.textContent).toContain('Франкфурт')
    flushSync(() => root.render(<QueryClientProvider client={client}>
      <TariffMatchTable snapshot={{ ...data, settings: [] }} vpsId="missing" onSelect={() => {}} />
    </QueryClientProvider>))
    expect(node.textContent).toContain('Этот VPS не найден среди активных')
    expect(node.querySelector('table')).toBeNull()
  } finally {
    root.unmount()
    node.remove()
    client.clear()
  }
})
