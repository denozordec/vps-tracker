import { DataHint } from '@/components/data-hint'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import {
  PlusIcon,
  FolderIcon,
  ServerIcon,
  CpuIcon,
  HardDriveIcon,
  CoinsIcon,
  BarChart3Icon,
} from 'lucide-react'
import { toast } from 'sonner'

import { snapshotQueryOptions, ratesQueryOptions } from '@/queries/snapshot'
import { api, ApiError } from '@/lib/api-client'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import type { DataGridColumn } from '@/components/data-grid-types'
import { CrudListPage } from '@/components/crud-list-page'
import { RowActions } from '@/components/row-actions'
import { SectionHeading } from '@/components/section-heading'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import { ProjectBudgets } from '@/components/domain/project-budgets'
import '@/styles/projects.css'
import { ProjectColorDot } from '@/components/project-color-dot'
import { Button } from '@cfdm/ui/components/button'
import { ProjectEditSheet, projectFormDefaults } from '@/components/domain/project-edit-sheet'
import type { ProjectFormValues } from '@/lib/schemas'
import { formatCurrency, toIsoCurrency } from '@/lib/format'
import { useSpaceId } from '@/lib/space'
import {
  buildProjectRows,
  projectsOverview,
  type ProjectRow,
} from '@/lib/project-analytics'

export const Route = createFileRoute('/_auth/projects')({
  validateSearch: (search): { view?: 'budgets' } => search.view === 'budgets' ? { view: 'budgets' } : {},
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(snapshotQueryOptions()),
  component: ProjectsPage,
})

const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 })

