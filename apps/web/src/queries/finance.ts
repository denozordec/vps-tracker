import { useEffect, useState } from 'react'
import { localDateKey } from '@cfdm/shared/utils/paid-until'
import { fetchApi } from '@/lib/api-client'
import { getClaims } from '@/lib/auth'
import { snapshotKeys } from './snapshot'

export function useFinanceDay() {
  const [day, setDay] = useState(() => localDateKey())
  useEffect(() => {
    const refresh = () => setDay(localDateKey())
    const timer = setInterval(refresh, 30_000)
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  return day
}

export function financeOptions<T>(space: string | null, path: 'report' | 'charts', params: URLSearchParams) {
  const query = new URLSearchParams(params)
  query.set('zone', Intl.DateTimeFormat().resolvedOptions().timeZone)
  const url = '/api/finance/' + path + '?' + query.toString()
  return {
    queryKey: [...snapshotKeys.space(space), 'finance', getClaims()?.sub, url] as const,
    queryFn: ({ signal }: { signal?: AbortSignal }) => fetchApi<T>(url, { signal }, space),
    staleTime: 30_000,
    refetchInterval: 30_000,
  }
}
