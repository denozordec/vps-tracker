import {
  cloneElement,
  isValidElement,
  useState,
  useMemo,
  useEffect,
  type ReactElement,
  type ReactNode,
} from 'react'
import {
  useTable,
  flexRender,
  type ColumnDef,
  type SortingState,
  type RowSelectionState,
  type ColumnVisibilityState,
  type ExpandedState,
  type OnChangeFn,
  type PaginationState,
} from '@tanstack/react-table'
import { XIcon } from 'lucide-react'

import { Button } from '@cfdm/ui/components/button'
import { cn } from '@cfdm/ui/lib/utils'
import {
  DataGrid,
  DataGridContainer,
  dataGridFeatures,
  type DataGridFeatures,
  type DataGridTableInstance,
} from '@/components/reui/data-grid/data-grid'
import {
  DataGridTable,
  DataGridTableRowExpand,
  DataGridTableRowSelect,
  DataGridTableRowSelectAll,
} from '@/components/reui/data-grid/data-grid-table'
import { DataGridTableVirtual } from '@/components/reui/data-grid/data-grid-table-virtual'
import { DataGridScrollArea } from '@/components/reui/data-grid/data-grid-scroll-area'
import { DataGridPagination } from '@/components/reui/data-grid/data-grid-pagination'
import { DataGridColumnHeader } from '@/components/reui/data-grid/data-grid-column-header'
import { GridTools } from '@/components/list-filters-bar'
import { InventoryView, useInventory, type InventoryOptions } from './inventory'
import { EmptyState } from '@/components/empty-state'
import type { DataGridColumn } from '@/components/data-grid-types'
import {
  Frame,
  FrameDescription,
  FrameFooter,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from '@/components/reui/frame'

export type DataGridColumnDef<TData extends object> = ColumnDef<
  DataGridFeatures,
  TData
>

const PAGINATION_LABELS = {
  rowsPerPageLabel: 'Строк на странице',
  info: '{from}–{to} из {count}',
  previousPageLabel: 'Предыдущая страница',
  nextPageLabel: 'Следующая страница',
} as const

function resolveHeaderTitle(header: ReactNode, headerTitle?: string): string {
  if (headerTitle) return headerTitle
  if (typeof header === 'string') return header
  return ''
}

function loadStoredColumnVisibility(key: string): ColumnVisibilityState | undefined {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return undefined
    return JSON.parse(raw) as ColumnVisibilityState
  } catch {
    return undefined
  }
}

export { loadStoredColumnVisibility }

export interface DataGridColumnVisibilityOption {
  id: string
  label: string
}

export function dataGridColumnVisibilityOptions<T>(
  cols: DataGridColumn<T>[],
): DataGridColumnVisibilityOption[] {
  return cols
    .filter((c) => c.enableHiding !== false)
    .map((c) => ({
      id: c.key,
      label: c.headerTitle ?? (typeof c.header === 'string' ? c.header : c.key),
    }))
}

/** v9 primitive defaults: headerBackground false, width fixed. Docs: https://reui.io/docs/components/base/data-grid */
export function kitDataGridTableLayout(opts: {
  dense?: boolean
  width?: 'fixed' | 'auto'
  columnsPinnable?: boolean
  columnsVisibility?: boolean
} = {}) {
  return {
    dense: opts.dense ?? true,
    // MikrotikManager v2 / макет `gh` + `rowv`: подложка у шапки, строки без зебры, разделитель.
    stripped: false,
    rowBorder: true,
    headerSticky: true,
    headerBackground: true,
    headerBorder: true,
    width: opts.width ?? ('fixed' as const),
    columnsVisibility: opts.columnsVisibility ?? false,
    columnsResizable: false,
    columnsPinnable: opts.columnsPinnable ?? false,
    columnsMovable: false,
    rowsDraggable: false,
    rowsPinnable: false,
  }
}

function applyColumnPinControls<T extends object>(
  columns: DataGridColumnDef<T>[],
  columnPinControls: boolean,
): DataGridColumnDef<T>[] {
  return columns.map((col) => {
    const origHeader = col.header
    if (typeof origHeader !== 'function') return col
    return {
      ...col,
      header: (ctx) => {
        const node = origHeader(ctx)
        if (isValidElement(node) && node.type === DataGridColumnHeader) {
          return cloneElement(node as ReactElement<{ pinnable?: boolean }>, {
            pinnable: columnPinControls,
          })
        }
        return node
      },
    } as DataGridColumnDef<T>
  })
}

