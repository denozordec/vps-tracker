import { DataHint } from '@/components/data-hint'
import { useQuery } from '@tanstack/react-query'
import { Activity, ArrowRight } from 'lucide-react'
import { Link } from '@tanstack/react-router'

import { Badge } from '@/components/reui/badge'
import { Button } from '@cfdm/ui/components/button'
import { cn } from '@cfdm/ui/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@cfdm/ui/components/popover'

import { useSpaceId } from '@/lib/space'
import { STALE_SYNC_HOURS } from '@/lib/inventory-health'
import { dashboardStatsQueryOptions } from '@/queries/dashboard'

type Tone = 'er' | 'wn' | 'ok'

/** Одна проверка монитора: строка в списке проблем (если не ok) и плитка с полосой. */
type MonitorCheck = {
  id: string
  label: string
  value: string
  percent: number
  tone: Tone
  title: string
  text: string
  to: '/sync-journal' | '/settings/notifications' | '/accounts' | '/vps' | '/dashboard'
}

// text-warning/text-success на белом фоне не проходят контраст — *-foreground в светлой теме (как в KPI).
const TONE_TEXT: Record<Tone, string> = {
  er: 'text-destructive',
  wn: 'text-warning-foreground dark:text-warning',
  ok: 'text-success-foreground dark:text-success',
}
const TONE_BG: Record<Tone, string> = { er: 'bg-destructive', wn: 'bg-warning', ok: 'bg-success' }

