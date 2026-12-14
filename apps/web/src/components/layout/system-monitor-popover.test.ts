import { describe, expect, it, vi } from 'vitest'
import { dashboardStatsQueryOptions } from '@/queries/dashboard'
import { snapshotKeys, snapshotQueryOptions, ratesQueryOptions } from '@/queries/snapshot'

describe('monitor cache', () => {
  it('разделяет пространства и обновляется при инвалидации снимка', () => {
    const stats = dashboardStatsQueryOptions('space-a')
    expect(stats.queryKey).not.toEqual(dashboardStatsQueryOptions('space-b').queryKey)
    expect(stats.queryKey.slice(0, 2)).toEqual(snapshotKeys.space('space-a'))
  })

  it('при повторе запросов сохраняет пространство из ключа кеша', async () => {
    const headers: (string | null)[] = []
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'vps_space_id' ? 'space-changed' : null })
    vi.stubGlobal('fetch', async (_url: string, opts: RequestInit) => {
      headers.push(new Headers(opts.headers).get('X-Space-Id'))
      return Response.json({})
    })
    try {
      await snapshotQueryOptions('space-a').queryFn()
      await dashboardStatsQueryOptions('space-b').queryFn()
      await ratesQueryOptions('https://a.test', 'space-c').queryFn()
      expect(headers).toEqual(['space-a', 'space-b', 'space-c'])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('разделяет источники курсов', () => {
    expect(ratesQueryOptions('https://a.test').queryKey).not.toEqual(ratesQueryOptions('https://b.test').queryKey)
  })
})
