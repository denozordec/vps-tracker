import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { localDateKey } from '@cfdm/shared/utils/paid-until'
import { usePlanning } from './planning'

it('повторно использует оценки при обновлении и меняет их при новых данных или отзыве доступа', async () => {
  const requests: string[] = []
  let today = '2026-12-26'
  let amount = 360
  let denied = false
  vi.stubGlobal('localStorage', { getItem: () => null })
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(url)
    if (denied) return Response.json({ error: 'Доступ отозван' }, { status: 403 })
    if (url === '/api/financial-plans?status=planned') return Response.json([])
    return Response.json({ today, estimates: [['a', { currency: 'RUB', amount, source: 'api' }]] })
  })
  let current!: ReturnType<typeof usePlanning>
  function Probe() {
    current = usePlanning(undefined, true)
    return null
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const root = createRoot(document.createElement('div'))
  const refresh = () => client.invalidateQueries({ queryKey: ['snapshot'] })
  try {
    root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>)
    await vi.waitFor(() => expect(current.estimates?.get('a')?.amount).toBe(360))
    const initial = current
    await refresh()
    await vi.waitFor(() => expect(requests).toHaveLength(4))
    expect(current.estimates).toBe(initial.estimates)
    expect(current.today).toBe(initial.today)
    today = '2026-12-27'
    amount = 330
    await refresh()
    await vi.waitFor(() => expect(current.estimates?.get('a')?.amount).toBe(330))
    expect(localDateKey(current.today)).toBe(today)
    expect(new Set(requests)).toEqual(new Set(['/api/inventory/estimates', '/api/financial-plans?status=planned']))
    denied = true
    await refresh()
    await vi.waitFor(() => expect(current.estimates).toBeUndefined())
  } finally {
    root.unmount()
    client.clear()
    vi.unstubAllGlobals()
  }
})
