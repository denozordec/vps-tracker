import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

import { CalendarIcon, FolderIcon, RotateCcwIcon, UserPlusIcon, UserRoundIcon, ShieldIcon, Trash2Icon } from 'lucide-react'
import { Avatar, AvatarFallback } from '@cfdm/ui/components/avatar'
import { Badge } from '@/components/reui/badge'
import { SectionHeading } from '@/components/section-heading'
import { dataGridCellStack } from '@/components/data-grid-cells'
import '@/styles/operations.css'
import { Button } from '@cfdm/ui/components/button'
import { Label } from '@cfdm/ui/components/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@cfdm/ui/components/select'

import { AutoCompleteInput, type AutoCompleteOption } from '@/components/auto-complete-input'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { PageHeader } from '@/components/page-header'
import { PageShell } from '@/components/page-shell'
import { RowActions } from '@/components/row-actions'
import { SettingsCard } from '@/components/reui-kit/settings-card'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import type { DataGridColumn } from '@/components/data-grid-types'
import { api } from '@/lib/api-client'
import { useSpaceId, type SpaceDto } from '@/lib/space'
import {
  deletedSpacesQueryOptions,
  spacesKeys,
  spacesQueryOptions,
  snapshotKeys,
} from '@/queries/snapshot'

export const Route = createFileRoute('/_auth/spaces')({
  component: SpacesPage,
})

type MemberRow = {
  spaceId: string
  userId: string
  role: string
  createdAt: string
}

type PortalUser = { id: string; email: string; name: string }

const roleLabels: Record<string, string> = {
  owner: 'Владелец', admin: 'Администратор', member: 'Участник', viewer: 'Наблюдатель',
}

const memberRole = (m: MemberRow) => roleLabels[m.role] ?? m.role
const canManage = (role: string) => role === 'owner' || role === 'admin'

function PortalUserInput({ id, value, userId, onChange }: {
  id: string
  value: string
  userId: string
  onChange: (value: string, userId: string) => void
}) {
  const [options, setOptions] = useState<AutoCompleteOption[]>([])
  const query = userId ? '' : value.trim()
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(async () => {
      const users = await api.searchPortalUsers(query).catch(() => [])
      if (!cancelled) setOptions(users.map(u => ({ value: u.id, label: `${u.name} · ${u.email}` })))
    }, query ? 250 : 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query])

  return (
    <AutoCompleteInput
      id={id}
      value={value}
      onChange={input => {
        const match = options.find(o => o.value === input || o.label === input)
        onChange(match?.label ?? input, match?.value ?? '')
      }}
      options={options}
      placeholder="Имя или email…"
      emptyText="Пользователи не найдены"
    />
  )
}

