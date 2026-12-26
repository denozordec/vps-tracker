import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { usePageCrumb } from '@/lib/page-crumb'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import {
  ArrowLeftIcon,
  BarChart3Icon,
  CalendarIcon,
  MapPinIcon,
  CircleDotIcon,
  CreditCardIcon,
  GlobeIcon,
  PencilIcon,
  ServerIcon,
  Trash2Icon,
  UserRoundIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { useInventorySection, ratesQueryOptions } from '@/queries/snapshot'
import { api, ApiError } from '@/lib/api-client'
import { PageShell } from '@/components/page-shell'
import { PageHeader } from '@/components/page-header'
import { QueryState } from '@/components/query-state'
import { SectionHeading } from '@/components/section-heading'
import { ServerIdentity, ServiceStatus, ServerTerm } from '@/components/domain/vps-inventory'
import { CountryFlag } from '@/components/country-flag'
import { dataGridCellStack, dataGridCellWithFlag } from '@/components/data-grid-cells'
import { ProjectColorDot } from '@/components/project-color-dot'
import '@/styles/vps-inventory.css'
import '@/styles/projects.css'
import { EmptyState } from '@/components/empty-state'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import { RowActions } from '@/components/row-actions'
import type { DataGridColumn } from '@/components/data-grid-types'
import { ProjectEditSheet, projectFormDefaults } from '@/components/domain/project-edit-sheet'
import type { ProjectFormValues } from '@/lib/schemas'
import { Button } from '@cfdm/ui/components/button'
import { useIsMobile } from '@cfdm/ui/hooks/use-mobile'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { providerByIdMap } from '@/lib/billmanager'
import { TableSkeleton } from '@/components/skeletons'
import {
  convertWithProviderRate,
  formatCurrency,
  effectiveVpsTariffCurrency,
  formatInProviderCurrency,
  tariffTypeLabel,
  vpsTariffComparableDailyRate,
  vpsTariffRateAmount,
} from '@/lib/format'
import { useEstimates } from '@/queries/planning'
import { paidUntilDates } from '@/lib/paid-until'
import {
  findProject,
  latestPaymentDate,
  paymentsForVpsIds,
  projectVpsList,
  sumVpsMonthlyBurn,
  sumVpsResources,
} from '@/lib/project-analytics'
import type { Vps } from '@/types/entities'

export const Route = createFileRoute('/_auth/projects_/$projectId')({
  component: ProjectDetailPage,
})

function formatDisplayDate(value: string | Date): string {
  const d = value instanceof Date ? value : new Date(value)
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString('ru-RU')
}

function ProjectDetailPage() {
  const compactHeader = useIsMobile(900)
  const { projectId } = Route.useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { data: snapshot, sectionData: payments, isLoading, isError, error, refetch } = useInventorySection('paymentDates')
  const settings = snapshot?.settings?.[0]
  const { data: ratesData = null } = useQuery(ratesQueryOptions(settings?.ratesUrl))
  const { today, estimates } = useEstimates()
  const dates = useMemo(() => snapshot && paidUntilDates({ ...snapshot, rates: ratesData, now: today, estimates }),
    [snapshot, ratesData, today, estimates])
  const [editOpen, setEditOpen] = useState(false)

  const project = snapshot ? findProject(snapshot, projectId) : undefined
  usePageCrumb(project?.name)
  const projectVps = useMemo(
    () => (snapshot ? projectVpsList(snapshot, projectId) : []),
    [snapshot, projectId],
  )
  const activeVps = useMemo(
    () => projectVps.filter((v) => v.status === 'active'),
    [projectVps],
  )

  const analyticsCtx = useMemo(
    () => ({
      providers: snapshot?.providers ?? [],
      settings: snapshot?.settings ?? [],
      ratesData,
    }),
    [snapshot, ratesData],
  )

  const resources = useMemo(() => sumVpsResources(activeVps), [activeVps])
  const monthlyBurn = useMemo(
    () => sumVpsMonthlyBurn(activeVps, analyticsCtx),
    [activeVps, analyticsCtx],
  )

  const lastPaymentDate = useMemo(() => {
    if (!payments) return null
    const ids = new Set(projectVps.map((v) => v.id))
    return latestPaymentDate(paymentsForVpsIds(payments, ids))
  }, [payments, projectVps])

  const baseCurrency = (settings?.baseCurrency ?? 'RUB').toUpperCase()

  const saveMut = useMutation({
    mutationFn: (values: ProjectFormValues) => {
      const color = values.color?.trim() || null
      const notes = values.notes?.trim() || null
      return api.updateProject(values.id!, {
        name: values.name.trim(),
        color,
        notes,
      })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('Проект сохранён')
      setEditOpen(false)
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка'),
  })

  const delMut = useMutation({
    mutationFn: () => api.deleteProject(projectId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('Проект удалён')
      void navigate({ to: '/projects' })
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка'),
  })

  const providers = providerByIdMap(snapshot?.providers ?? [])
  const accounts = new Map(snapshot?.providerAccounts.map(a => [a.id, a.name]))
  const host = (v: Vps) => providers.get(v.providerId)?.name || '—'
  const columns: DataGridColumn<Vps>[] = [
    {
      key: 'ip', header: 'Сервер', icon: GlobeIcon, size: 195,
      sortValue: (v) => v.dns || v.ip || '',
      cell: (v) => <ServerIdentity vps={v} />,
    },
    {
      key: 'status', header: 'Статус', icon: CircleDotIcon, size: 122,
      cell: (v) => <ServiceStatus vps={v} showHealth />,
    },
    {
      key: 'account', header: 'Хостер', icon: UserRoundIcon, size: 154,
      sortValue: host,
      cell: v => dataGridCellStack(host(v), accounts.get(v.providerAccountId), 'gap-0.5'),
    },
    {
      key: 'location', header: 'Размещение', icon: MapPinIcon, size: 145,
      sortValue: (v) => v.city || v.country || '',
      cell: (v) => dataGridCellWithFlag(
        <CountryFlag country={v.country} />, v.city || v.country || '—', v.datacenter || (v.city && v.country),
      ),
    },
    {
      key: 'tariff', header: 'Тариф', icon: CreditCardIcon, size: 118,
      headerClassName: 'text-right [&>div]:justify-end',
      className: 'text-right',
      sortingFn: 'basic',
      sortValue: v => {
        const provider = providers.get(v.providerId)
        return convertWithProviderRate(vpsTariffComparableDailyRate(v), effectiveVpsTariffCurrency(v, provider),
          provider, snapshot?.settings ?? null, ratesData).value
      },
      cell: (v) => {
        const provider = providers.get(v.providerId)
        const currency = effectiveVpsTariffCurrency(v, provider)
        return dataGridCellStack(
          formatInProviderCurrency(vpsTariffRateAmount(v), currency, provider, snapshot?.settings ?? null, ratesData),
          v.tariffType === 'daily' ? 'за сутки' : 'в месяц', 'gap-0.5 tabular-nums',
        )
      },
    },
    {
      key: 'paidUntil', header: 'Срок оплаты', icon: CalendarIcon, size: 126,
      sortValue: (v) => dates?.get(v.id)?.getTime() ?? 0,
      cell: (v) => <ServerTerm date={dates?.get(v.id)} daily={v.tariffType === 'daily'} />,
    },
    {
      key: 'actions', header: '', sortable: false, enableHiding: false, size: 48, className: 'w-12 text-right',
      cell: v => (
        <RowActions
          extra={[{
            label: 'Открыть VPS', icon: ServerIcon,
            onSelect: () => void navigate({ to: '/vps/$vpsId', params: { vpsId: v.id } }),
          }]}
          onEdit={v.access === 'shared' && v.grantPermission !== 'write' ? undefined
            : () => void navigate({ to: '/vps', search: { edit: v.id } })}
        />
      ),
    },
  ]

  return (
    <PageShell>
      <PageHeader
        title={project?.name ?? 'Проект'}
        description={
          project?.notes?.trim()
            ? project.notes.length > 120
              ? `${project.notes.slice(0, 120)}…`
              : project.notes
            : 'Карточка проекта'
        }
        actions={
          !project ? null : compactHeader ? (
            <RowActions
              extra={[
                { label: 'К списку проектов', icon: ArrowLeftIcon, onSelect: () => void navigate({ to: '/projects' }) },
                { label: 'Отчёт', icon: BarChart3Icon, onSelect: () => void navigate({ to: '/reports', search: { project: project.name } }) },
                { label: 'VPS проекта', icon: ServerIcon, onSelect: () => void navigate({ to: '/vps', search: { project: project.name } }) },
              ]}
              onEdit={() => setEditOpen(true)}
              deleteTitle="Удалить проект?"
              deleteDescription={`«${project.name}» будет удалён без возможности восстановления.`}
              onDelete={projectVps.length || delMut.isPending ? undefined : () => delMut.mutate()}
            />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" render={<Link to="/projects" />}>
                <ArrowLeftIcon data-icon="inline-start" />
                К списку
              </Button>
              <Button
                variant="outline"
                render={
                  <Link to="/reports" search={{ project: project.name }} />
                }
              >
                <BarChart3Icon data-icon="inline-start" />
                Отчёт
              </Button>
              <Button
                variant="outline"
                render={
                  <Link to="/vps" search={{ project: project.name }} />
                }
              >
                <ServerIcon data-icon="inline-start" />
                VPS
              </Button>
              <Button variant="outline" onClick={() => setEditOpen(true)}>
                <PencilIcon data-icon="inline-start" />
                Изменить
              </Button>
              {projectVps.length > 0 ? (
                <Button
                  variant="outline"
                  onClick={() =>
                    toast.error(`Нельзя удалить: к проекту привязано ${projectVps.length} VPS`)
                  }
                >
                  <Trash2Icon data-icon="inline-start" />
                  Удалить
                </Button>
              ) : (
                <ConfirmDialog
                  title="Удалить проект?"
                  description={`«${project.name}» будет удалён без возможности восстановления.`}
                  confirmLabel="Удалить"
                  destructive
                  onConfirm={() => delMut.mutate()}
                  trigger={
                    <Button variant="outline" disabled={delMut.isPending}>
                      <Trash2Icon data-icon="inline-start" />
                      Удалить
                    </Button>
                  }
                />
              )}
            </div>
          )
        }
      />
      <QueryState
        data={snapshot}
        isLoading={isLoading}
        isError={isError}
        error={error}
        onRetry={() => refetch()}
        skeleton={<TableSkeleton />}
      >
        {() =>
          !project ? (
            <EmptyState
              title="Проект не найден"
              description="Возможно, он был удалён"
              action={
                <Button variant="outline" render={<Link to="/projects" />}>
                  К списку проектов
                </Button>
              }
            />
          ) : (
            <div className="flex flex-col gap-4">
              <SectionHeading kind="projects" title={project.name} meta={<>
                <span><ProjectColorDot color={project.color} /> Активных VPS <b>{activeVps.length} из {projectVps.length}</b></span>
                <span>Последний платёж <b>{lastPaymentDate ? formatDisplayDate(lastPaymentDate) : '—'}</b></span>
              </>} tools={<div className="project-rate">
                <b>{formatCurrency(monthlyBurn, baseCurrency)}</b> в месяц
              </div>} />
              <div className="project-details">
                {project.notes?.trim() && <p>{project.notes}</p>}
                <div>
                  <span>Ресурсы активных VPS</span>
                  <b>{resources.vcpu} vCPU</b>
                  <b>{resources.ramGb} ГБ ОЗУ</b>
                  <b>{resources.diskGb} ГБ диска</b>
                </div>
              </div>
              <ResourcePage<Vps>
                key={projectId}
                inventory={{
                  placeholder: 'IP, DNS, хостер или город',
                  search: v => [v.ip, v.dns, v.ipv6, ...(v.additionalIps ?? []), v.purpose, host(v),
                    accounts.get(v.providerAccountId), v.country, v.city, v.datacenter],
                  segments: [
                    { label: 'Активные', test: v => v.status === 'active' },
                    { label: 'На паузе', test: v => v.status === 'paused' },
                    { label: 'Архив', test: v => v.status === 'archived' },
                  ],
                  facets: [
                    { label: 'Хостер', value: host },
                    { label: 'Аккаунт', value: v => accounts.get(v.providerAccountId) || '—' },
                    { label: 'Страна', value: v => v.country || '—' },
                    { label: 'Город', value: v => v.city || '—' },
                    { label: 'Тариф', value: v => tariffTypeLabel(v.tariffType) },
                  ],
                }}
                columns={columnDefFromDataGrid(columns)}
                data={projectVps}
                getRowId={(v) => v.id}
                emptyTitle="VPS не назначены"
                emptyDescription="Назначьте проект при редактировании VPS"
              />
              <ProjectEditSheet
                open={editOpen}
                onOpenChange={setEditOpen}
                defaultValues={projectFormDefaults({
                  id: project.id,
                  name: project.name,
                  color: project.color ?? '',
                  notes: project.notes ?? '',
                })}
                onSubmit={(values) => saveMut.mutate(values)}
                submitting={saveMut.isPending}
              />
            </div>
          )
        }
      </QueryState>
    </PageShell>
  )
}