export interface FrameDataGridProps<TData extends object> {
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  /** Поиск / фильтры страницы — в шапке рамки рядом с заголовком (раскладка MikrotikManager v2). */
  toolbar?: ReactNode
  inventory?: InventoryOptions<TData>
  columns: DataGridColumnDef<TData>[]
  data: TData[]
  /** Ключ строки — функция, возвращающая уникальный id. */
  rowId?: (row: TData, index: number) => string
  emptyTitle?: string
  emptyDescription?: string
  emptyAction?: ReactNode
  onRowClick?: (row: TData) => void
  /** Включить пагинацию. По умолчанию true. */
  pagination?: boolean
  /** Для обновляемых списков сбрасываем страницу только при смене фильтров. */
  pageResetKey?: string
  server?: {
    rowCount: number
    pagination: PaginationState
    sorting: SortingState
    onPaginationChange: OnChangeFn<PaginationState>
    onSortingChange: OnChangeFn<SortingState>
  }
  /** Размер страницы. По умолчанию 10. */
  pageSize?: number
  /** Footer-контент (итоги). */
  footerContent?: ReactNode
  /** Плотный layout. */
  dense?: boolean
  /** Колонка действий закреплена справа. */
  pinLastColumn?: boolean
  /** Сортировка по умолчанию. */
  initialSorting?: SortingState
  /** Включить виртуализацию строк (для тяжёлых таблиц). Требует height. */
  virtualization?: boolean
  /** Высота viewport для виртуализации (px). По умолчанию 480. */
  height?: number
  /** Включить выбор строк (чекбоксы). */
  enableRowSelection?: boolean
  /** Для управляемого выбора передайте оба свойства. */
  rowSelection?: RowSelectionState
  onSelectionUpdate?: OnChangeFn<RowSelectionState>
  /** Список ID при внутреннем управлении выбором. */
  onRowSelectionChange?: (selectedIds: string[]) => void
  /** Показать picker видимости колонок. */
  enableColumnVisibility?: boolean
  /** Управляемая видимость колонок (для внешнего UI, напр. тулбар «Вид»). */
  columnVisibility?: ColumnVisibilityState
  onColumnVisibilityChange?: OnChangeFn<ColumnVisibilityState>
  /** Показать встроенную кнопку «Колонки». По умолчанию true при enableColumnVisibility. */
  columnVisibilityTrigger?: boolean
  /** Ключ localStorage для сохранения видимости колонок. */
  columnVisibilityStorageKey?: string
  /** Начальная видимость колонок (перекрывает localStorage для отсутствующих ключей). */
  initialColumnVisibility?: ColumnVisibilityState
  className?: string
  /** Expandable rows — c-data-grid-8 / https://reui.io/preview/base/components/c-data-grid-8 */
  expandedContent?: (row: TData) => ReactNode
  getRowCanExpand?: (row: TData) => boolean
  /** Закрепить колонки слева (ids). Timesheet DNA: https://reui.io/preview/base/data-grid-base-4 */
  pinLeftColumnIds?: string[]
  /** Горизонтальный скролл широкой матрицы. */
  horizontalScroll?: boolean
  /** `table-layout`. CRUD default `fixed`; матрица — `auto`. Docs: https://reui.io/docs/components/base/data-grid */
  tableWidth?: 'fixed' | 'auto'
  /** Показать Pin/Unpin в header. По умолчанию скрыто при programmatic pin. */
  columnPinControls?: boolean
}

/** Шапка рамки: заголовок слева, справа тулбар (фильтры, поиск) и действия — переносятся строкой ниже на узком экране. */
export function DataGridSectionHeader({
  title,
  description,
  actions,
  toolbar,
}: {
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  toolbar?: ReactNode
}) {
  if (!title && !description && !actions && !toolbar) return null

  return (
    <FrameHeader className="flex-row flex-wrap items-center gap-x-3 gap-y-2">
      {title || description ? (
        <div className="min-w-0">
          {title ? <FrameTitle className="text-balance">{title}</FrameTitle> : null}
          {description ? (
            <FrameDescription className="text-xs text-pretty">{description}</FrameDescription>
          ) : null}
        </div>
      ) : null}
      {toolbar ? <div className="flex min-w-0 grow basis-80 flex-wrap items-center gap-2">{toolbar}</div> : null}
      {actions ? (
        <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-2">{actions}</div>
      ) : null}
    </FrameHeader>
  )
}

