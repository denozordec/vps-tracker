import { useMemo } from 'react'
import { Link } from '@tanstack/react-router'
import { vpsCoverage, coverageLabels } from '@cfdm/shared/utils/coverage'
import type { DataSnapshot, RatesData } from '@/types/entities'
import { formatCurrency } from '@/lib/format'

export function FinanceCoverage({ snapshot, rates }: {
  snapshot: Pick<DataSnapshot, 'vps' | 'providers' | 'settings'>
  rates: RatesData | null
}) {
  const coverage = useMemo(() => vpsCoverage(snapshot, rates), [snapshot, rates])
  const { included, total, percent, partialAmount, missing } = coverage
  const label = 'Учтено в стоимости за месяц · ' + included + ' из ' + total + ' VPS'
  if (percent == null) return <p className="text-xs text-muted-foreground">Нет активных VPS для расчёта</p>
  if (included === total) return <p className="text-xs text-muted-foreground">{label} · 100%</p>
  const names = new Map(snapshot.vps.map(v => [v.id, v.dns || v.ip || v.id]))
  return (
    <details className="rounded-lg border bg-card px-3 py-2 text-sm">
      <summary className="cursor-pointer rounded-sm focus-visible:outline-ring">
        {label} · {percent.toLocaleString('ru-RU')}%
        {partialAmount != null && <> · Неполная сумма {formatCurrency(partialAmount, snapshot.settings[0]?.baseCurrency || 'RUB')}</>}
      </summary>
      {(Object.keys(missing) as (keyof typeof missing)[]).map(reason => missing[reason].length > 0 && (
        <div key={reason} className="mt-2 flex flex-wrap items-baseline gap-2 text-xs">
          <span className="text-muted-foreground">{coverageLabels[reason]} · {missing[reason].length}</span>
          {missing[reason].map(vpsId => <Link key={vpsId} to="/vps/$vpsId" params={{ vpsId }}
            className="wrap-anywhere underline underline-offset-4">{names.get(vpsId)}</Link>)}
        </div>
      ))}
    </details>
  )
}
