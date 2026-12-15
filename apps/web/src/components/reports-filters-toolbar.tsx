import { ChevronDownIcon, FolderKanbanIcon } from 'lucide-react'

import { Button } from '@cfdm/ui/components/button'
import { Checkbox } from '@cfdm/ui/components/checkbox'
import { Label } from '@cfdm/ui/components/label'
import { Popover, PopoverContent, PopoverTrigger } from '@cfdm/ui/components/popover'
import { ToggleGroup, ToggleGroupItem } from '@cfdm/ui/components/toggle-group'
import {
  FilterActiveChips,
  FilterResetButton,
  FilterResultsCount,
} from '@/components/list-filters-bar'
import { NO_PROJECT_KEY, type ReportsPeriod, periodLabel } from '@/lib/project-analytics'
import type { ServerProject } from '@/types/entities'

export interface ReportsFiltersState {
  projectKeys: string[]
  period: ReportsPeriod
}

export function buildDefaultReportsFilters(): ReportsFiltersState {
  return { projectKeys: [], period: '3m' }
}

export function hasActiveReportsFilters(filters: ReportsFiltersState): boolean {
  return filters.projectKeys.length > 0 || filters.period !== buildDefaultReportsFilters().period
}

function projectLabel(key: string, projects: ServerProject[]): string {
  if (key === NO_PROJECT_KEY) return 'Без проекта'
  return projects.find((p) => p.id === key)?.name ?? key
}

interface ReportsFiltersToolbarProps {
  filters: ReportsFiltersState
  onChange: (next: ReportsFiltersState) => void
  projects: ServerProject[]
  shownVps: number
  totalVps: number
}

export function ReportsFiltersToolbar({
  filters,
  onChange,
  projects,
  shownVps,
  totalVps,
}: ReportsFiltersToolbarProps) {
  const toggleProjectKey = (key: string) => {
    const set = new Set(filters.projectKeys)
    if (set.has(key)) set.delete(key)
    else set.add(key)
    onChange({ ...filters, projectKeys: [...set] })
  }

  const projectButtonLabel =
    filters.projectKeys.length === 0
      ? 'Все проекты'
      : `Проекты (${filters.projectKeys.length})`

  return (
    <div className="report-filters flex max-w-full flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Popover>
          <PopoverTrigger
            render={
              <Button variant="outline" size="sm">
                <FolderKanbanIcon data-icon="inline-start" />
                {projectButtonLabel}
                <ChevronDownIcon data-icon="inline-end" aria-hidden />
              </Button>
            }
          />
          <PopoverContent className="w-72 p-3" align="end">
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium">Проекты</p>
              <div className="flex flex-col gap-2 max-h-56 overflow-y-auto">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="reports-project-none"
                    checked={filters.projectKeys.includes(NO_PROJECT_KEY)}
                    onCheckedChange={() => toggleProjectKey(NO_PROJECT_KEY)}
                  />
                  <Label htmlFor="reports-project-none" className="font-normal">
                    Без проекта
                  </Label>
                </div>
                {projects.map((p) => (
                  <div key={p.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`reports-project-${p.id}`}
                      checked={filters.projectKeys.includes(p.id)}
                      onCheckedChange={() => toggleProjectKey(p.id)}
                    />
                    <Label htmlFor={`reports-project-${p.id}`} className="flex items-center gap-2 font-normal">
                      {p.color ? (
                        <span
                          className="size-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: p.color }}
                        />
                      ) : null}
                      {p.name}
                    </Label>
                  </div>
                ))}
              </div>
            </div>
          </PopoverContent>
        </Popover>
      </div>
      <ToggleGroup
        className="list-status-tabs finance-period"
        spacing={1}
        size="sm"
        aria-label="Период отчёта"
        value={[filters.period]}
        onValueChange={([value]) => {
          if (value) onChange({ ...filters, period: value as ReportsPeriod })
        }}
      >
        {(['3m', '6m', '12m', 'all'] as const).map(period => (
          <ToggleGroupItem key={period} value={period} aria-label={periodLabel(period)}>
            {period === 'all' ? 'Всё время' : period.slice(0, -1) + ' мес.'}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {hasActiveReportsFilters(filters) && (
        <div className="report-selection flex flex-wrap items-center gap-2">
          {filters.projectKeys.length > 0 && <FilterActiveChips chips={[{
            id: 'projects',
            label: filters.projectKeys.map(k => projectLabel(k, projects)).join(', '),
            onRemove: () => onChange({ ...filters, projectKeys: [] }),
          }]} />}
          {shownVps !== totalVps && <FilterResultsCount shown={shownVps} total={totalVps} suffix="VPS" />}
          <FilterResetButton visible={shownVps > 0} onClick={() => onChange(buildDefaultReportsFilters())} />
        </div>
      )}
    </div>
  )
}
