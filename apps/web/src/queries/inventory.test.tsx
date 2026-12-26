import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRouter } from '@/lib/router'
import { setStoredSpaceId } from '@/lib/space'
import { snapshotFixture } from '@/test/snapshot'
import { inventoryQueryOptions } from './snapshot'
import { financeOptions } from './finance'
import { topologyDetailQueryOptions, topologyListQueryOptions } from './topology'

beforeEach(() => {
  // Base UI ScrollArea проверяет анимации, которых нет в happy-dom.
  HTMLElement.prototype.getAnimations ??= () => []
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  })
})

afterEach(() => { vi.unstubAllGlobals() })

it('разделяет запросы сводки, детализации, курса и пространства', () => {
  const params = new URLSearchParams({ period: '3m', mode: 'historical', today: '2026-03-15' })
  params.append('project', 'p1')
  params.append('project', 'p2')
  const key = () => financeOptions('space-a', 'report', params).queryKey
  const summary = key()
  expect(summary).not.toEqual(financeOptions('space-b', 'report', params).queryKey)
  expect(summary.at(-1)).toContain('project=p1&project=p2&zone=')
  params.set('detail', '1')
  expect(key()).not.toEqual(summary)
  params.delete('detail')
  params.set('mode', 'current')
  expect(key()).not.toEqual(summary)
})

it.each(['/dashboard', '/vps'])('opens %s and navigates without a full snapshot or waiting for secondary data', async path => {
  if (path === '/vps') setStoredSpaceId('space-main')
  const data = snapshotFixture()
  data.vps[0] = { ...data.vps[0], access: 'shared', grantPermission: 'read', providerAccountId: '' }
  const requests: string[] = []
  let release!: () => void
  const secondary = new Promise<void>(resolve => { release = resolve })
  vi.stubGlobal('fetch', async (url: string) => {
    const route = url.split('?')[0]
    requests.push(route)
    if (route === '/api/inventory') {
      return Response.json({ ...data, revision: 'v1', payments: [], syncLog: [], vpsDomains: [], activeTariffs: [] })
    }
    if (route === '/api/spaces') return Response.json([{ id: 'space-main', name: 'Main', kind: 'main' }])
    if (route === '/api/finance/charts' || route === '/api/inventory/domains') {
      await secondary
      return new Response(null, { status: 503 })
    }
    if (route.endsWith('/app-switcher')) return Response.json({ apps: [] })
    return Response.json({})
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createRouter({ context: { queryClient: client } })
  router.update({ context: { queryClient: client }, history: createMemoryHistory({ initialEntries: [path] }) })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const ready = (text: string) => vi.waitFor(() => expect(host.textContent).toContain(text), { timeout: 10_000 })
  try {
    await router.load()
    root.render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>)
    const dashboard = 'Обзор инфраструктуры'
    const name = data.vps[0].dns!
    await ready(path === '/vps' ? name : dashboard)
    if (path === '/vps') {
      const next = Array.from(host.querySelectorAll('button')).find(b => b.textContent === 'Следующая страница')
      next!.click()
      await ready(data.vps[10].dns!)
      client.setQueryData(inventoryQueryOptions().queryKey, {
        ...data, revision: 'v2', vps: data.vps.map((row, i) => i === 10 ? { ...row, dns: 'changed.example' } : row),
      })
      await ready('changed.example')
      expect(host.textContent).not.toContain(name)
    }
    await router.navigate({ to: path === '/vps' ? '/dashboard' : '/vps' })
    await ready(path === '/vps' ? dashboard : name)
    release()
    await ready(path === '/vps' ? 'Не удалось загрузить график' : 'Не удалось загрузить домены VPS')
    expect(host.textContent).toContain(path === '/vps' ? dashboard : name)
    await router.navigate({ to: '/vps', search: { edit: data.vps[0].id } })
    await ready('Конфигурация')
    expect(host.textContent).not.toContain('Редактировать')
    expect(requests).not.toContain('/api/data')
    expect(requests.filter(route => route === '/api/inventory')).toHaveLength(1)
    expect(requests.some(route => route.endsWith('/history'))).toBe(false)
  } finally {
    release()
    root.unmount()
    host.remove()
    client.clear()
  }
}, 30_000)

it('использует один список схем при инициализации пространства и сохраняет исходное пространство при повторе', async () => {
  const options = topologyListQueryOptions(null)
  expect(options.queryKey).toEqual(topologyListQueryOptions('space-main').queryKey)
  const headers: (string | null)[] = []
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    headers.push(new Headers(init.headers).get('X-Space-Id'))
    return Response.json({})
  })
  setStoredSpaceId('other')
  await topologyListQueryOptions('a').queryFn()
  await topologyDetailQueryOptions('d', 'a').queryFn()
  expect(headers).toEqual(['a', 'a'])
})

