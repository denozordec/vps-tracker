import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { PaginationState, SortingState } from '@tanstack/react-table'
import type { JournalPage } from '@cfdm/shared/contracts/finance-journal'
import type { FinancialPlan } from '@cfdm/shared/contracts/financial-plan'
import { api, fetchApi } from '@/lib/api-client'
import type { Entry, JournalFilters } from '@/lib/finance-journal'
import { useSpaceId } from '@/lib/space'
import { inventoryQueryOptions } from './snapshot'

export type JournalRow<T> = T & Pick<Entry, 'currentBase' | 'currentRate'> & { planId?: string | null }

export function useJournal<T extends Entry>(path: 'payments' | 'balance-ledger', filters: JournalFilters, enabled = true) {
  const { spaceId } = useSpaceId()
  const [query, setQuery] = useState('')
  const [term, setTerm] = useState('')
  const [sorting, setSorting] = useState<SortingState>([{ id: 'date', desc: true }])
  const [position, setPosition] = useState({ key: '', pageSize: 10, pageIndex: 0 })
  useEffect(() => {
    const timer = setTimeout(() => setTerm(query.trim()), 200)
    return () => clearTimeout(timer)
  }, [query])

  const params = new URLSearchParams({ zone: Intl.DateTimeFormat().resolvedOptions().timeZone })
  for (const [key, value] of Object.entries(filters)) {
    if (value && key !== 'view') params.set(key, value)
  }
  if (term) params.set('q', term)
  if (sorting.length) {
    params.set('sort', sorting[0].id)
    params.set('order', sorting[0].desc ? 'desc' : 'asc')
  }
  const key = JSON.stringify([spaceId, params.toString()])
  const pageSize = position.pageSize
  const pageIndex = position.key === key ? position.pageIndex : 0
  const url = path + '/journal?' + params
  const request = useQuery({
    enabled,
    queryKey: [...inventoryQueryOptions(spaceId).queryKey, url, pageSize, pageIndex],
    queryFn: ({ signal }) => fetchApi<JournalPage<JournalRow<T>>>(
      '/api/' + url + '&limit=' + pageSize + '&offset=' + pageIndex * pageSize, { signal }, spaceId,
    ),
    staleTime: 15_000, refetchInterval: 30_000,
  })
  const matched = request.data?.matched
  useEffect(() => {
    if (matched == null) return
    const index = Math.min(pageIndex, Math.max(0, Math.ceil(matched / pageSize) - 1))
    if (index !== position.pageIndex || key !== position.key) setPosition({ key, pageIndex: index, pageSize })
  }, [matched, pageIndex, pageSize, key, position])
  return {
    ...request, query, setQuery: (value: string) => setQuery(value.slice(0, 256)),
    exportRows: () => api.get<{ rows: T[] }>(url + '&export=1', spaceId),
    server: {
      rowCount: matched ?? 0, pagination: { pageIndex, pageSize }, sorting,
      onSortingChange: setSorting,
      onPaginationChange: (update: PaginationState | ((state: PaginationState) => PaginationState)) => {
        const next = typeof update === 'function' ? update({ pageIndex, pageSize }) : update
        setPosition({ key, ...next })
      },
    },
  }
}

export function savePlan(kind: FinancialPlan['kind'], values: object, id?: string) {
  return fetchApi<FinancialPlan>('/api/financial-plans' + (id ? '/' + encodeURIComponent(id) : ''), {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify({ ...values, id: undefined, kind }),
  })
}