function SpacesPage() {
  const qc = useQueryClient()
  const { spaceId } = useSpaceId()
  const { data: spaces = [] } = useQuery(spacesQueryOptions())
  const trashQuery = useQuery(deletedSpacesQueryOptions())
  const trash = trashQuery.data ?? []
  const current = spaces.find((s) => s.id === spaceId) ?? spaces[0]
  const currentId = current?.id ?? ''
  const myRole = current?.role ?? 'viewer'
  const canAdmin = canManage(myRole)

  const membersQuery = useQuery({
    queryKey: spacesKeys.members(currentId),
    queryFn: () => api.fetchSpaceMembers(currentId),
    enabled: Boolean(currentId),
  })

  const [userQuery, setUserQuery] = useState('')
  const [selectedUserId, setSelectedUserId] = useState('')
  const [role, setRole] = useState('member')
  const [membersById, setMembersById] = useState<Record<string, PortalUser>>({})
  const [transferUserId, setTransferUserId] = useState('')
  const [transferQuery, setTransferQuery] = useState('')

  // Resolve names for current members (search by userId)
  useEffect(() => {
    const members = membersQuery.data
    if (!members?.length) return
    let cancelled = false
    void (async () => {
      const next: Record<string, PortalUser> = {}
      await Promise.all(
        members.map(async (m) => {
          try {
            const found = await api.searchPortalUsers(m.userId)
            const user = found.find(x => x.id === m.userId)
            if (user) next[m.userId] = user
          } catch {
            /* ignore */
          }
        }),
      )
      if (!cancelled) setMembersById(next)
    })()
    return () => {
      cancelled = true
    }
  }, [membersQuery.data])

  const addMutation = useMutation({
    mutationFn: () =>
      api.addSpaceMember(currentId, { userId: selectedUserId.trim(), role }),
    onSuccess: async () => {
      setSelectedUserId('')
      setUserQuery('')
      toast.success('Участник добавлен')
      await qc.invalidateQueries({ queryKey: spacesKeys.members(currentId) })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const removeMutation = useMutation({
    mutationFn: (uid: string) => api.removeSpaceMember(currentId, uid),
    onSuccess: async () => {
      toast.success('Доступ отозван')
      await qc.invalidateQueries({ queryKey: spacesKeys.members(currentId) })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const transferMutation = useMutation({
    mutationFn: () => api.transferSpaceOwnership(currentId, transferUserId.trim()),
    onSuccess: async () => {
      setTransferUserId('')
      setTransferQuery('')
      toast.success('Владение передано')
      await qc.invalidateQueries({ queryKey: spacesKeys.all })
      await qc.invalidateQueries({ queryKey: spacesKeys.members(currentId) })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const restoreMutation = useMutation({
    mutationFn: (id: string) => api.restoreSpace(id),
    onSuccess: async () => {
      toast.success('Пространство восстановлено')
      await qc.invalidateQueries({ queryKey: spacesKeys.all })
      await qc.invalidateQueries({ queryKey: spacesKeys.deleted })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const purgeMutation = useMutation({
    mutationFn: (id: string) => api.purgeSpace(id),
    onSuccess: async () => {
      toast.success('Пространство удалено навсегда')
      await qc.invalidateQueries({ queryKey: spacesKeys.deleted })
      await qc.invalidateQueries({ queryKey: snapshotKeys.all })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const memberColumns: DataGridColumn<MemberRow>[] = useMemo(
    () => [
      {
        key: 'user', header: 'Пользователь', icon: UserRoundIcon, size: 290,
        enableHiding: false,
        sortValue: m => membersById[m.userId]?.name || m.userId,
        cell: m => {
          const user = membersById[m.userId]
          const name = user?.name || m.userId
          return (
            <div className="flex min-w-0 items-center gap-2.5">
              <Avatar aria-hidden>
                <AvatarFallback>{name.trim().split(/\s+/).slice(0, 2).map(s => s[0]).join('').toUpperCase()}</AvatarFallback>
              </Avatar>
              {dataGridCellStack(name, user?.email, 'gap-0.5')}
            </div>
          )
        },
      },
      {
        key: 'role', header: 'Роль', icon: ShieldIcon, size: 166,
        sortValue: memberRole,
        cell: m => <Badge radius="full" variant={canManage(m.role) ? 'secondary' : 'outline'}>{memberRole(m)}</Badge>,
      },
      {
        key: 'actions',
        header: '',
        size: 48,
        enableHiding: false,
        className: 'w-12 text-right',
        cell: (m) =>
          canAdmin && m.role !== 'owner' ? (
            <RowActions
              deleteTitle="Отозвать доступ?"
              deleteDescription={`${membersById[m.userId]?.name || m.userId} потеряет доступ к этому пространству.`}
              deleteLabel="Отозвать доступ"
              onDelete={removeMutation.isPending ? undefined : () => removeMutation.mutate(m.userId)}
            />
          ) : null,
      },
    ],
    [canAdmin, removeMutation, membersById],
  )

  const trashColumns: DataGridColumn<SpaceDto>[] = useMemo(
    () => [
      { key: 'name', header: 'Название', icon: FolderIcon, size: 260, enableHiding: false, cell: s => s.name },
      {
        key: 'deletedAt',
        header: 'Удалено',
        icon: CalendarIcon,
        size: 200,
        sortValue: s => s.deletedAt ?? '',
        cell: (s) => (
          <span className="text-muted-foreground tabular-nums">
            {s.deletedAt ? new Date(s.deletedAt).toLocaleString('ru-RU') : '—'}
          </span>
        ),
      },
      {
        key: 'actions',
        header: '',
        size: 48,
        enableHiding: false,
        className: 'w-12 text-right',
        cell: (s) => (
          <RowActions
            extra={[{
              label: 'Восстановить',
              icon: RotateCcwIcon,
              onSelect: () => restoreMutation.mutate(s.id),
              disabled: restoreMutation.isPending,
            }]}
            deleteTitle="Удалить навсегда?"
            deleteDescription={`Все данные пространства «${s.name}» будут уничтожены безвозвратно.`}
            deleteLabel="Удалить навсегда"
            onDelete={purgeMutation.isPending ? undefined : () => purgeMutation.mutate(s.id)}
          />
        ),
      },
    ],
    [purgeMutation, restoreMutation],
  )

  const addMemberForm = canAdmin ? (
    <div className="space-invite">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <Label htmlFor="space-invite-user">Пригласить пользователя</Label>
        <PortalUserInput id="space-invite-user" value={userQuery} userId={selectedUserId}
          onChange={(value, id) => {
            setUserQuery(value)
            setSelectedUserId(id)
          }} />
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <Label htmlFor="space-invite-role">Роль</Label>
        <Select value={role} onValueChange={(v) => setRole(v ?? 'member')}>
          <SelectTrigger id="space-invite-role" className="w-full">
            <SelectValue>{roleLabels[role]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {['admin', 'member', 'viewer'].map(key => (
              <SelectItem key={key} value={key}>{roleLabels[key]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Button
        disabled={!selectedUserId.trim() || addMutation.isPending}
        onClick={() => addMutation.mutate()}
      >
        <UserPlusIcon data-icon="inline-start" />Добавить
      </Button>
    </div>
  ) : null

  return (
    <PageShell>
      <PageHeader
        title="Пространство"
        description={
          current
            ? `${current.name} (${current.kind === 'main' ? 'основное' : 'личное'})`
            : 'Участники и доступ'
        }
      />

      <SectionHeading kind="spaces" title={current?.name || 'Пространство'} meta={current && <>
        <span>{current.kind === 'main' ? 'Основное пространство' : 'Личное пространство'}</span>
        {membersQuery.data && <span>Участников <b>{membersQuery.data.length}</b></span>}
        <span>Ваша роль <b>{roleLabels[myRole] ?? myRole}</b></span>
      </>} />

      <ResourcePage<MemberRow>
        key={currentId}
        className="ops-list space-members"
        title="Участники"
        description="Доступ к текущему пространству"
        inventory={{
          placeholder: 'Имя, email, роль…',
          search: m => [membersById[m.userId]?.name, membersById[m.userId]?.email, m.userId, memberRole(m)],
          segments: [{ label: 'С правом управления', test: m => canManage(m.role) }],
          facets: [{ label: 'Роль', value: memberRole }],
        }}
        columns={columnDefFromDataGrid(memberColumns)}
        data={membersQuery.data ?? []}
        getRowId={(m) => `${m.spaceId}-${m.userId}`}
        isLoading={membersQuery.isLoading}
        isError={membersQuery.isError}
        error={membersQuery.error}
        onRetry={() => void membersQuery.refetch()}
        toolbarExtra={addMemberForm}
        emptyTitle="Нет участников"
        emptyDescription="Добавьте пользователя по имени или email"
      />

      <div className="space-settings">
        {myRole === 'owner' && (
          <SettingsCard title="Передача владения" description="Новый владелец получит полный доступ к пространству.">
            <div className="space-transfer">
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <Label htmlFor="space-owner">Новый владелец</Label>
                <PortalUserInput id="space-owner" value={transferQuery} userId={transferUserId}
                  onChange={(value, id) => {
                    setTransferQuery(value)
                    setTransferUserId(id)
                  }} />
              </div>
              <ConfirmDialog
                title="Передать владение?"
                description={`${transferQuery} получит полный контроль. Вы станете администратором.`}
                confirmLabel="Передать"
                onConfirm={() => transferMutation.mutate()}
                trigger={
                  <Button type="button" variant="outline" disabled={!transferUserId.trim() || transferMutation.isPending}>
                    Передать владение
                  </Button>
                }
              />
            </div>
          </SettingsCard>
        )}

        {trashQuery.data && trash.length === 0 ? (
          <SettingsCard title="Корзина" description="Здесь можно восстановить пространство или удалить его навсегда.">
            <div className="flex items-center justify-center gap-2 px-4 py-8 text-[13px] text-muted-foreground">
              <Trash2Icon aria-hidden className="size-4" />Корзина пуста
            </div>
          </SettingsCard>
        ) : (
          <ResourcePage<SpaceDto>
            className="ops-list"
            title="Корзина"
            description="Удалённые пространства можно восстановить или удалить навсегда"
            inventory={{
              placeholder: 'Пространство, дата удаления…',
              search: s => [s.name, s.slug, s.deletedAt && new Date(s.deletedAt).toLocaleString('ru-RU')],
              facets: [
                { label: 'Тип пространства', value: s => s.kind === 'main' ? 'Основное' : 'Личное' },
                { label: 'Дата удаления', value: s => s.deletedAt ? new Date(s.deletedAt).toLocaleDateString('ru-RU') : 'Нет даты' },
              ],
            }}
            columns={columnDefFromDataGrid(trashColumns)}
            data={trash}
            getRowId={(s) => s.id}
            isLoading={trashQuery.isLoading}
            isError={trashQuery.isError}
            error={trashQuery.error}
            onRetry={() => void trashQuery.refetch()}
          />
        )}
      </div>
    </PageShell>
  )
}
