import { getCurrentSpaceId, getSqlite, saveGlobalRates } from '@cfdm/db'
import { settingsRepository } from '@cfdm/db/repositories/settings'
import { normalizeRatesPayload, type RatesData } from '@cfdm/shared/utils/billing'
import { localDateKey } from '@cfdm/shared/utils/paid-until'

const cache = new Map<string, { url: string; until: number; request: Promise<unknown>; rates?: RatesData }>()

export function clearRatesCache() {
  cache.clear()
}

/** Проверяем именно те суммы, которые попали в расчёт. Сеть всегда вне транзакции SQLite. */
export async function readWithRates<T>(url: string | undefined, read: (rates: RatesData | null, onMissingRate?: () => void) => T) {
  const cached = cache.get(getCurrentSpaceId())
  const rates = url && cached?.url === url && cached.until > Date.now() ? cached.rates : null
  if (!url || rates) return { result: read(rates ?? null), cacheable: true }
  let missing = false
  const result = read(null, () => { missing = true })
  if (!missing) return { result, cacheable: true }
  await fetchSavedRates(url).catch(() => null)
  const current = cache.get(getCurrentSpaceId())
  return current?.url === url && current.rates
    ? { result: read(current.rates), cacheable: true }
    : { result, cacheable: false }
}

/** После вставки триггер уже учёл локальный курс и сохранённую котировку за дату операции. */
export async function completePostingRate<T extends { id: string; currency: string | null; fxDate: string | null; fxRate: number | null }>(
  row: T, get: (id: string) => T | undefined,
) {
  if (row.fxRate != null || row.fxDate !== localDateKey() || !row.currency?.trim()) return row
  const url = settingsRepository.getBySpace()?.ratesUrl?.trim()
  if (!url) return row
  await fetchSavedRates(url).catch(() => null)
  return get(row.id) ?? row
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
      const current = cache.get(spaceId)
      if (rates && current?.request === request) {
        const sqlite = getSqlite()
        if (sqlite.prepare('SELECT 1 FROM settings WHERE spaceId = ? AND trim(ratesUrl) = ?').get(spaceId, url)) {
          saveGlobalRates(sqlite, spaceId, rates)
          current.rates = rates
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
