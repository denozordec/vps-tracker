import type {
  DataSnapshot,
  RatesData,
  Settings,
  Vps,
  Provider,
  ProviderAccount,
  Payment,
  BalanceLedgerRow,
} from '@/types/entities'
import {
  clearToken,
  ensureAuthConfig,
  getToken,
  hasPortalHandoffFlag,
  isAuthEnabled,
  isPortalHandoffCoolingDown,
  redirectToPortalLogin,
} from '@/lib/auth'
import { getStoredSpaceId } from '@/lib/space'

const API_BASE = import.meta.env.VITE_API_URL ?? ''

export class ApiError extends Error {
  status?: number
  constructor(message: string, status?: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export type SpaceVpsGrant = {
  id: string
  vpsId: string
  fromSpaceId: string
  toSpaceId: string
  permission: 'read' | 'write' | string
  grantedByUserId?: string | null
  createdAt: string
}

async function handoffOnUnauthorized(): Promise<void> {
  clearToken()
  const cfg = await ensureAuthConfig()
  if (
    (cfg.required || isAuthEnabled()) &&
    !hasPortalHandoffFlag() &&
    !isPortalHandoffCoolingDown()
  ) {
    redirectToPortalLogin(`${window.location.origin}/auth/callback`)
  }
}

export async function fetchApi<T>(path: string, options: RequestInit = {}, spaceId = getStoredSpaceId()): Promise<T> {
  const url = `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`
  const headers = new Headers(options.headers)
  if (options.body != null && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  // Always attach token if present (API may require it even without VITE_AUTH_ENABLED)
  const token = getToken()
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`)
  }
  if (spaceId && !headers.has('X-Space-Id')) {
    headers.set('X-Space-Id', spaceId)
  }
  const res = await fetch(url, {
    ...options,
    headers,
  })
  if (!res.ok) {
    if (res.status === 401) {
      await handoffOnUnauthorized()
    }
    let message = res.statusText || 'API error'
    try {
      const data = (await res.json()) as {
        error?: string | { message?: string; code?: string }
        message?: string
      }
      if (typeof data?.error === 'string') message = data.error
      else if (data?.error?.message) message = data.error.message
      else if (typeof data?.message === 'string') message = data.message
    } catch {
      /* ignore */
    }
    throw new ApiError(message, res.status)
  }
  if (res.status === 204) return null as T
  return (await res.json()) as T
}

export type CollectionName =
  | 'vps'
  | 'providers'
  | 'providerAccounts'
  | 'payments'
  | 'balanceLedger'
  | 'settings'

const COLLECTION_PATHS: Record<CollectionName, string> = {
  vps: '/api/vps',
  providers: '/api/providers',
  providerAccounts: '/api/provider-accounts',
  payments: '/api/payments',
  balanceLedger: '/api/balance-ledger',
  settings: '/api/settings',
}

function uid(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

export const api = {
  fetchData: (spaceId?: string | null) => fetchApi<DataSnapshot>('/api/data', {}, spaceId),
  get: <T>(path: string, spaceId?: string | null) => fetchApi<T>(`/api/${path.replace(/^\//, '')}`, {}, spaceId),
  fetchCollection: <T>(name: CollectionName) => fetchApi<T[]>(COLLECTION_PATHS[name]),

  create: <T extends { id?: string }>(name: CollectionName, record: T) =>
    fetchApi<T[]>(COLLECTION_PATHS[name], {
      method: 'POST',
      body: JSON.stringify({ ...record, id: record.id || uid() }),
    }),

  update: <T>(name: CollectionName, id: string, patch: Partial<T>) =>
    fetchApi<T[]>(`${COLLECTION_PATHS[name]}/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  remove: <T>(name: CollectionName, id: string) =>
    fetchApi<T[]>(`${COLLECTION_PATHS[name]}/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  bulkUpdateVps: (ids: string[], action: string, value: unknown) =>
    fetchApi('/api/vps/bulk', {
      method: 'PATCH',
      body: JSON.stringify({ ids, action, value }),
    }),

  syncAccount: (accountId: string, opts: Record<string, unknown> = {}) =>
    fetchApi(`/api/sync/${encodeURIComponent(accountId)}`, {
      method: 'POST',
      body: JSON.stringify(opts),
    }),

  fetchAccountBalance: (accountId: string) =>
    fetchApi<{ balance: number; currency: string }>(
      `/api/sync/${encodeURIComponent(accountId)}/balance`,
    ),

  testConnection: (apiBaseUrl: string, apiCredentials: string, apiType?: string) =>
    fetchApi('/api/sync/test-connection', {
      method: 'POST',
      body: JSON.stringify({ apiBaseUrl, apiCredentials, apiType }),
    }),

  fetchSyncStatus: () => fetchApi('/api/sync/status'),
  sendTelegramTest: (body?: {
    telegramBotToken?: string
    telegramChatId?: string
    telegramApiUrl?: string
    telegramMessageThreadId?: string
  }) =>
    fetchApi<{ ok: boolean; error?: string }>('/api/settings/telegram/test', {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
    }),

  sendWebhookTest: () =>
    fetchApi<{ ok: boolean; error?: string }>('/api/settings/webhook/test', { method: 'POST' }),

  syncCfdm: () =>
    fetchApi<{ ok: boolean; count?: number; error?: string }>('/api/settings/cfdm/sync', {
      method: 'POST',
    }),

  fetchNotificationLog: (limit = 50) =>
    fetchApi<import('@/types/entities').NotificationLogRow[]>(
      `/api/notifications/log?limit=${limit}`,
    ),

  fetchProjectSuggestions: (q = '', limit = 25) => {
    const params = new URLSearchParams()
    if (q) params.set('q', q)
    params.set('limit', String(limit))
    return fetchApi<string[]>(`/api/projects/suggest?${params.toString()}`)
  },

  downloadBackupJson: async (): Promise<Blob> => {
    const headers = new Headers()
    const token = getToken()
    if (token) headers.set('Authorization', `Bearer ${token}`)
    const spaceId = getStoredSpaceId()
    if (spaceId) headers.set('X-Space-Id', spaceId)
    const res = await fetch(`${API_BASE}/api/backup/json`, { headers })
    if (!res.ok) {
      if (res.status === 401) {
        await handoffOnUnauthorized()
      }
      throw new ApiError(res.statusText || 'Ошибка выгрузки', res.status)
    }
    return res.blob()
  },

  downloadBackupDatabase: async (): Promise<Blob> => {
    const headers = new Headers()
    const token = getToken()
    if (token) headers.set('Authorization', `Bearer ${token}`)
    const spaceId = getStoredSpaceId()
    if (spaceId) headers.set('X-Space-Id', spaceId)
    const res = await fetch(`${API_BASE}/api/backup/database`, { headers })
    if (!res.ok) {
      if (res.status === 401) {
        await handoffOnUnauthorized()
      }
      throw new ApiError(res.statusText || 'Ошибка выгрузки', res.status)
    }
    return res.blob()
  },

  fetchSpaces: (opts?: { deleted?: boolean }) =>
    fetchApi<import('@/lib/space').SpaceDto[]>(
      opts?.deleted ? '/api/spaces?deleted=1' : '/api/spaces',
    ),

  createSpace: (body: { name: string; slug?: string }) =>
    fetchApi<import('@/lib/space').SpaceDto>('/api/spaces', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  softDeleteSpace: (spaceId: string) =>
    fetchApi<import('@/lib/space').SpaceDto>(
      `/api/spaces/${encodeURIComponent(spaceId)}`,
      { method: 'DELETE' },
    ),

  restoreSpace: (spaceId: string) =>
    fetchApi<import('@/lib/space').SpaceDto>(
      `/api/spaces/${encodeURIComponent(spaceId)}/restore`,
      { method: 'POST', body: '{}' },
    ),

  purgeSpace: (spaceId: string) =>
    fetchApi(`/api/spaces/${encodeURIComponent(spaceId)}/purge`, {
      method: 'DELETE',
    }),

  transferSpaceOwnership: (spaceId: string, newOwnerUserId: string) =>
    fetchApi<import('@/lib/space').SpaceDto>(
      `/api/spaces/${encodeURIComponent(spaceId)}/transfer-ownership`,
      {
        method: 'POST',
        body: JSON.stringify({ newOwnerUserId }),
      },
    ),

  searchPortalUsers: (q: string) =>
    fetchApi<{ id: string; email: string; name: string }[]>(
      `/api/portal-users?q=${encodeURIComponent(q)}`,
    ),

  fetchSpaceMembers: (spaceId: string) =>
    fetchApi<{ spaceId: string; userId: string; role: string; createdAt: string }[]>(
      `/api/spaces/${encodeURIComponent(spaceId)}/members`,
    ),

  addSpaceMember: (spaceId: string, body: { userId: string; role?: string }) =>
    fetchApi(`/api/spaces/${encodeURIComponent(spaceId)}/members`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateSpaceMember: (spaceId: string, userId: string, role: string) =>
    fetchApi(`/api/spaces/${encodeURIComponent(spaceId)}/members/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),

  removeSpaceMember: (spaceId: string, userId: string) =>
    fetchApi(`/api/spaces/${encodeURIComponent(spaceId)}/members/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    }),

  shareVps: (
    fromSpaceId: string,
    vpsId: string,
    body: { toSpaceId: string; permission: 'read' | 'write' },
  ) =>
    fetchApi(`/api/spaces/${encodeURIComponent(fromSpaceId)}/vps/${encodeURIComponent(vpsId)}/share`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  assignVps: (fromSpaceId: string, vpsId: string, toSpaceId: string) =>
    fetchApi(
      `/api/spaces/${encodeURIComponent(fromSpaceId)}/vps/${encodeURIComponent(vpsId)}/assign`,
      {
        method: 'POST',
        body: JSON.stringify({ toSpaceId }),
      },
    ),

  fetchSpaceGrants: (spaceId: string) =>
    fetchApi<{
      incoming: SpaceVpsGrant[]
      outgoing: SpaceVpsGrant[]
    }>(`/api/spaces/${encodeURIComponent(spaceId)}/vps-grants`),

  revokeVpsGrant: (spaceId: string, grantId: string) =>
    fetchApi<void>(
      `/api/spaces/${encodeURIComponent(spaceId)}/vps-grants/${encodeURIComponent(grantId)}`,
      { method: 'DELETE' },
    ),

  importBackupJson: (payload: unknown) =>
    fetchApi('/api/backup/json', { method: 'POST', body: JSON.stringify(payload) }),

  importBackupDatabase: async (buffer: ArrayBuffer) => {
    const headers = new Headers({ 'Content-Type': 'application/octet-stream' })
    const token = getToken()
    if (token) headers.set('Authorization', `Bearer ${token}`)
    const spaceId = getStoredSpaceId()
    if (spaceId) headers.set('X-Space-Id', spaceId)
    const res = await fetch(`${API_BASE}/api/backup/database`, {
      method: 'POST',
      headers,
      body: buffer,
    })
    if (!res.ok) {
      if (res.status === 401) {
        await handoffOnUnauthorized()
      }
      let message = res.statusText || 'Ошибка восстановления'
      if (res.status === 413) {
        message =
          'Файл слишком большой для импорта (лимит тела запроса). Увеличьте BACKUP_BODY_LIMIT_BYTES на API или используйте копирование data/*.db на сервере.'
      } else {
        try {
          const data = (await res.json()) as {
            error?: string | { message?: string }
            message?: string
          }
          if (typeof data?.error === 'string') message = data.error
          else if (data?.error && typeof data.error === 'object' && data.error.message) {
            message = data.error.message
          } else if (typeof data?.message === 'string') message = data.message
        } catch {
          /* ignore */
        }
      }
      throw new ApiError(message, res.status)
    }
    return res.json()
  },

  fetchDashboardStats: (spaceId?: string | null) =>
    fetchApi<import('@cfdm/shared/contracts/dashboard').DashboardStats>('/api/dashboard/stats', {}, spaceId),

  fetchProjects: () => fetchApi<{ id: string; name: string }[]>('/api/projects'),

  createProject: (payload: { name: string; color?: string | null; notes?: string | null }) =>
    fetchApi<import('@/types/entities').ServerProject>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateProject: (id: string, patch: { name?: string; color?: string | null; notes?: string | null }) =>
    fetchApi<{ id: string; name: string }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  deleteProject: (id: string) =>
    fetchApi<void>(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  fetchTopologyList: (spaceId?: string | null) =>
    fetchApi<import('@cfdm/shared/contracts/topology').TopologyDiagramListItem[]>('/api/topology', {}, spaceId),

  fetchTopology: (id: string, spaceId?: string | null) =>
    fetchApi<import('@cfdm/shared/contracts/topology').TopologyDiagram>(
      `/api/topology/${encodeURIComponent(id)}`, {}, spaceId,
    ),

  createTopology: (payload: import('@cfdm/shared/contracts/topology').TopologyCreateInput) =>
    fetchApi<import('@cfdm/shared/contracts/topology').TopologyDiagram>('/api/topology', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateTopology: (
    id: string,
    payload: import('@cfdm/shared/contracts/topology').TopologyUpdateInput,
  ) =>
    fetchApi<import('@cfdm/shared/contracts/topology').TopologyDiagram>(
      `/api/topology/${encodeURIComponent(id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    ),

  deleteTopology: (id: string) =>
    fetchApi<void>(`/api/topology/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  fetchAuditLog: (limit = 100, spaceId?: string | null) =>
    fetchApi<Array<{
      id: string
      entity: string
      entityId: string
      action: string
      diff: Record<string, unknown> | null
      actorUserId?: string | null
      createdAt: string
    }>>(`/api/audit?limit=${limit}`, {}, spaceId),

  fetchCensorcheckCurrent: () =>
    fetchApi<{ items: import('@/components/censorcheck/types').CensorcheckRunDto[] }>(
      '/api/censorcheck/current',
    ),

  fetchCensorcheckRuns: (params: {
    cursor?: string
    limit?: number
    q?: string
    status?: string
    matched?: boolean
  } = {}) => {
    const search = new URLSearchParams()
    if (params.cursor) search.set('cursor', params.cursor)
    if (params.limit) search.set('limit', String(params.limit))
    if (params.q) search.set('q', params.q)
    if (params.status) search.set('status', params.status)
    if (params.matched === true) search.set('matched', '1')
    if (params.matched === false) search.set('matched', '0')
    const qs = search.toString()
    return fetchApi<{
      items: import('@/components/censorcheck/types').CensorcheckRunDto[]
      nextCursor: string | null
    }>(`/api/censorcheck/runs${qs ? `?${qs}` : ''}`)
  },

  fetchCensorcheckRun: (id: string) =>
    fetchApi<import('@/components/censorcheck/types').CensorcheckRunDto>(
      `/api/censorcheck/runs/${encodeURIComponent(id)}`,
    ),

  fetchIpregionCurrent: () =>
    fetchApi<{ items: import('@/components/ipregion/types').IpregionRunDto[] }>(
      '/api/ipregion/current',
    ),

  fetchIpregionRuns: (params: {
    cursor?: string
    limit?: number
    q?: string
    status?: string
    matched?: boolean
  } = {}) => {
    const search = new URLSearchParams()
    if (params.cursor) search.set('cursor', params.cursor)
    if (params.limit) search.set('limit', String(params.limit))
    if (params.q) search.set('q', params.q)
    if (params.status) search.set('status', params.status)
    if (params.matched === true) search.set('matched', '1')
    if (params.matched === false) search.set('matched', '0')
    const qs = search.toString()
    return fetchApi<{
      items: import('@/components/ipregion/types').IpregionRunDto[]
      nextCursor: string | null
    }>(`/api/ipregion/runs${qs ? `?${qs}` : ''}`)
  },

  fetchIpregionRun: (id: string) =>
    fetchApi<import('@/components/ipregion/types').IpregionRunDto>(
      `/api/ipregion/runs/${encodeURIComponent(id)}`,
    ),
}

export type {
  DataSnapshot,
  RatesData,
  Settings,
  Vps,
  Provider,
  ProviderAccount,
  Payment,
  BalanceLedgerRow,
}
