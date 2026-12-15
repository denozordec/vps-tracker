import { addDays, format } from 'date-fns'
import { ru } from 'date-fns/locale'
import { ArrowLeftIcon, CalendarDaysIcon, CircleCheckIcon, CircleAlertIcon } from 'lucide-react'
import { Link } from '@tanstack/react-router'
import { Button } from '@cfdm/ui/components/button'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import { DataHint } from '@/components/data-hint'
import { SectionHeading } from '@/components/section-heading'
import { formatCurrency, formatRelativeTime, localDateKey } from '@/lib/format'
import { monthlyEstimate, type ExpiryWeek } from '@/lib/expiry-week'
import type { Funding } from '@/lib/renewal-funding'
import type { Vps } from '@/types/entities'
import '@/styles/expiry-week.css'

const dateLabel = (date: Date) => format(date, 'd MMMM', { locale: ru })
const estimate = (amount: number | null, iso: string) => amount == null ? 'Нет оценки' : formatCurrency(amount, iso)

export function ExpiryHeader({ plan, selected, onSelect, onExit }: {
  plan: ExpiryWeek
  selected?: string | null
  onSelect: (date: string | null) => void
  onExit: () => void
}) {
  const { today, end, rows, accounts, baseCurrency } = plan
  const days = new Map<number, typeof rows>()
  for (const row of rows) {
    const group = days.get(row.days) ?? []
    group.push(row)
    days.set(row.days, group)
  }

  return <>
    <SectionHeading kind="renewals" title="Ближайшие продления" className="expiry-heading"
      meta={<>
        <span>{new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' }).formatRange(today, end)}</span>
        <span>Серверов <b>{rows.length}</b></span>
        <span>Аккаунтов <b>{accounts.size}</b></span>
      </>}
      tools={<>
        <Button size="sm" variant="outline" onClick={onExit}><ArrowLeftIcon data-icon="inline-start" />Все VPS</Button>
        <Button size="sm" variant="outline" render={<Link to="/renewals" />}><CalendarDaysIcon data-icon="inline-start" />Все продления</Button>
      </>}
    />
    {rows.length > 0 && <section className="expiry-schedule" aria-label="График продлений по дням">
      <DataHint tip="Сумма за один месяц для всех VPS с ближайшим сроком. Суточные ставки умножаются на 30.">
        <div className="expiry-total" tabIndex={0}>
          <span>На месяц по тарифам</span>
          <strong>{estimate(plan.total, baseCurrency)}</strong>
        </div>
      </DataHint>
      <div className="expiry-days">
        {Array.from({ length: 8 }, (_, offset) => {
          const date = addDays(today, offset)
          const key = localDateKey(date)
          const items = days.get(offset)
          const gap = items?.some(row => accounts.get(row.vps.providerAccountId)?.state === 'short')
          const cost = items && estimate(monthlyEstimate(items), baseCurrency)
          const label = dateLabel(date) + (items ? ' · ' + items.length + ' VPS · ' + cost : ' · Нет продлений')
          const content = <>
            <span className="expiry-date"><span>{format(date, 'EEEEEE', { locale: ru })}</span>{date.getDate()}</span>
            <span className="expiry-point" aria-hidden />
            <span className="expiry-amount">{cost?.replace(/,00(?=\s)/, '')}</span>
          </>
          if (!items) return <div key={key} className="expiry-day" aria-label={label}>{content}</div>
          return <DataHint key={key} tip={<span className="grid gap-1">
            <b>{label}</b>
            {items.slice(0, 3).map(({ vps }) => <span key={vps.id}>{vps.dns || vps.ip || vps.id}</span>)}
            {items.length > 3 && <span>Ещё {items.length - 3} VPS</span>}
            <span>{gap ? 'На аккаунте не хватает средств' : 'Прогноз на месяц'}</span>
          </span>}>
            <button type="button" className="expiry-day" data-short={gap || undefined}
              aria-pressed={key === selected} aria-label={label} onClick={() => onSelect(key === selected ? null : key)}>
              {content}
            </button>
          </DataHint>
        })}
      </div>
    </section>}
  </>
}

export function FundingTabs({ accounts, rows, value, onChange }: {
  accounts: Map<string, Funding>
  rows: Vps[]
  value: string
  onChange: (value: string) => void
}) {
  const counts = { short: 0, covered: 0, check: 0 }
  for (const v of rows) counts[accounts.get(v.providerAccountId)!.state]++
  return <CountedLineTabs className="table-status" listClassName="list-status-tabs"
    tabs={[
      { id: 'all', label: 'Все', count: rows.length },
      { id: 'short', label: 'Пополнить', count: counts.short },
      { id: 'covered', label: 'Хватает', count: counts.covered },
      ...(!counts.check && value !== 'check' ? [] : [{ id: 'check', label: 'Проверить', count: counts.check }]),
    ]}
    value={value} onValueChange={onChange}
  />
}

export function AccountCoverage({ funding }: { funding: Funding }) {
  const { gap, balance, currency, reason, updated, count, required } = funding
  const money = (amount: number) => formatCurrency(amount, currency)
  const covered = gap === 0
  const Icon = covered ? CircleCheckIcon : CircleAlertIcon
  return <DataHint tip={<span className="grid gap-1 tabular-nums">
    {reason || <><b>На аккаунте за период · {count} VPS</b><span>Продление на месяц · {money(required)}</span>
      <span>{covered ? 'Останется ' + money(balance! - required) : 'Не хватает ' + money(gap!)}</span></>}
    {updated && <span>Баланс обновлён {formatRelativeTime(updated)}</span>}
  </span>}>
    <div className="expiry-coverage" data-state={funding.state} tabIndex={0}>
      <span><Icon className="size-3.5" />{gap == null ? 'Проверить' : covered ? 'Хватает' : 'Не хватает ' + money(gap)}</span>
      <small>{balance != null && currency !== 'XXX' ? 'Баланс ' + money(balance) : 'Нет данных'}</small>
    </div>
  </DataHint>
}

export function MobileFunding({ funding }: { funding: Funding }) {
  const { gap, currency } = funding
  return <span className="expiry-mobile" data-funding={funding.state}>
    {gap == null ? 'Проверить баланс' : gap ? 'Дефицит ' + formatCurrency(gap, currency).replace(/,00(?=\s)/, '') : 'Хватает'}
  </span>
}

export function MobileRate({ vps }: { vps: Vps }) {
  const daily = vps.tariffType === 'daily'
  const amount = Number(daily ? vps.dailyRate : vps.monthlyRate)
  return <span className="expiry-mobile">{amount > 0 && vps.currency
    ? formatCurrency(amount, vps.currency).replace(/,00(?=\s)/, '') + (daily ? '/сут' : '/мес') : 'Нет ставки'}</span>
}