export function DataGridPaginationBar({ sizes }: { sizes?: number[] }) {

  return (
    <FrameFooter>
      <DataGridPagination {...PAGINATION_LABELS} {...(sizes && { sizes })} />
    </FrameFooter>
  )
}

function FrameDataGridBody<TData extends object>({
  table,
  recordCount,
  emptyTitle,
  onRowClick,
  dense,
  virtualization,
  height,
  footerContent,
  showPagination,
  enableColumnVisibility,
  columnsPinnable,
  horizontalScroll,
  tableWidth,
}: {
  table: DataGridTableInstance<TData>
  recordCount: number
  emptyTitle: string
  onRowClick?: (row: TData) => void
  dense: boolean
  virtualization: boolean
  height: number
  footerContent?: ReactNode
  showPagination: boolean
  enableColumnVisibility: boolean
  columnsPinnable: boolean
  horizontalScroll: boolean
  tableWidth: 'fixed' | 'auto'
}) {
  const tableNode = virtualization ? (
    <DataGridTableVirtual height={height} footerContent={footerContent} />
  ) : (
    <DataGridTable footerContent={footerContent} />
  )

  const scrollOrientation =
    virtualization && horizontalScroll
      ? 'both'
      : virtualization
        ? 'vertical'
        : 'horizontal'

  return (
    <DataGrid
      table={table}
      recordCount={recordCount}
      onRowClick={onRowClick}
      emptyMessage={emptyTitle}
      tableLayout={kitDataGridTableLayout({
        dense,
        width: tableWidth,
        columnsPinnable,
        columnsVisibility: enableColumnVisibility,
      })}
      tableClassNames={{
        header: 'text-xs font-medium text-muted-foreground',
      }}
    >
      <DataGridContainer border={false} className={horizontalScroll ? 'min-w-0' : undefined}>
        {virtualization || horizontalScroll ? (
          <div className="min-w-0 w-full">
            <DataGridScrollArea
              className="min-w-0 w-full"
              orientation={scrollOrientation}
              style={virtualization ? { height } : undefined}
            >
              {tableNode}
            </DataGridScrollArea>
          </div>
        ) : (
          tableNode
        )}
      </DataGridContainer>
      {showPagination ? <DataGridPaginationBar /> : null}
    </DataGrid>
  )
}