function ProjectsPage() {
  const navigate = useNavigate()
  const { view } = Route.useSearch()
  const { spaceId } = useSpaceId()
  const queryClient = useQueryClient()
  const { data: snapshot, isLoading, isError, error, refetch } = useQuery(snapshotQueryOptions(spaceId))
  const budgetSpace = snapshot?.spaceId ?? spaceId ?? 'space-main'
  const settings = snapshot?.settings?.[0]
  const { data: ratesData = null } = useQuery(ratesQueryOptions(settings?.ratesUrl, spaceId))
  const [open, setOpen] = useState(false)
  const [formDefaults, setFormDefaults] = useState<ProjectFormValues>(projectFormDefaults())

  const analyticsCtx = useMemo(
    () => ({
      providers: snapshot?.providers ?? [],
      settings: snapshot?.settings ?? [],
      ratesData,
    }),
    [snapshot, ratesData],
  )

  const saveMut = useMutation({
    mutationFn: (values: ProjectFormValues) => {
      const color = values.color?.trim() || null
      const notes = values.notes?.trim() || null
      if (values.id) {
        return api.updateProject(values.id, {
          name: values.name.trim(),
          color,
          notes,
        })
      }
      return api.createProject({
        name: values.name.trim(),
        color,
        notes,
      })
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('Проект сохранён')
      setOpen(false)
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка'),
  })

  const delMut = useMutation({
    mutationFn: (id: string) => api.deleteProject(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('Проект удалён')
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка'),
  })

  const rows = useMemo(
    () => (snapshot ? buildProjectRows(snapshot, analyticsCtx) : []),
    [snapshot, analyticsCtx],
  )

  const overview = useMemo(
    () => (snapshot ? projectsOverview(snapshot, analyticsCtx) : null),
    [snapshot, analyticsCtx],
  )

  const baseCurrency = toIsoCurrency(settings?.baseCurrency || 'RUB')

  const openCreate = () => {
    setFormDefaults(projectFormDefaults())
    setOpen(true)
  }

  const openEdit = (row: ProjectRow) => {
    setFormDefaults(
      projectFormDefaults({
        id: row.id,
        name: row.name,
        color: row.color ?? '',
        notes: row.notes ?? '',
      }),
    )
    setOpen(true)
  }

  const columns: DataGridColumn<ProjectRow>[] = [
    {
      key: 'name',
      header: 'Проект',
      icon: FolderIcon,
      size: 252,
      cell: (row) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <ProjectColorDot color={row.color || 'var(--muted-foreground)'} />
          <div className="min-w-0">
            <Link to="/projects/$projectId" params={{ projectId: row.id }} onClick={e => e.stopPropagation()}
              className="block truncate font-semibold hover:underline">{row.name}</Link>
            {row.notes?.trim() && <DataHint tip={row.notes}><div className="truncate text-xs text-muted-foreground">{row.notes}</div></DataHint>}
          </div>
        </div>
      ),
    },
    {
      key: 'vps',
      header: 'Активные VPS',
      icon: ServerIcon,
      size: 136,
      sortValue: (row) => row.vpsActive,
      cell: (row) => <span className="project-active" data-active={row.vpsActive > 0}>
        {row.vpsActive} <span className="text-muted-foreground">из {row.vpsTotal}</span>
      </span>,
    },
    {
      key: 'resources',
      header: 'CPU и память',
      icon: CpuIcon,
      size: 144,
      className: 'tabular-nums',
      sortValue: (row) => row.vcpu,
      cell: (row) => <>{row.vcpu} vCPU <span className="text-muted-foreground">· {row.ramGb} ГБ</span></>,
    },
    {
      key: 'diskGb',
      header: 'Диск',
      icon: HardDriveIcon,
      size: 93,
      className: 'tabular-nums',
      cell: (row) => row.diskGb + ' ГБ',
    },
    {
      key: 'burn',
      header: 'Расход в месяц',
      icon: CoinsIcon,
      size: 185,
      headerClassName: 'text-right [&>div]:justify-end',
      className: 'text-right',
      sortValue: (row) => row.monthlyBurn,
      cell: (row) => {
        const total = overview?.monthlyBurnInProjects ?? 0
        const share = total > 0 ? row.monthlyBurn / total : 0
        return (
          <DataHint tip={row.name + ' · ' + percent.format(share) + ' от ' + formatCurrency(total, baseCurrency) + ' в месяц'}>
            <div className="project-spend" tabIndex={0}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                <span className="text-muted-foreground text-xs">{percent.format(share)}</span>
                <b className="ml-auto font-medium">{formatCurrency(row.monthlyBurn, baseCurrency)}</b>
              </div>
              <div aria-hidden><span style={{ width: share * 100 + '%', backgroundColor: row.color || 'var(--primary)' }} /></div>
            </div>
          </DataHint>
        )
      },
    },
    {
      key: 'actions',
      size: 48,
      header: '',
      sortable: false,
      enableHiding: false,
      className: 'w-12 text-right',
      cell: (row) => (
        <div onClick={(e) => e.stopPropagation()}>
          <RowActions
            onEdit={() => openEdit(row)}
            onDelete={() => {
              if (row.vpsTotal > 0) {
                toast.error(`Нельзя удалить: к проекту привязано ${row.vpsTotal} VPS`)
                return
              }
              delMut.mutate(row.id)
            }}
            deleteTitle="Удалить проект?"
            deleteDescription={`«${row.name}» будет удалён.`}
          />
        </div>
      ),
    },
  ]

  return (
    <CrudListPage
      title="Проекты"
      heading={
        <SectionHeading kind="projects" title={view === 'budgets' ? 'Бюджеты проектов' : 'Проекты'}
          meta={overview && <>
            <span>Проектов <b>{overview.projectCount}</b></span>
            <span>Активных VPS <b>{overview.activeInProjects} из {overview.vpsInProjects}</b></span>
            {overview.vpsUnassigned > 0 && <span>Без проекта <b>{overview.vpsUnassigned}</b></span>}
            <span>По тарифам в месяц <b>{formatCurrency(overview.monthlyBurnInProjects, baseCurrency)}</b></span>
          </>}
          tools={<CountedLineTabs listClassName="list-status-tabs"
            value={view ?? 'projects'}
            tabs={[{ id: 'projects', label: 'Проекты' }, { id: 'budgets', label: 'Бюджеты' }]}
            onValueChange={tab => void navigate({ to: '/projects', search: tab === 'budgets' ? { view: 'budgets' } : {} })}
          />}
        />
      }
      description="Группировка VPS, расходы и ресурсы по проектам"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" render={<Link to="/reports" />}>
            <BarChart3Icon data-icon="inline-start" />
            <span className="action-label">Отчёты</span>
          </Button>
          <Button onClick={openCreate}>
            <PlusIcon data-icon="inline-start" />
            <span className="action-label">Добавить проект</span>
          </Button>
        </div>
      }
      data={snapshot}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={() => refetch()}
      empty={rows.length === 0}
      emptyTitle="Проектов нет"
      emptyDescription="Создайте проект или назначьте его при редактировании VPS"
      emptyAction={
        <Button onClick={openCreate}>
          <PlusIcon data-icon="inline-start" />
          Создать проект
        </Button>
      }
      sheet={
        <ProjectEditSheet
          open={open}
          onOpenChange={setOpen}
          defaultValues={formDefaults}
          onSubmit={(values) => saveMut.mutate(values)}
          submitting={saveMut.isPending}
        />
      }
    >
      {() => view === 'budgets' ? (
        <ProjectBudgets key={[budgetSpace, baseCurrency].join(':')} projects={rows} spaceId={budgetSpace} currency={baseCurrency} />
      ) : (
        <ResourcePage<ProjectRow>
          inventory={{
            placeholder: 'Название или заметки',
            search: row => [row.name, row.notes],
            segments: [
              { label: 'С VPS', test: row => row.vpsTotal > 0 },
              { label: 'Без VPS', test: row => row.vpsTotal === 0 },
            ],
            facets: [
              { label: 'Проект', value: row => row.name },
              { label: 'Активные VPS', value: row => String(row.vpsActive) },
              { label: 'vCPU', value: row => String(row.vcpu) },
              { label: 'Память', value: row => row.ramGb + ' ГБ' },
            ],
          }}
          columns={columnDefFromDataGrid(columns)}
          data={rows}
          getRowId={(r) => r.id}
          onRowClick={(row) =>
            void navigate({
              to: '/projects/$projectId',
              params: { projectId: row.id },
            })
          }
        />
      )}
    </CrudListPage>
  )
}
