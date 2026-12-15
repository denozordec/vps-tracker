import { eachMonthOfInterval, format, startOfMonth } from 'date-fns'
import { ru } from 'date-fns/locale'
import { CalendarDaysIcon } from 'lucide-react'
import { Day } from 'react-day-picker'

import { Calendar } from '@cfdm/ui/components/calendar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@cfdm/ui/components/tooltip'
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame'
import { IconTile } from '@/components/reui/icon-tile'
import { renewalTones, type RenewalSchedule } from '@/lib/finance-renewals'
import { formatCurrency, localDateKey } from '@/lib/format'

export { buildRenewalSchedule } from '@/lib/finance-renewals'

export function RenewalCalendar({ schedule, selected, onSelect }: {
  schedule: RenewalSchedule
  selected?: Date
  onSelect?: (date: Date | undefined) => void
}) {
  const { today, end, calendar } = schedule
  const months = new Map<number, Date>()
  const details = new Map<string, { count: number; status: string; amount: string }>()
  const modifiers: Record<keyof typeof renewalTones, Date[]> = { overdue: [], soon: [], later: [] }
  for (const group of calendar) {
    if (group.days < 0) {
      const month = startOfMonth(group.date)
      months.set(month.getTime(), month)
    }
    const total = group.rows.reduce((sum, row) => sum + row.cost, 0)
    details.set(localDateKey(group.date), {
      count: group.rows.length, status: renewalTones[group.tone], amount: formatCurrency(total, schedule.baseCurrency),
    })
    modifiers[group.tone].push(group.date)
  }
  for (const month of eachMonthOfInterval({ start: today, end })) months.set(month.getTime(), month)

  function dayLabel(date: Date, flags?: Record<string, boolean>) {
    const detail = details.get(localDateKey(date))
    const label = date.toLocaleDateString('ru-RU', { dateStyle: 'long' })
    return label + (detail ? `, ${detail.count} VPS, ${detail.status}, прогноз на месяц ${detail.amount}` : '') +
      (flags?.today ? ', сегодня' : '')
  }

  return (
    <Frame dense spacing="sm" className="renewal-calendar" id="renewal-calendar">
      <FrameHeader className="flex-row items-center gap-3">
        <IconTile size="sm" className="text-muted-foreground" aria-hidden><CalendarDaysIcon /></IconTile>
        <div>
          <FrameTitle>Календарь</FrameTitle>
          <FrameDescription>Сегодня, {format(today, 'd MMMM', { locale: ru })}</FrameDescription>
        </div>
      </FrameHeader>
      <FramePanel className="p-0">
        <div className="renewal-legend">
          {Object.entries(renewalTones).map(([tone, label]) => (
            <span key={tone} className={'renewal-' + tone}>{label}</span>
          ))}
        </div>
        <div className="renewal-months">
          {[...months.values()].map(month => (
            <Calendar
              key={month.getTime()}
              month={month}
              today={today}
              locale={ru}
              weekStartsOn={1}
              showOutsideDays={false}
              hideNavigation
              disableNavigation
              {...(onSelect ? {
                mode: 'single' as const, selected, onSelect,
                disabled: (date: Date) => !details.has(localDateKey(date)),
              } : { mode: undefined })}
              components={{
                Day: props => {
                  const detail = details.get(localDateKey(props.day.date))
                  const cell = <Day {...props} />
                  if (!detail || props.modifiers.hidden) return cell
                  return (
                    <Tooltip>
                      <TooltipTrigger render={cell} />
                      <TooltipContent side="top">
                        <span className="grid gap-1 tabular-nums">
                          <strong>{format(props.day.date, 'd MMMM yyyy', { locale: ru })}</strong>
                          <span>{detail.status} · {detail.count} VPS</span>
                          <span>Прогноз на месяц <b>{detail.amount}</b></span>
                        </span>
                      </TooltipContent>
                    </Tooltip>
                  )
                },
              }}
              className="w-full bg-transparent p-0"
              classNames={{
                month: 'flex w-full flex-col gap-1',
                month_caption: 'text-center font-semibold first-letter:uppercase',
                weekday: 'flex-1 text-center text-xs text-muted-foreground font-normal',
                week: 'flex',
                day: 'renewal-date-cell',
                day_button: 'size-full min-w-0 p-0 text-[13px] text-inherit font-semibold disabled:font-normal disabled:opacity-100',
                disabled: 'text-muted-foreground',
                today: 'renewal-today',
              }}
              modifiers={modifiers}
              modifiersClassNames={{ overdue: 'renewal-overdue', soon: 'renewal-soon', later: 'renewal-later' }}
              formatters={{ formatCaption: date => format(date, 'LLLL yyyy', { locale: ru }) }}
              labels={{ labelGridcell: dayLabel, labelDayButton: dayLabel }}
            />
          ))}
        </div>
      </FramePanel>
    </Frame>
  )
}