export function FrameDataGrid<TData extends object>({
  title,
  description,
  actions,
  toolbar,
  inventory,
  columns,
  data: rows,
  rowId,
  emptyTitle = 'Нет записей',
  emptyDescription,
  emptyAction,
  onRowClick,
  pagination,
  pageResetKey,
  server,
  pageSize = 10,
  footerContent,
  dense = true,
  pinLastColumn = false,
  initialSorting,
  virtualization = false,
  height = 480,
  enableRowSelection = true,
  rowSelection,
  onSelectionUpdate,
  onRowSelectionChange,
  enableColumnVisibility = true,
  columnVisibility: columnVisibilityProp,
  onColumnVisibilityChange,
  columnVisibilityTrigger,
  columnVisibilityStorageKey,
  initialColumnVisibility,
  className,
  expandedContent,
  getRowCanExpand,
  pinLeftColumnIds,
  horizontalScroll = true,
  tableWidth = 'fixed',
  columnPinControls = false,
}: FrameDataGridProps<TData>) {
  const { data, toolbar: inventoryBar, reset } = useInventory(rows, inventory)
  const [compact, setCompact] = useState(false)
  const showPagination = pagination ?? true
  const [sorting, setSorting] = useState<SortingState>(initialSorting ?? [])
  const [internalSelection, setInternalSelection] = useState<RowSelectionState>({})
  const controlledSelection = rowSelection !== undefined && onSelectionUpdate !== undefined
  const [expanded, setExpanded] = useState<ExpandedState>({})
  const [paginationState, setPaginationState] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: showPagination ? pageSize : Number.POSITIVE_INFINITY,
  })
  const [internalColumnVisibility, setInternalColumnVisibility] = useState<ColumnVisibilityState>(() => {
    const stored = columnVisibilityStorageKey
      ? loadStoredColumnVisibility(columnVisibilityStorageKey)
      : undefined
    return { ...initialColumnVisibility, ...stored }
  })

  const isColumnVisibilityControlled = columnVisibilityProp !== undefined
  const columnVisibility = isColumnVisibilityControlled ? columnVisibilityProp : internalColumnVisibility
  const setColumnVisibility: OnChangeFn<ColumnVisibilityState> = isColumnVisibilityControlled
    ? (onColumnVisibilityChange ?? (() => undefined))
    : setInternalColumnVisibility

  useEffect(() => {
    setPaginationState((current) => ({
      pageIndex: showPagination ? current.pageIndex : 0,
      pageSize: showPagination ? pageSize : Number.POSITIVE_INFINITY,
    }))
  }, [pageSize, showPagination])

  useEffect(() => {
    if (pageResetKey === undefined) return
    setPaginationState(p => p.pageIndex ? { ...p, pageIndex: 0 } : p)
  }, [pageResetKey])

  useEffect(() => {
    if (pageResetKey === undefined) return
    setPaginationState(p => {
      const last = Math.max(0, Math.ceil(data.length / p.pageSize) - 1)
      return p.pageIndex > last ? { ...p, pageIndex: last } : p
    })
  }, [data.length, pageResetKey])

  useEffect(() => {
    if (isColumnVisibilityControlled || !columnVisibilityStorageKey) return
    localStorage.setItem(columnVisibilityStorageKey, JSON.stringify(columnVisibility))
  }, [columnVisibility, columnVisibilityStorageKey, isColumnVisibilityControlled])

  const selectColumn: DataGridColumnDef<TData> = {
    id: 'select',
    header: () => <DataGridTableRowSelectAll />,
    // У Base UI всплывает также click от скрытого input рядом с флажком.
    cell: ({ row }) => (
      <div onClick={event => event.stopPropagation()}><DataGridTableRowSelect row={row} /></div>
    ),
    enableSorting: false,
    enableHiding: false,
    size: 40,
    meta: { cellClassName: 'w-10 grid-select', headerClassName: 'grid-select' },
  }

  const expandColumn: DataGridColumnDef<TData> = {
    id: 'expand',
    header: () => null,
    cell: ({ row }) => <DataGridTableRowExpand row={row} />,
    enableSorting: false,
    enableHiding: false,
    size: 40,
    meta: {
      cellClassName: 'w-10',
      expandedContent,
    },
  }

  const tableColumns: DataGridColumnDef<TData>[] = applyColumnPinControls(
    [
      ...(expandedContent ? [expandColumn] : []),
      ...(enableRowSelection ? [selectColumn] : []),
      ...columns,
    ],
    columnPinControls,
  )

  const lastColId = pinLastColumn ? tableColumns[tableColumns.length - 1]?.id ?? '' : ''
  const pinLeft = pinLeftColumnIds?.length && enableRowSelection
    ? ['select', ...pinLeftColumnIds.filter(id => id !== 'select')]
    : pinLeftColumnIds ?? []
  const enablePinning = pinLastColumn || pinLeft.length > 0
  const columnPinning = {
    start: pinLeft,
    end: pinLastColumn && lastColId ? [lastColId] : [],
  }

  const table = useTable({
    features: dataGridFeatures,
    data,
    columns: tableColumns,
    state: {
      sorting: server?.sorting ?? sorting,
      pagination: server?.pagination ?? paginationState,
      columnVisibility,
      expanded,
      ...(enablePinning ? { columnPinning } : {}),
      ...(enableRowSelection ? { rowSelection: controlledSelection ? rowSelection : internalSelection } : {}),
    },
    manualSorting: !!server,
    manualPagination: !!server,
    rowCount: server?.rowCount,
    onSortingChange: server?.onSortingChange ?? setSorting,
    onPaginationChange: server?.onPaginationChange ?? setPaginationState,
    autoResetPageIndex: !server && pageResetKey === undefined,
    onExpandedChange: setExpanded,
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: enableRowSelection
      ? (updater) => {
          if (controlledSelection) return onSelectionUpdate(updater)
          setInternalSelection((prev) => {
            const next = typeof updater === 'function' ? updater(prev) : updater
            if (onRowSelectionChange && rowId) {
              const ids = Object.keys(next).filter((k) => next[k])
              onRowSelectionChange(ids)
            }
            return next
          })
        }
      : undefined,
    initialState: enablePinning ? { columnPinning } : undefined,
    getRowId: rowId ? (row, index) => rowId(row, index) : undefined,
    getRowCanExpand: expandedContent
      ? (row) => (getRowCanExpand ? getRowCanExpand(row.original) : true)
      : undefined,
    enableRowSelection,
    enableHiding: enableColumnVisibility,
  })

  const selected = useMemo(() => Object.keys(internalSelection).filter(key => internalSelection[key]), [internalSelection])
  const selectedCount = selected.length && rowId
    ? data.reduce((count, row, i) => count + Number(!!internalSelection[rowId(row, i)]), 0)
    : selected.length

  useEffect(() => {
    if (selected.length !== selectedCount && rowId) {
      const visible = new Set(data.map(rowId))
      setInternalSelection(Object.fromEntries(selected.filter(id => visible.has(id)).map(id => [id, true])))
    }
  }, [selectedCount, selected, data, rowId])

  const view = enableColumnVisibility && columnVisibilityTrigger !== false ? (
    <InventoryView compact={compact} onCompact={setCompact}
      options={table.getAllColumns().flatMap(c => {
        const label = c.columnDef.meta?.headerTitle
        return label && c.getCanHide() && c.id !== 'actions' ? [{ id: c.id, label }] : []
      })}
      visibility={columnVisibility}
      onVisibility={(id, value) => setColumnVisibility(current => ({ ...current, [id]: value }))}
    />
  ) : null
  const selection = !controlledSelection && selectedCount > 0 ? (
    <Button size="sm" type="button" variant="outline" aria-label="Снять выделение"
      onClick={() => { setInternalSelection({}); onRowSelectionChange?.([]) }}>
      Выбрано {selectedCount} <XIcon data-icon="inline-end" />
    </Button>
  ) : null

  return (
    <Frame dense variant="default" spacing="sm"
      className={cn('inventory-grid w-full min-w-0', compact && 'inventory-compact', className)}>
      {(title || description || actions || (inventory && toolbar)) && (
        <DataGridSectionHeader title={title} description={description} actions={actions}
          toolbar={inventory && toolbar} />
      )}
      <GridTools.Provider value={{ view, selection }}>
        <DataGridSectionHeader toolbar={inventoryBar ?? toolbar} />
      </GridTools.Provider>
      {!data.length ? (
        <FramePanel className="flex min-h-72 w-full flex-col items-center justify-center">
          <EmptyState title={reset ? 'Ничего не найдено' : emptyTitle}
            description={reset ? 'Измените запрос или сбросьте фильтры' : emptyDescription}
            action={reset ? <Button variant="outline" onClick={reset}>Сбросить фильтры</Button> : emptyAction} />
        </FramePanel>
      ) : (
        <FramePanel className="p-0 shadow-none!">
          <FrameDataGridBody
            table={table}
            recordCount={server?.rowCount ?? data.length}
            emptyTitle={emptyTitle}
            onRowClick={onRowClick}
            dense={dense || compact}
            virtualization={virtualization}
            height={height}
            footerContent={footerContent}
            showPagination={showPagination}
            enableColumnVisibility={enableColumnVisibility}
            columnsPinnable={enablePinning}
            horizontalScroll={horizontalScroll}
            tableWidth={tableWidth}
          />
        </FramePanel>
      )}
    </Frame>
  )
}

