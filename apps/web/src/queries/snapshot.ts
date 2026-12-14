import { normalizeRatesPayload } from '@cfdm/shared/utils/billing'
import { queryClient } from '../lib/queryClient'
import { api } from '../lib/api-client'
import { getStoredSpaceId } from '../lib/space'

export const snapshotKeys = {
  all: ['snapshot'] as const,
  space: (spaceId: string | null) => ['snapshot', spaceId ?? 'default'] as const,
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
