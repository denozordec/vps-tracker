import { expect, it, vi } from 'vitest'
import { snapshotCache } from './snapshot-cache.js'

it('evicts by weight and recency, skips oversized entries and never extends expiration on read', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const cache = snapshotCache<number>(3, 10)
    cache.set('a', 1, 4)
    cache.set('b', 2, 6)
    expect(cache.get('a')).toBe(1)
    cache.set('c', 3, 5)
    expect(cache.get('b')).toBeUndefined()
    cache.set('d', 4, 11)
    expect(cache.get('d')).toBeUndefined()
    vi.setSystemTime(Date.now() + 299_999)
    expect(cache.get('a')).toBe(1)
    vi.setSystemTime(Date.now() + 1)
    expect(cache.get('a')).toBeUndefined()
  } finally { vi.useRealTimers() }
})
