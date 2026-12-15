import { DataHint } from '@/components/data-hint'
import { Link } from '@tanstack/react-router'
import { CopyIcon, ServerIcon } from 'lucide-react'
import { siDebian, siUbuntu } from 'simple-icons'
import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/reui/badge'
import { SectionMark } from '@/components/section-mark'
import { copyText } from '@/lib/clipboard'
import { vpsStatusLabel } from '@/lib/format'
import { calendarDaysBetween } from '@/lib/paid-until'
import { vpsHealth } from '@/lib/vps-details'
import { summarizeHealth } from '@/lib/vps-inventory'
import type { Vps } from '@/types/entities'

const healthLabels = { up: 'Доступен', down: 'Недоступен', unknown: 'Нет данных', disabled: 'Без проверки' }
const dayFormat = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short', year: 'numeric' })
const relative = new Intl.RelativeTimeFormat('ru', { numeric: 'auto' })

export function InventoryTitle({ rows }: { rows: Vps[] }) {
  const { up, down, disabled, unknown } = summarizeHealth(rows)
  return (
    <div className="inventory-title">
      <SectionMark kind="vps" />
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Виртуальные серверы</h2>
        <div className="inventory-health" aria-label="Мониторинг выбранных по фильтрам серверов">
          {rows.length === 0 ? 'Нет совпадений' : <>
            <span data-health="up">Доступны <b>{up}</b></span>
            <span data-health={down > 0 ? 'down' : undefined}>Недоступны <b>{down}</b></span>
            {disabled > 0 && <span>Без мониторинга <b>{disabled}</b></span>}
            {unknown > 0 && <span>Нет данных <b>{unknown}</b></span>}
          </>}
        </div>
      </div>
    </div>
  )
}

export function ServerIdentity({ vps }: { vps: Vps }) {
  const os = vps.os?.toLowerCase()
  const brand = os?.startsWith('debian') ? siDebian : os?.startsWith('ubuntu') ? siUbuntu : null
  return (
    <div className="inventory-host">
      <DataHint tip={vps.os}>
        <span className="text-muted-foreground">
          {brand ? <svg className="size-4" viewBox="0 0 24 24" fill="currentColor" role="img" aria-label={vps.os}>
            <path d={brand.path} />
          </svg> : <ServerIcon className="size-4" aria-hidden />}
        </span>
      </DataHint>
      <div className="flex min-w-0 flex-col items-start gap-0.5">
        <DataHint tip={[vps.dns, vps.purpose].filter(Boolean).join(' · ')}>
          <Link to="/vps/$vpsId" params={{ vpsId: vps.id }} className="max-w-full truncate font-semibold hover:underline">
            {vps.dns || vps.ip || 'VPS'}
          </Link>
        </DataHint>
        {vps.ip && <button className="inventory-ip" type="button" aria-label={'Скопировать IP ' + vps.ip}
          onClick={() => void copyText(vps.ip, 'IP скопирован')}>
          <span className="truncate">{vps.dns ? vps.ip : 'Скопировать IP'}</span><CopyIcon className="size-3" aria-hidden />
        </button>}
      </div>
    </div>
  )
}

export function Availability({ vps, secondary = false }: { vps: Vps; secondary?: boolean }) {
  const health = vpsHealth(vps)
  return (
    <DataHint tip={health === 'disabled' && 'Мониторинг отключён'}>
      <span className="inventory-availability" data-health={health}>
        {secondary && <span className="sr-only">Мониторинг </span>}
        {health === 'down' || (health === 'up' && !secondary)
          ? <StatusBadge status={health} label={healthLabels[health]} />
          : healthLabels[health]}
      </span>
    </DataHint>
  )
}

export function ServiceStatus({ vps, showHealth }: { vps: Vps; showHealth: boolean }) {
  return (
    <div className="flex flex-col items-start gap-0.5">
      <StatusBadge status={vps.status} label={vpsStatusLabel(vps.status)} />
      {showHealth && <Availability vps={vps} secondary />}
      {vps.access === 'shared' && <span className="text-xs text-muted-foreground">Общий доступ</span>}
    </div>
  )
}

export function ServerTerm({ date, daily, upcoming }: { date?: Date | null; daily: boolean; upcoming?: boolean }) {
  if (!date) return <span className="text-muted-foreground">—</span>
  const days = calendarDaysBetween(date, new Date())
  const urgency = days < 0 ? 'overdue' : days <= 7 ? 'soon' : undefined
  const detail = daily ? 'Прогноз' : relative.format(days, 'day')
  return (
    <div className="inventory-term" data-urgency={urgency}>
      <span>{upcoming ? date.toLocaleDateString('ru', { day: 'numeric', month: 'short' }) :
        dayFormat.format(date).replace(/\s*г\.$/, '')}</span>
      {urgency
        ? <Badge variant={urgency === 'overdue' ? 'destructive-light' : 'warning-light'}>
          {upcoming && !daily ? days === 2 ? '2 дня' : detail.replace(/^через /, '') : detail}
        </Badge>
        : <span className="text-xs font-normal text-muted-foreground">{detail}</span>}
    </div>
  )
}
