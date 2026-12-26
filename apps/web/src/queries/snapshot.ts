import { normalizeRatesPayload } from '@cfdm/shared/utils/billing'
import { applyInventoryDelta, type InventoryDelta } from '@cfdm/shared/utils/inventory'
import { useQuery, type QueryFunctionContext } from '@tanstack/react-query'
import { useMemo } from 'react'
import type { DataSnapshot, VpsDomain } from '@/types/entities'
import { queryClient } from '../lib/queryClient'
import { api, fetchApi } from '../lib/api-client'
import { getClaims } from '../lib/auth'
import { getStoredSpaceId, useSpaceId } from '../lib/space'

export const snapshotKeys = {
  all: ['snapshot'] as const,
  // Без X-Space-Id API выбирает space-main. Инициализация переключателя не меняет этот запрос.
  space: (spaceId: string | null) => ['snapshot', spaceId ?? 'space-main'] as const,
}

/** Pass spaceId from useSpaceId() so queryKey updates on switch. */
export const snapshotQueryOptions = (spaceId?: string | null) => {
  const id = spaceId === undefined ? getStoredSpaceId() : spaceId
  return {
    queryKey: snapshotKeys.space(id),
    queryFn: () => api.fetchData(id),
    staleTime: 30_000,
    refetchInterval: 30_000,
  }
}

type Inventory = DataSnapshot & { revision: string }

/** Только данные списка и остатки по счетам. История не входит в эту выборку. */
export const inventoryQueryOptions = (spaceId = getStoredSpaceId()) => {
  const claims = getClaims()
  const queryKey = [...snapshotKeys.space(spaceId), 'inventory', claims?.sub, claims?.permissions, claims?.is_admin] as const
  return {
    queryKey,
    queryFn: async ({ client, signal }: QueryFunctionContext): Promise<Inventory> => {
      const current = client.getQueryData<Inventory>(queryKey)
      const since = current ? '?since=' + encodeURIComponent(current.revision) : ''
      const response = await fetchApi<Inventory | InventoryDelta<Inventory> | null>(
        '/api/inventory' + since, { signal }, spaceId,
      )
      const latest = client.getQueryData<Inventory>(queryKey)
      if (latest && latest.revision !== current?.revision) return latest
      if (response && !('base' in response)) return response
      if (current) {
        if (!response) return current
        const next = applyInventoryDelta(current, response)
        if (next) return next
      }
      return fetchApi<Inventory>('/api/inventory', { signal }, spaceId)
    },
    staleTime: 30_000,
    refetchInterval: 30_000,
  }
}

const sections = {
  vpsDomains: 'domains',
  activeTariffs: 'tariffs',
  syncLog: 'sync-log',
  paymentDates: 'payment-dates',
}

type Sections = {
  vpsDomains: VpsDomain[]
  activeTariffs: DataSnapshot['activeTariffs']
  syncLog: DataSnapshot['syncLog']
  paymentDates: Pick<DataSnapshot['payments'][number], 'vpsId' | 'date'>[]
}

const sectionQueryOptions = <K extends keyof Sections>(section: K, spaceId = getStoredSpaceId()) => ({
  queryKey: [...inventoryQueryOptions(spaceId).queryKey, sections[section]] as const,
  queryFn: ({ signal }: QueryFunctionContext) => fetchApi<Sections[K]>('/api/inventory/' + sections[section], { signal }, spaceId),
  staleTime: 30_000,
  refetchInterval: 30_000,
})

export const inventoryDomainsQueryOptions = (spaceId = getStoredSpaceId()) => sectionQueryOptions('vpsDomains', spaceId)

/** Догружаем раздел параллельно, не подменяя общий кеш инвентаря. */
export function useInventorySection<K extends keyof Sections>(section: K, enabled = true) {
  const { spaceId } = useSpaceId()
  const inventory = useQuery(inventoryQueryOptions(spaceId))
  const extra = useQuery({ ...sectionQueryOptions(section, spaceId), enabled })
  const error = inventory.error ?? (enabled ? extra.error : null)
  const data = useMemo(() => {
    if (error || !inventory.data) return undefined
    if (!enabled) return inventory.data
    if (!extra.data) return undefined
    return { ...inventory.data, [section]: extra.data }
  }, [inventory.data, extra.data, enabled, section, error])
  return {
    data, sectionData: extra.data, isLoading: inventory.isLoading || extra.isLoading,
    isError: Boolean(error), error,
    refetch: () => Promise.all([inventory.refetch(), enabled && extra.refetch()]),
  }
}

export const vpsHistoryQueryOptions = (vpsId: string, spaceId = getStoredSpaceId()) => ({
  queryKey: [...inventoryQueryOptions(spaceId).queryKey, 'history', vpsId] as const,
  queryFn: () => api.get<Pick<DataSnapshot, 'payments' | 'vpsDomains' | 'syncLog'>>(
    'inventory/' + encodeURIComponent(vpsId) + '/history', spaceId,
  ),
  staleTime: 30_000,
  refetchInterval: 30_000,
})

export const spacesKeys = {
  all: ['spaces'] as const,
  deleted: ['spaces', 'deleted'] as const,
  members: (spaceId: string) => ['spaces', spaceId, 'members'] as const,
}

export const spacesQueryOptions = () => ({
  queryKey: spacesKeys.all,
  queryFn: () => api.fetchSpaces(),
  staleTime: 60_000,
})

export const deletedSpacesQueryOptions = () => ({
  queryKey: spacesKeys.deleted,
  queryFn: () => api.fetchSpaces({ deleted: true }),
  staleTime: 30_000,
})

export const ratesKeys = {
  all: ['rates'] as const,
}

export const ratesQueryOptions = (ratesUrl?: string, spaceId = getStoredSpaceId()) => ({
  queryKey: [...ratesKeys.all, spaceId, ratesUrl] as const,
  queryFn: async () => {
    if (!ratesUrl) return null
    const raw = await api.get<unknown>(`rates-proxy?url=${encodeURIComponent(ratesUrl.trim())}`, spaceId)
    return normalizeRatesPayload(raw)
  },
  enabled: Boolean(ratesUrl?.trim()),
  refetchInterval: 300_000,
})

export const projectsKeys = {
  suggest: (q: string) => ['projects', 'suggest', q] as const,
}

export const projectsSuggestQueryOptions = (q: string) => ({
  queryKey: projectsKeys.suggest(q),
  queryFn: () => api.fetchProjectSuggestions(q),
  enabled: q.length >= 2,
})

export type SnapshotFromQuery = Awaited<ReturnType<typeof api.fetchData>>
export { queryClient }