it('keeps queries scoped on space switches and recovers when the server no longer has the base', async () => {
  const client = new QueryClient()
  const requests: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const space = new Headers(init.headers).get('X-Space-Id')
    requests.push(space + url)
    if (url.includes('?since=')) return Response.json({ revision: 'late', base: 'stale', vps: [] })
    return Response.json({ spaceId: space, revision: space, vps: [{ id: space }] })
  })
  const a = inventoryQueryOptions('a')
  const b = inventoryQueryOptions('b')
  await client.fetchQuery(a)
  expect(client.getQueryData(b.queryKey)).toBeUndefined()
  setStoredSpaceId('b')
  await client.fetchQuery(b)
  expect((await client.fetchQuery({ ...a, staleTime: 0 })).vps).toEqual([{ id: 'a' }])
  expect(requests).toEqual(['a/api/inventory', 'b/api/inventory', 'a/api/inventory?since=a', 'a/api/inventory'])
  client.clear()
})

it('открывает ресурсы и аудит без истории, скрывает общий VPS при отзыве доступа', async () => {
  const full = snapshotFixture()
  const vps = { ...full.vps[0], access: 'shared', grantPermission: 'read', providerAccountId: '' }
  const requests: string[] = []
  let revoked = false
  let denied = false
  vi.stubGlobal('fetch', async (url: string) => {
    const path = url.split('?')[0]
    requests.push(path)
    if (path === '/api/inventory') {
      if (denied) return Response.json({ error: 'Доступ отозван' }, { status: 403 })
      if (revoked) return Response.json({ base: 'v1', revision: 'v2', vps: [], order: [] })
      return Response.json({ ...full, revision: 'v1', vps: [vps], payments: [], balanceLedger: [], syncLog: [], activeTariffs: [] })
    }
    if (path === '/api/spaces') return Response.json([{ id: 'space-main', name: 'Main', kind: 'main' }])
    if (path === '/api/audit') return Response.json([
      { id: 'change', entity: 'vps', entityId: vps.id, action: 'update', createdAt: '2026-03-15', actorUserId: 'auditor' },
    ])
    if (path.endsWith('/app-switcher')) return Response.json({ apps: [] })
    return Response.json({})
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createRouter({ context: { queryClient: client } })
  router.update({ context: { queryClient: client }, history: createMemoryHistory({ initialEntries: ['/resources'] }) })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const ready = (text: string) => vi.waitFor(() => expect(host.textContent).toContain(text), { timeout: 10_000 })
  const refresh = () => client.refetchQueries({ queryKey: inventoryQueryOptions().queryKey, exact: true })
  try {
    await router.load()
    root.render(<QueryClientProvider client={client}><RouterProvider router={router} /></QueryClientProvider>)
    await ready(vps.dns!)
    await router.navigate({ to: '/audit' })
    await ready('auditor')
    expect(host.textContent).toContain(vps.dns)
    expect(requests.filter(path => path === '/api/inventory')).toHaveLength(1)
    revoked = true
    await refresh()
    await vi.waitFor(() => expect(host.textContent).not.toContain(vps.dns))
    denied = true
    await refresh()
    await ready('Доступ отозван')
    expect(host.textContent).not.toContain('auditor')
    expect(requests).not.toContain('/api/data')
    expect(requests.filter(path => path.startsWith('/api/inventory/'))).toEqual([])
  } finally {
    root.unmount()
    host.remove()
    client.clear()
  }
}, 30_000)
