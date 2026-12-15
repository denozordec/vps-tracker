import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { CalendarRangeIcon, CoinsIcon, CpuIcon, HardDriveIcon, MapPinIcon, ServerIcon } from 'lucide-react'
import { Checkbox } from '@cfdm/ui/components/checkbox'
import { roundMoney } from '@cfdm/shared/utils/billing'
import { CountryFlag } from '@/components/country-flag'
import { dataGridCellStack } from '@/components/data-grid-cells'
import type { DataGridColumn } from '@/components/data-grid-types'
import { DataHint } from '@/components/data-hint'
import { EmptyState } from '@/components/empty-state'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import { SelectField } from '@/components/select-field'
import { formatCurrency, vpsTariffMonthlyBurn } from '@/lib/format'
import { matchTariffs, type TariffMatch } from '@/lib/tariff-match'
import { ratesQueryOptions } from '@/queries/snapshot'
import type { DataSnapshot, Vps } from '@/types/entities'
import '@/styles/tariff-match.css'

const serverName = (v: Vps) => v.dns || v.ip || v.id
const planName = ({ tariff: t }: TariffMatch) => t.name || '#' + (t.pricelistId || t.externalId || t.id)
const location = (city?: string, country?: string) => [city, country].filter(Boolean).join(', ') || 'Локация неизвестна'

function matchColumns(vps: Vps, base: string): DataGridColumn<TariffMatch>[] {
  const difference = (value: number) => (
    <span className={value < 0 ? 'text-success-foreground dark:text-success' : ''}>
      {value > 0 ? '+' : ''}{formatCurrency(value, base)}
    </span>
  )
  const money = { headerClassName: 'hosting-money-title', className: 'text-right tabular-nums', sortingFn: 'basic' } as const
  return [
    { key: 'name', header: 'Тариф', icon: ServerIcon, size: 164, enableHiding: false, sortValue: planName,
      cell: row => <DataHint tip={[row.account, row.tariff.datacenterName, row.tariff.virtualization].filter(Boolean).join(' · ')}>
        <div tabIndex={0} className="flex min-w-0 flex-col gap-0.5">
          <span className="font-semibold">{planName(row)}</span>
          <span className="text-xs text-muted-foreground">{row.hoster}</span>
        </div>
      </DataHint> },
    { key: 'monthly', header: 'Цена/мес', icon: CoinsIcon, size: 114, ...money,
      cell: row => <DataHint tip={formatCurrency(row.tariff.monthlyRate!, row.tariff.currency) + ' в валюте тарифа'}>
        <span tabIndex={0} className="font-semibold">{formatCurrency(row.monthly, base)}</span>
      </DataHint> },
    { key: 'difference', header: 'Δ за месяц', icon: CoinsIcon, size: 118, ...money,
      cell: row => difference(row.difference) },
    { key: 'annualDifference', header: 'Δ за год', icon: CalendarRangeIcon, size: 118, ...money,
      cell: row => difference(row.annualDifference) },
    { key: 'location', header: 'Локация', icon: MapPinIcon, size: 202,
      sortValue: row => location(row.tariff.location, row.tariff.country),
      cell: ({ tariff, locationChange }) => (
        <DataHint tip={location(vps.city, vps.country) + ' → ' + location(tariff.location, tariff.country)}>
          <div className="flex min-w-0 items-center gap-2" tabIndex={0}>
            <CountryFlag country={tariff.country} className="size-4 shrink-0" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{location(tariff.location, tariff.country)}</span>
              <span className="text-xs text-muted-foreground">{locationChange}</span>
            </div>
          </div>
        </DataHint>
      ) },
    { key: 'cpu', header: 'Ресурсы', icon: CpuIcon, size: 102, ...money,
      sortValue: row => row.tariff.vcpu!,
      cell: ({ tariff: t }) => dataGridCellStack(t.vcpu + ' vCPU', t.ramGb + ' ГБ RAM', 'gap-0.5') },
    { key: 'disk', header: 'Диск', icon: HardDriveIcon, size: 97, ...money,
      sortValue: row => row.tariff.diskGb!,
      cell: ({ tariff: t }) => dataGridCellStack(t.diskGb + ' ГБ', t.diskType, 'gap-0.5') },
  ]
}

