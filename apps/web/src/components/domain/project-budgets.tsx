import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { CoinsIcon, FolderIcon, GaugeIcon, PencilIcon, PlusIcon, WalletIcon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@cfdm/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@cfdm/ui/components/dialog'
import { Input } from '@cfdm/ui/components/input'
import { Label } from '@cfdm/ui/components/label'
import { Badge } from '@/components/reui/badge'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import { DataHint } from '@/components/data-hint'
import { ProjectColorDot } from '@/components/project-color-dot'
import { formatCurrency } from '@/lib/format'
import type { ProjectRow } from '@/lib/project-analytics'
import { budgetKey, budgetRow, budgetSchema, readBudget, saveBudget, warningAmount, type Budget } from '@/lib/project-budgets'

type Row = ReturnType<typeof budgetRow> & { key: string; invalid?: boolean }
const percent = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })

function BudgetDialog({ row, currency, onClose, onSave }: {
  row: Row
  currency: string
  onClose: () => void
  onSave: () => void
}) {
  const [amount, setAmount] = useState(String(row.budget?.amount ?? '').replace('.', ','))
  const [threshold, setThreshold] = useState(String(row.budget?.threshold ?? 80))
  const [error, setError] = useState('')
  const draft = budgetSchema.safeParse({
    amount: /^\d+([.,]\d{1,2})?$/.test(amount.trim()) ? Number(amount.replace(',', '.')) : NaN,
    threshold: Number(threshold),
  })

  function commit(value: Budget | null) {
    try {
      saveBudget(row.key, value)
    } catch {
      setError('Не удалось записать бюджет. Проверьте доступ к хранилищу браузера.')
      return
    }
    onSave()
    toast.success(value ? 'Бюджет сохранён в этом браузере' : 'Бюджет снят')
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Бюджет на месяц</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {row.name} · По тарифам {formatCurrency(row.monthlyBurn, currency)}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={event => {
          event.preventDefault()
          if (draft.success) commit(draft.data)
          else setError('Введите положительную сумму с точностью до сотых и целый порог от 1 до 100%.')
        }}>
          <div className="grid gap-2">
            <Label htmlFor="budget-amount">Месячный бюджет, {currency}</Label>
            <Input id="budget-amount" inputMode="decimal" value={amount} placeholder="0,00"
              onChange={event => { setAmount(event.target.value); setError('') }} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="budget-threshold">Порог предупреждения, %</Label>
            <Input id="budget-threshold" type="number" inputMode="numeric" min={1} max={100} value={threshold}
              onChange={event => { setThreshold(event.target.value); setError('') }} />
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {draft.success ? 'Предупреждение от ' + formatCurrency(warningAmount(draft.data), currency)
                : 'Целое число от 1 до 100%'}
            </p>
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            {(row.budget || row.invalid) && <Button type="button" variant="ghost" className="sm:mr-auto"
              onClick={() => commit(null)}>Очистить</Button>}
            <Button type="button" variant="outline" onClick={onClose}>Отмена</Button>
            <Button type="submit">Сохранить</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function ProjectBudgets({ projects, currency, spaceId }: {
  projects: ProjectRow[]
  currency: string
  spaceId: string
}) {
  const [editing, setEditing] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const rows = useMemo(() => projects.map(project => {
    const key = budgetKey(spaceId, currency, project.id)
    const stored = readBudget(key)
    return { ...stored, ...budgetRow(project, stored.budget), key }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- revision invalidates the cached localStorage values after saving.
  }), [projects, spaceId, currency, revision])
  const selected = rows.find(row => row.key === editing)
  const money = (value: number) => formatCurrency(value, currency)
  const numeric = { headerClassName: 'text-right [&>div]:justify-end', className: 'text-right tabular-nums' }
  const columns = columnDefFromDataGrid<Row>([
    {
      key: 'name', header: 'Проект', icon: FolderIcon, size: 180,
      cell: row => (
        <div className="flex items-center gap-2.5">
          <ProjectColorDot color={row.color || 'var(--muted-foreground)'} />
          <div className="min-w-0">
            <Link to="/projects/$projectId" params={{ projectId: row.id }}
              className="block truncate font-semibold hover:underline">{row.name}</Link>
            <span className="text-xs text-muted-foreground">Активных VPS · {row.vpsActive}</span>
          </div>
        </div>
      ),
    },
    {
      key: 'usage', header: 'Статус', icon: GaugeIcon, size: 204,
      sortValue: row => row.usage ?? -1, sortingFn: 'basic',
      cell: row => {
        if (row.usage == null || !row.budget) return <Badge variant="secondary">{row.status}</Badge>
        const tone = row.status === 'Перерасход' ? 'destructive' : row.status === 'Порог достигнут' ? 'warning' : 'success'
        const usage = percent.format(row.usage) + '%'
        const label = row.usage > 100 && usage === '100%' ? '>100%' : usage
        return (
          <DataHint tip={money(row.monthlyBurn) + ' из ' + money(row.budget.amount) + ' · Порог ' + row.budget.threshold + '% · Открыть отчёт'}>
            <Link to="/reports" search={{ project: row.name }} className="project-spend project-budget"
              aria-label={'Отчёт по проекту ' + row.name + ' · ' + row.status + ' · ' + label}>
              <div className="flex items-center justify-between gap-2">
                <Badge variant={`${tone}-light`}>{row.status}</Badge>
                <b className="font-medium">{label}</b>
              </div>
              <div aria-hidden className="relative">
                <span style={{ width: Math.min(row.usage, 100) + '%', backgroundColor: 'var(--' + tone + ')' }} />
                <i style={{ right: 100 - row.budget.threshold + '%' }} />
              </div>
            </Link>
          </DataHint>
        )
      },
    },
    {
      key: 'amount', header: 'Бюджет', icon: WalletIcon, size: 165, ...numeric,
      sortValue: row => row.budget?.amount ?? -1,
      cell: row => row.budget ? <>
        <div className="font-medium">{money(row.budget.amount)}</div>
        <div className="text-xs text-muted-foreground">Порог {row.budget.threshold}%</div>
      </> : <span className="text-muted-foreground">{row.invalid ? 'Ошибка чтения' : '—'}</span>,
    },
    {
      key: 'cost', header: 'По тарифам', icon: CoinsIcon, size: 145, ...numeric,
      sortValue: row => row.cost ?? -1,
      cell: row => money(row.monthlyBurn),
    },
    {
      key: 'remaining', header: 'Остаток', icon: WalletIcon, size: 135, ...numeric,
      sortValue: row => row.remaining ?? -Infinity,
      cell: row => row.remaining == null ? '—' :
        <span className={row.remaining < 0 ? 'font-semibold text-destructive' : 'font-medium'}>{money(row.remaining)}</span>,
    },
    {
      key: 'actions', header: '', size: 48, enableHiding: false, className: 'text-right',
      cell: row => {
        const action = row.budget ? 'Изменить бюджет' : 'Задать бюджет'
        return (
          <DataHint tip={action}>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={action + ' · ' + row.name}
              aria-haspopup="dialog" onClick={() => setEditing(row.key)}>
              {row.budget ? <PencilIcon /> : <PlusIcon />}
            </Button>
          </DataHint>
        )
      },
    },
  ])
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ResourcePage<Row> columns={columns} data={rows} getRowId={row => row.id}
        inventory={{
          placeholder: 'Проект или статус',
          search: row => [row.name, row.notes, row.status],
          segments: [
            { label: 'Перерасход', test: row => row.status === 'Перерасход' },
            { label: 'Порог', test: row => row.status === 'Порог достигнут' },
            { label: 'Без бюджета', test: row => !row.budget },
          ],
          facets: [
            { label: 'Проект', value: row => row.name },
            { label: 'Статус', value: row => row.status },
            { label: 'Порог', value: row => row.budget ? row.budget.threshold + '%' : 'Не задан' },
          ],
        }}
      />
      <div className="grid gap-1 px-1 text-xs leading-relaxed text-muted-foreground">
        <p>План на месяц по тарифам активных VPS. Суточные ставки умножаются на 30.</p>
        <p>Бюджеты хранятся в этом браузере. Предупреждения видны только здесь и не блокируют операции.</p>
      </div>
      {selected && <BudgetDialog row={selected} currency={currency} onClose={() => setEditing(null)}
        onSave={() => { setRevision(previous => previous + 1); setEditing(null) }} />}
    </div>
  )
}