/** Центр состояния в шапке. */
export function SystemMonitorPopover() {
  const { spaceId } = useSpaceId()
  const statsQ = useQuery({ ...dashboardStatsQueryOptions(spaceId), refetchInterval: 30_000 })
  const stats = statsQ.data
  const monitored = stats?.monitoredVpsCount ?? 0
  const downCount = stats?.downVpsCount ?? 0
  const issuesCount = stats?.issuesCount ?? 0
  const runwayDays = stats?.minRunwayDays
  const runwayLow = runwayDays != null && runwayDays < 14
  const lowBalance = (stats?.lowBalanceAccountCount ?? 0) > 0
  const staleSync = (stats?.staleSyncAccountCount ?? 0) > 0
  const failedSyncCount = stats?.failedSyncAccountCount ?? 0
  const failedNotifications = stats?.failedNotificationCount ?? 0
  const apiOk = !statsQ.isError
  const updatedAt = statsQ.dataUpdatedAt

  const checks: MonitorCheck[] = [
    {
      id: 'sync',
      label: 'Синхронизация',
      value: failedSyncCount > 0 ? String(failedSyncCount) : staleSync ? 'давно' : 'OK',
      percent: failedSyncCount > 0 || staleSync ? 35 : 100,
      tone: failedSyncCount > 0 ? 'er' : staleSync ? 'wn' : 'ok',
      title: failedSyncCount > 0 ? 'Ошибка синхронизации' : 'Данные устарели',
      text:
        failedSyncCount > 0
          ? `${failedSyncCount} акк. с ошибкой синхронизации`
          : staleSync ? `Нет успешных обновлений за ${STALE_SYNC_HOURS} ч` : 'Синхронизация актуальна',
      to: '/sync-journal',
    },
    {
      id: 'notifications',
      label: 'Уведомления',
      value: `${failedNotifications} шт.`,
      percent: Math.min(100, failedNotifications * 15),
      tone: failedNotifications > 0 ? 'wn' : 'ok',
      title: 'Уведомления не доставлены',
      text: failedNotifications ? `${failedNotifications} за 24 ч — проверьте Telegram / webhook` : 'За 24 ч ошибок доставки нет',
      to: '/settings/notifications',
    },
    {
      id: 'runway',
      label: 'Запас дней',
      value: runwayDays != null ? `${runwayDays} дн` : '—',
      percent: runwayDays == null ? 0 : Math.min(100, Math.round((runwayDays / 30) * 100)),
      tone: runwayLow || lowBalance ? 'wn' : 'ok',
      title: lowBalance ? 'Низкий баланс аккаунта' : 'Мало денег у хостера',
      text: runwayDays != null ? `Хватит примерно на ${runwayDays} дн` : lowBalance ? 'Баланс ниже порога' : 'Нет прогноза по балансу',
      to: '/accounts',
    },
    {
      id: 'vps-down',
      label: 'VPS down',
      value: monitored ? `${downCount} из ${monitored}` : String(downCount),
      percent: monitored ? Math.round(((monitored - downCount) / monitored) * 100) : 100,
      tone: downCount > 0 ? 'er' : 'ok',
      title: 'VPS недоступны',
      text: monitored ? `Доступно ${monitored - downCount} из ${monitored} VPS под наблюдением` : 'Нет VPS под наблюдением',
      to: '/vps',
    },
  ]
  const problems: Omit<MonitorCheck, 'label' | 'value' | 'percent'>[] = [
    ...(apiOk
      ? []
      : [{ id: 'api', tone: 'er' as const, title: 'API недоступно', text: 'Нет ответа от сервера', to: '/dashboard' as const }]),
    ...checks.filter((c) => c.tone !== 'ok'),
    ...(issuesCount > 0
      ? [
          {
            id: 'inventory',
            tone: 'wn' as const,
            title: 'Проблемы инвентаря',
            text: `${issuesCount} категор. на дашборде`,
            to: '/dashboard' as const,
          },
        ]
      : []),
  ]
  const errors = problems.filter((p) => p.tone === 'er').length
  const warnings = problems.length - errors
  const okCount = checks.filter((c) => c.tone === 'ok').length
  const status: Tone = errors > 0 ? 'er' : warnings > 0 ? 'wn' : 'ok'
  const statusLabel = status === 'er' ? 'Сбой' : status === 'wn' ? 'Внимание' : 'Норма'
  // Кнопка подсвечена, пока есть что смотреть; в норме — спокойный outline.
  const alert = status !== 'ok'

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            type="button"
            aria-label={`Монитор VPS Tracker: ${statusLabel.toLowerCase()}, ${errors} сбой, ${warnings} предупреждения`}
            className={cn(
              'relative h-8 gap-2 px-2 max-[760px]:w-8 max-[760px]:border-transparent max-[760px]:bg-transparent max-[760px]:px-0',
              alert && 'border-warning/40 bg-warning/10 hover:bg-warning/20 aria-expanded:bg-warning/20',
            )}
          />
        }
      >
        <Activity className={cn('size-4', alert ? 'text-warning' : 'text-success')} aria-hidden />
        <span
          className={cn('hidden text-sm font-medium min-[1000px]:inline', alert ? 'text-warning-foreground dark:text-warning' : 'text-success-foreground dark:text-success')}
        >
          {alert ? 'Внимание' : 'Норма'}
        </span>
        {alert ? (
          <>
            <span className="bg-destructive hidden size-4.5 min-w-4.5 items-center justify-center rounded-full px-1 text-xs font-semibold text-white min-[760px]:inline-flex">
              {problems.length}
            </span>
            <span
              className="bg-destructive ring-background absolute top-1 right-1 size-2 rounded-full ring-2 min-[760px]:hidden"
              aria-hidden
            />
          </>
        ) : null}
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-[24rem] max-w-[calc(100vw-1.5rem)] flex-col gap-2 p-2">
        <div className="flex items-start justify-between gap-2 px-1.5 pt-1.5">
          <div className="grid leading-tight">
            <b className="text-sm font-semibold">Монитор VPS Tracker</b>
            <span className="text-muted-foreground text-xs">
              {updatedAt ? `обновлено ${new Date(updatedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : 'загрузка…'}
            </span>
          </div>
          <Badge
            variant={status === 'er' ? 'destructive-light' : status === 'wn' ? 'warning-light' : 'success-light'}
            size="sm"
          >
            {statusLabel}
          </Badge>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {[
            { n: errors, l: 'сбой', t: 'er' as const },
            { n: warnings, l: 'предупреждения', t: 'wn' as const },
            { n: okCount, l: 'в норме', t: 'ok' as const },
          ].map((x) => (
            <span
              key={x.l}
              className="bg-muted/55 text-muted-foreground flex flex-col rounded-lg px-2.5 py-2 text-[11.5px]"
            >
              <b className={cn('text-lg leading-tight font-semibold tabular-nums', TONE_TEXT[x.t])}>{x.n}</b>
              {x.l}
            </span>
          ))}
        </div>
        {problems.length > 0 ? (
          <ul className="flex flex-col gap-0.5">
            {problems.map((p) => (
              <li key={p.id}>
                <Link
                  to={p.to}
                  className="hover:bg-muted/55 focus-visible:bg-muted/55 flex items-center gap-2.5 rounded-md px-1.5 py-2 outline-none"
                >
                  <span aria-hidden className={cn('size-2 shrink-0 rounded-full', TONE_BG[p.tone])} />
                  <span className="grid min-w-0 flex-1 leading-tight">
                    <b className="truncate text-[13px] font-medium">{p.title}</b>
                    <span className="text-muted-foreground truncate text-xs">{p.text}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="grid grid-cols-2 gap-1.5">
          {checks.map((c) => (
            <DataHint key={c.id} tip={c.text}>
              <div tabIndex={0} className="bg-muted/55 hover:bg-muted focus-visible:bg-muted hover:ring-1 hover:ring-ring/50 flex min-w-0 flex-col gap-1.5 rounded-lg px-3 py-2.5">
                <span className="text-muted-foreground text-xs leading-snug">{c.label}</span>
                <b className={cn('text-base font-semibold whitespace-nowrap tabular-nums', TONE_TEXT[c.tone])}>
                  {c.value}
                </b>
                <div className="bg-muted-foreground/25 mt-auto h-[3px] overflow-hidden rounded-full">
                  <i className={cn('block h-full rounded-full', TONE_BG[c.tone])} style={{ width: `${c.percent}%` }} />
                </div>
              </div>
            </DataHint>
          ))}
        </div>
        <Link
          to="/sync-journal"
          className="text-muted-foreground hover:text-foreground flex items-center justify-between px-1.5 pt-1 pb-0.5 text-sm transition-colors"
        >
          Журнал синхронизации
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </PopoverContent>
    </Popover>
  )
}
