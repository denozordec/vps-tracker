import { useState } from 'react'
import { format, isToday } from 'date-fns'
import { ru } from 'date-fns/locale'
import { CheckIcon, ChevronRightIcon, CircleAlertIcon, CircleCheckIcon, InfoIcon } from 'lucide-react'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import { DataHint } from '@/components/data-hint'
import { Frame, FrameHeader, FramePanel } from '@/components/reui/frame'
import { formatCurrency, formatRelativeTime } from '@/lib/format'
import { topUpTotals, type Funding } from '@/lib/renewal-funding'

const compact = (amount: number, currency: string) => formatCurrency(amount, currency).replace(/,00(?=\s)/, '')

export function RenewalFunding({ accounts, horizon, selected, onSelect }: {
  accounts: Map<string, Funding>
  horizon: string
  selected?: string
  onSelect: (id?: string) => void
}) {
  const rows = [...accounts.values()]
  const tabs = [
    { id: 'short', label: 'Пополнить' },
    { id: 'covered', label: 'Хватает' },
    { id: 'check', label: 'Проверить' },
  ].map(tab => ({ ...tab, count: rows.filter(a => a.state === tab.id).length }))
  const [tab, setTab] = useState(() => tabs.find(t => t.count)?.id ?? 'short')
  const active = (selected && accounts.get(selected)?.state) || tab
  const visible = rows.filter(a => a.state === active)
  if (active === 'short') visible.sort((a, b) => +a.firstShortfall! - +b.firstShortfall!)
  const totals = [...topUpTotals(accounts)].map(([currency, amount]) => compact(amount, currency))

  return <Frame dense spacing="sm" className="renewal-funding" role="region" aria-label="Пополнение аккаунтов">
    <FrameHeader className="flex-row flex-wrap items-center justify-between gap-2">
      <DataHint tip="По всем аккаунтам за выбранный период, включая просроченные платежи. Учитываем одно продление на месяц для каждого VPS. Аккаунты из раздела «Проверить» в сумму не входят. Фильтры списка её не меняют.">
        <div className="funding-total" tabIndex={0}>
          <span>К пополнению за {horizon} дней <InfoIcon className="size-3.5" /></span>
          <strong>{totals.join(' + ') || (tabs[2].count ? 'Нет точной суммы' : 'Средств хватает')}</strong>
        </div>
      </DataHint>
      <CountedLineTabs className="table-status" listClassName="list-status-tabs"
        tabs={tabs} value={active} onValueChange={value => {
          setTab(value)
          if (selected) onSelect()
        }} />
    </FrameHeader>
    <FramePanel className="p-0">
      {visible.length === 0 && <p className="p-4 text-sm text-muted-foreground">В этой группе нет аккаунтов</p>}
      {visible.map(a => {
        const { id, name, currency, balance, required, gap, firstGap, firstShortfall, state } = a
        const Icon = state === 'covered' ? CircleCheckIcon : state === 'check' ? InfoIcon : CircleAlertIcon
        const Arrow = selected === id ? CheckIcon : ChevronRightIcon
        const money = (amount: number) => compact(amount, currency)
        const date = firstShortfall && format(firstShortfall, 'd MMMM', { locale: ru })
        const deadline = firstShortfall && (isToday(firstShortfall) ? 'Сегодня'
          : firstShortfall < new Date() ? 'Просрочено · ' + date : 'До ' + date)
        return <DataHint key={id} tip={<span className="grid gap-1 tabular-nums">
          <b>{name} · {a.count} VPS</b>
          {balance != null && currency !== 'XXX' && <span>Баланс {money(balance)}</span>}
          {a.updated && <span>Обновлён {formatRelativeTime(a.updated)}</span>}
          {a.reason || <>
            <span>На продления {money(required)}</span>
            {gap !== null && gap > 0 && <span>Пополнить за весь период на {money(gap)}</span>}
          </>}
          <span>{selected === id ? 'Снять фильтр аккаунта' : 'Показать все продления аккаунта'}</span>
        </span>}>
          <button type="button" className="funding-row" data-funding={state} aria-pressed={selected === id}
            onClick={() => onSelect(selected === id ? undefined : id)}>
            <span className="funding-name">
              <Icon className="size-4" />
              <b>{name}</b>
              <small>{a.provider && a.provider + ' · '}{a.count} VPS</small>
            </span>
            {gap == null || balance == null ? <span className="funding-reason">{a.reason}</span> : <>
              <span className="funding-balance">
                <span className="flex flex-wrap justify-between gap-x-2">
                  <span>Баланс <b>{money(balance)}</b></span>
                  <span>Нужно <b>{money(required)}</b></span>
                </span>
                <span className="funding-meter" aria-hidden>
                  <span style={{ width: Math.min(100, Math.max(0, balance / required * 100)) + '%' }} />
                </span>
              </span>
              <span className="funding-date">
                {deadline && <><b>{deadline}</b>
                  <small>{firstGap != null && firstGap < gap ? 'минимум ' + money(firstGap) : 'вся сумма'}</small></>}
              </span>
            </>}
            <span className="funding-value">
              {gap == null || balance == null ? <>
                <small>Последний баланс</small>
                <b>{balance != null && currency !== 'XXX' ? money(balance) : 'Нет данных'}</b>
              </> : <>
                <small>{gap > 0 ? 'Всего пополнить' : 'Останется'}</small>
                <strong>{money(gap || balance - required)}</strong>
              </>}
            </span>
            <Arrow className="funding-arrow size-4" />
          </button>
        </DataHint>
      })}
    </FramePanel>
  </Frame>
}
