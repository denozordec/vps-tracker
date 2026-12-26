import { getCurrentSpaceId, getSqlite, saveGlobalRates } from '@cfdm/db'
import { normalizeRatesPayload } from '@cfdm/shared/utils/billing'

const cache = new Map<string, { url: string; until: number; request: Promise<unknown> }>()

export function clearRatesCache() {
  cache.clear()
}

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
    .then((payload) => {
      const rates = normalizeRatesPayload(payload)
      // После восстановления или смены URL старый ответ не должен менять новую историю.
      if (rates && cache.get(spaceId)?.request === request) {
        const sqlite = getSqlite()
        if (sqlite.prepare('SELECT 1 FROM settings WHERE spaceId = ? AND trim(ratesUrl) = ?').get(spaceId, url)) {
          saveGlobalRates(sqlite, spaceId, rates)
        }
      }
      return payload
    })
    .catch((err) => {
      if (cache.get(spaceId)?.request === request) cache.delete(spaceId)
      throw err
    })
  cache.set(spaceId, { url, until: Date.now() + 60_000, request })
  return request
}
