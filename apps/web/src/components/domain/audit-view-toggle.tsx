import { HistoryIcon, TableIcon } from 'lucide-react'

import { ToggleGroup, ToggleGroupItem } from '@cfdm/ui/components/toggle-group'

export type AuditViewMode = 'timeline' | 'table'

interface AuditViewToggleProps {
  view: AuditViewMode
  onViewChange: (view: AuditViewMode) => void
}

export function AuditViewToggle({ view, onViewChange }: AuditViewToggleProps) {
  return (
    <ToggleGroup
      className="list-status-tabs"
      size="sm"
      spacing={1}
      value={[view]}
      onValueChange={(next) => {
        const selected = next[0]
        if (selected === 'timeline' || selected === 'table') onViewChange(selected)
      }}
      aria-label="Вид журнала"
    >
      <ToggleGroupItem value="timeline" aria-label="Лента">
        <HistoryIcon data-icon="inline-start" />
        <span className="action-label">Лента</span>
      </ToggleGroupItem>
      <ToggleGroupItem value="table" aria-label="Таблица">
        <TableIcon data-icon="inline-start" />
        <span className="action-label">Таблица</span>
      </ToggleGroupItem>
    </ToggleGroup>
  )
}
