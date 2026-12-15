import {
  CircleIcon,
  DiamondIcon,
  FolderOpenIcon,
  PlusIcon,
  SquareIcon,
  StickyNoteIcon,
} from 'lucide-react'
import { Button } from '@cfdm/ui/components/button'
import { cn } from '@cfdm/ui/lib/utils'
import type { PaletteItem, ShapeKind } from './types'

const ITEMS: { item: PaletteItem; icon: typeof SquareIcon; title: string }[] = [
  {
    item: { kind: 'shape', shape: 'rect', label: 'Прямоугольник' },
    icon: SquareIcon,
    title: 'Прямоугольник',
  },
  {
    item: { kind: 'shape', shape: 'ellipse', label: 'Эллипс' },
    icon: CircleIcon,
    title: 'Эллипс',
  },
  {
    item: { kind: 'shape', shape: 'diamond', label: 'Ромб' },
    icon: DiamondIcon,
    title: 'Ромб',
  },
  {
    item: { kind: 'note', label: 'Заметка' },
    icon: StickyNoteIcon,
    title: 'Заметка',
  },
  {
    item: { kind: 'group', label: 'Группа' },
    icon: FolderOpenIcon,
    title: 'Группа',
  },
]

/** MIME used by React Flow drag-and-drop examples */
export const TOPOLOGY_DND_MIME = 'application/reactflow'

export function parsePaletteDrag(dataTransfer: DataTransfer): PaletteItem | null {
  const raw =
    dataTransfer.getData(TOPOLOGY_DND_MIME) ||
    dataTransfer.getData('text/plain')
  if (!raw) return null
  try {
    return JSON.parse(raw) as PaletteItem
  } catch {
    return null
  }
}

interface TopologyPaletteProps {
  className?: string
  onPickVps: () => void
  onPlaceItem?: (item: PaletteItem) => void
  disabled?: boolean
}

export function TopologyPalette({
  className,
  onPickVps,
  onPlaceItem,
  disabled,
}: TopologyPaletteProps) {
  return (
    <div
      role="group"
      aria-label="Добавить на схему"
      className={cn(
        'flex items-center gap-0.5 border border-border bg-card p-1',
        className,
      )}
    >
      <Button type="button" size="sm" onClick={onPickVps} disabled={disabled} aria-label="Добавить VPS" title="Добавить VPS или сервис">
        <PlusIcon /> VPS
      </Button>
      <div className="mx-1 h-4 w-px bg-border" />
      {ITEMS.map(({ item, icon: Icon, title }) => {
        return (
          <Button
            key={title}
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={disabled}
            aria-label={title}
            title={`${title} · Нажмите или перетащите на схему`}
            className="cursor-grab active:cursor-grabbing"
            draggable={!disabled}
            onDragStart={(e) => {
              const payload = JSON.stringify(item)
              e.dataTransfer.setData(TOPOLOGY_DND_MIME, payload)
              e.dataTransfer.setData('text/plain', payload)
              e.dataTransfer.effectAllowed = 'move'
            }}
            onClick={() => onPlaceItem?.(item)}
          >
            <Icon className="size-4" />
          </Button>
        )
      })}
    </div>
  )
}

export function shapeLabel(kind: ShapeKind): string {
  if (kind === 'ellipse') return 'Эллипс'
  if (kind === 'diamond') return 'Ромб'
  return 'Блок'
}
