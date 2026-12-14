import { getCurrentSpaceId } from '@cfdm/db'

const cache = new Map<string, { url: string; until: number; request: Promise<unknown> }>()

/** URL берётся только из настроек текущего пространства. */
export function fetchSavedRates(url: string): Promise<unknown> {
  const spaceId = getCurrentSpaceId()
  const cached = cache.get(spaceId)
  if (cached?.url === url && cached.until > Date.now()) return cached.request
  const request = fetch(url, { signal: AbortSignal.timeout(10_000) })
    .then((response) => {
      if (!response.ok) throw new Error(`Upstream returned ${response.status}`)
      return response.json()
    })
    .catch((err) => {
      if (cache.get(spaceId)?.request === request) cache.delete(spaceId)
      throw err
    })
  cache.set(spaceId, { url, until: Date.now() + 60_000, request })
  return request
}
