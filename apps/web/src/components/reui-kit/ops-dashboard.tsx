import type { ReactNode } from 'react'
import { Skeleton } from '@cfdm/ui/components/skeleton'
import { PageHeader } from '@/components/page-header'
import { KpiStatGrid, type KpiStatCard } from './kpi-stat-grid'

export type OpsKpiCard = KpiStatCard

interface OpsDashboardProps {
  title?: string
  description?: string
  kpiCards: OpsKpiCard[]
  actions?: ReactNode
  heading?: ReactNode
  children: ReactNode
  isLoading?: boolean
}

const rootClassName =
  'text-foreground @container flex min-w-0 w-full flex-col gap-5'

function OpsDashboardSkeleton() {
  return (
    <div className={rootClassName}>
      <Skeleton className="h-10 w-80 max-w-full" />
      <Skeleton className="h-72 w-full" />
      <KpiStatGrid cards={[]} isLoading skeletonCount={4} />
      <div className="grid w-full gap-2 lg:grid-cols-2">
        <Skeleton className="h-64 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    </div>
  )
}

export function OpsDashboard({
  title = 'Панель управления',
  description = 'Обзор VPS, платежей, тарифов и синхронизации',
  kpiCards,
  actions,
  heading,
  children,
  isLoading = false,
}: OpsDashboardProps) {
  if (isLoading) {
    return <OpsDashboardSkeleton />
  }

  return (
    <div className={rootClassName}>
      <PageHeader title={title} description={description} actions={actions} />
      {heading}
      {children}

      <section aria-label="Ключевые метрики">
        <KpiStatGrid cards={kpiCards} />
      </section>
    </div>
  )
}