/** Хелпер для конвертации DataGridColumn<T> → ColumnDef<T> с DataGridColumnHeader. */
export function columnDefFromDataGrid<T extends object>(
  cols: DataGridColumn<T>[],
  options?: { columnPinControls?: boolean },
): DataGridColumnDef<T>[] {
  const pinnable = options?.columnPinControls ?? false
  return cols.map((c) => {
    const title = resolveHeaderTitle(c.header, c.headerTitle)
    const Icon = c.icon
    const sortable = c.sortable ?? Boolean(Icon)

    return {
      id: c.key,
      ...(sortable
        ? {
            accessorFn: c.sortValue
              ? (row: T) => c.sortValue!(row)
              : (row: T) => (row as Record<string, unknown>)[c.key] as string | number,
            sortFn: c.sortingFn ?? 'auto',
          }
        : {}),
      header: Icon
        ? ({ column }) => (
            <DataGridColumnHeader
              column={column}
              title={title}
              pinnable={pinnable}
            />
          )
        : () => c.header,
      cell: ({ row }) => c.cell(row.original, row.index),
      enableSorting: sortable,
      enableHiding: c.enableHiding ?? true,
      enablePinning: c.enablePinning,
      size: c.size,
      minSize: c.minSize,
      maxSize: c.maxSize,
      meta: {
        headerTitle: title || undefined,
        cellClassName: cn(c.className, c.key === 'actions' && 'grid-actions'),
        headerClassName: cn(c.headerClassName, c.key === 'actions' && 'grid-actions'),
      },
    }
  })
}

/** @deprecated Используйте columnDefFromDataGrid */
export const columnDefFromDataTable = columnDefFromDataGrid

/** re-export flexRender для удобства использования в колонках. */
export { flexRender }