export function TariffMatchTable({ snapshot, vpsId, onSelect }: {
  snapshot: DataSnapshot
  vpsId?: string
  onSelect: (id: string) => void
}) {
  const active = snapshot.vps.filter(v => v.status === 'active')
  const vps = vpsId ? active.find(v => v.id === vpsId) : active[0]
  const { data: rates = null, isLoading } = useQuery(ratesQueryOptions(snapshot.settings[0]?.ratesUrl))
  const result = useMemo(() => vps && matchTariffs(snapshot, vps, rates), [snapshot, vps, rates])
  const [localOnly, setLocalOnly] = useState(false)
  if (!active.length) return <EmptyState title="Нет активных VPS" description="Для сравнения нужен действующий сервер." />
  const selector = <SelectField triggerId="match-server" size="sm" value={vps?.id ?? null}
    aria-label="Действующий VPS" placeholder="Выберите VPS"
    options={active.map(v => ({ value: v.id, label: serverName(v) }))}
    onValueChange={id => { if (id) onSelect(id) }} />
  if (!vps || !result) return <EmptyState title="Этот VPS не найден среди активных" action={selector} />
  const { base, current, rows, issue, missingPrices } = result
  const restricted = localOnly && !!vps.country?.trim()
  const alternatives = restricted ? rows.filter(row => row.sameCountry) : rows
  const initialPrice = vpsTariffMonthlyBurn(vps)
  const priceHint = [
    initialPrice > 0 && vps.currency && formatCurrency(initialPrice, vps.currency) + ' в месяц',
    vps.tariffType === 'daily' && 'Расчёт за 30 дней',
    'Годовая оценка за 12 месяцев',
  ].filter(Boolean).join(' · ')

  return (
    <div className="tariff-match">
      <div className="match-current">
        <div className="match-server">
          <label htmlFor="match-server">Действующий VPS</label>
          {selector}
        </div>
        <div className="match-specs">
          <strong>{vps.vcpu ?? '—'} vCPU · {vps.ramGb ?? '—'} ГБ RAM · {vps.diskGb ?? '—'} ГБ {vps.diskType} · {vps.virtualization || '—'}</strong>
          <span>{[location(vps.city, vps.country), snapshot.providers.find(p => p.id === vps.providerId)?.name].filter(Boolean).join(' · ')}</span>
        </div>
        <DataHint tip={priceHint}>
          <div className="match-price" tabIndex={0}>
            <span>Сейчас {vps.tariffType === 'daily' ? 'за 30 дней' : 'в месяц'}</span>
            <strong>{current != null ? formatCurrency(current, base)
              : initialPrice > 0 && vps.currency ? formatCurrency(initialPrice, vps.currency) : '—'}</strong>
            {current != null && <span>{formatCurrency(roundMoney(current * 12), base)} за год</span>}
          </div>
        </DataHint>
      </div>
      <ResourcePage<TariffMatch>
        key={vps.id}
        className="hosting-list match-grid"
        data={alternatives}
        getRowId={row => row.tariff.id}
        columns={columnDefFromDataGrid(matchColumns(vps, base))}
        initialSorting={[{ id: 'monthly', desc: false }]}
        inventory={{
          placeholder: 'Тариф, хостер, город…',
          search: row => [planName(row), row.hoster, row.account, row.tariff.location, row.tariff.country, row.tariff.datacenterName],
          facets: [
            { label: 'Хостер', value: row => row.hoster },
            { label: 'Страна', value: row => row.tariff.country || 'Не указана' },
            { label: 'vCPU', value: row => String(row.tariff.vcpu) },
            { label: 'RAM', value: row => row.tariff.ramGb + ' ГБ' },
            { label: 'Диск', value: row => row.tariff.diskGb + ' ГБ' },
          ],
          segments: [
            { label: 'Дешевле', test: row => row.difference < 0 },
            { label: 'Дороже', test: row => row.difference > 0 },
          ],
          controls: vps.country?.trim() && (
            <div className="flex items-center gap-2 whitespace-nowrap text-[13px]">
              <Checkbox id="match-country" checked={restricted} onCheckedChange={checked => setLocalOnly(checked)} />
              <label htmlFor="match-country">Та же страна</label>
            </div>
          ),
        }}
        emptyTitle={isLoading ? 'Загрузка курсов' : 'Нет подходящих тарифов'}
        emptyDescription={isLoading ? undefined : issue || (restricted ? 'Снимите ограничение по стране или выберите другой VPS.' : 'Попробуйте выбрать другой VPS.')}
      />
      <div className="match-note">
        <p>Только доступные к заказу тарифы с тем же типом диска и виртуализации. Объём ресурсов не меньше текущего.</p>
        <p>Δ — цена тарифа минус текущая стоимость. Годовая оценка за 12 месяцев без затрат на перенос. Возможность миграции уточните у хостера.</p>
        {missingPrices > 0 && <p role="status">{isLoading ? 'Загрузка курсов…' : 'Исключено из-за неполной цены, валюты или курса — ' + missingPrices}</p>}
      </div>
    </div>
  )
}
