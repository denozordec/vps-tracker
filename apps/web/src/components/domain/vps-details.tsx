import { useMemo, useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import {
  ArrowRightIcon, CheckIcon, CircleAlertIcon, CpuIcon, CreditCardIcon, FolderKanbanIcon, GlobeIcon,
  HistoryIcon, MapPinIcon, RefreshCwIcon, ShieldCheckIcon, StickyNoteIcon, WalletIcon, type LucideIcon,
} from 'lucide-react'
import { siDebian, siUbuntu } from 'simple-icons'
import { Button } from '@cfdm/ui/components/button'
import { isLowBalance } from '@cfdm/shared/utils/inventory-health'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import { Frame, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame'
import { IconTile } from '@/components/reui/icon-tile'
import { Badge } from '@/components/reui/badge'
import { Timeline, TimelineItem, TimelineIndicator, TimelineSeparator, TimelineHeader, TimelineContent } from '@/components/reui/timeline'
import { StatusBadge } from '@/components/status-badge'
import { CountryFlag } from '@/components/country-flag'
import { VpsDomainsCell } from '@/components/integrations/vps-domains-cell'
import { LocationMap } from '@/components/domain/vps-visuals'
import { journalColumns, journalDate, journalOperation } from '@/components/domain/finance-journal'
import { recentRange } from '@/components/domain/journal-filters'
import { TransactionSheet } from '@/components/domain/transaction-sheet'
import { balanceReconciliation } from '@/lib/balance-reconciliation'
import { transactionAmounts } from '@/lib/chart-analytics'
import { calendarDate } from '@/lib/paid-until'
import { formatSyncSummaryLine } from '@/lib/inventory-health'
import { accountSyncUiReady } from '@/lib/billmanager'
import { syncTime, type VpsDetails } from '@/lib/vps-details'
import {
  effectiveVpsTariffCurrency, environmentLabel, formatCurrency, formatRelativeTime,
  localDateKey, tariffTypeLabel, vpsTariffMonthlyBurn, vpsTariffRateAmount,
} from '@/lib/format'
import type { DataSnapshot, Payment, RatesData } from '@/types/entities'

type Props = { detail: VpsDetails }
const syncLabels = { ok: 'Успешно', error: 'Ошибка', running: 'Выполняется' }
const relative = new Intl.RelativeTimeFormat('ru', { numeric: 'auto' })
const paymentMonth = new Intl.DateTimeFormat('ru', { month: 'long', year: 'numeric' })

// ReUI PRO · Member Detail / Business Verification. One Frame per group of facts.
function Section({ title, icon: Icon, aside, children }: {
  title: string; icon: LucideIcon; aside?: ReactNode; children: ReactNode
}) {
  return (
    <Frame dense spacing="sm">
      <FrameHeader className="flex-row items-center gap-2.5">
        <IconTile size="sm" aria-hidden><Icon /></IconTile>
        <FrameTitle>{title}</FrameTitle>
        {aside}
      </FrameHeader>
      <FramePanel className="flex flex-col p-0">{children}</FramePanel>
    </Frame>
  )
}

function Fact({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div className="vps-fact">
      <dt>{label}</dt>
      <dd>{children == null || children === '' ? <span className="font-normal text-muted-foreground">—</span> : children}</dd>
    </div>
  )
}

function Configuration({ detail: { vps, health } }: Props) {
  const os = vps.os?.toLowerCase()
  const brand = os?.startsWith('debian') ? siDebian : os?.startsWith('ubuntu') ? siUbuntu : null
  const specs = [
    ['Процессор', vps.vcpu, 'vCPU'],
    ['Память', vps.ramGb, 'ГБ'],
    [['Диск', vps.diskType].filter(Boolean).join(' '), vps.diskGb, 'ГБ'],
    ['Трафик', vps.bandwidthTb, 'ТБ'],
  ] as const
  return (
    <Section title="Конфигурация" icon={CpuIcon} aside={vps.status === 'active' && (
      <Button className="ml-auto" size="sm" variant="ghost" nativeButton={false}
        render={<Link to="/tariffs" search={{ view: 'match', vpsId: vps.id }} />}>
        Подбор тарифа<ArrowRightIcon data-icon="inline-end" />
      </Button>
    )}>
      <dl className="vps-specs">
        {specs.map(([label, value, unit]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={value ? undefined : 'text-muted-foreground'}>{value ? value.toLocaleString('ru-RU') + ' ' + unit : '—'}</dd>
          </div>
        ))}
      </dl>
      <dl className="vps-facts">
        <Fact label="Операционная система">
          {brand && <svg viewBox="0 0 24 24" className="size-4 shrink-0" fill={'#' + brand.hex} aria-hidden><path d={brand.path} /></svg>}
          {vps.os || '—'}
        </Fact>
        <Fact label="Виртуализация">{vps.virtualization}</Fact>
        <Fact label="Мониторинг">
          {health === 'up' || health === 'down' ? (
            <StatusBadge status={health} label={health === 'up' ? 'Доступен' : 'Недоступен'} />
          ) : <span className="font-normal text-muted-foreground">{health === 'disabled' ? 'Отключён' : 'Нет данных'}</span>}
        </Fact>
        <Fact label="Резервное копирование">
          {vps.backupEnabled == null ? null : vps.backupEnabled
            ? <StatusBadge status="active" label="Включено" />
            : <span className="font-normal text-muted-foreground">Отключено</span>}
        </Fact>
      </dl>
    </Section>
  )
}

function Placement({ detail: { vps, provider, account, sync }, pendingHistory }: Props & { pendingHistory?: boolean }) {
  const last = sync[0]
  return (
    <Section title="Размещение" icon={MapPinIcon}
      aside={<span className="ml-auto flex min-w-0 items-center gap-2 text-right text-[13px]">
        <CountryFlag country={vps.country} />{[vps.city, vps.country].filter(Boolean).join(', ')}
      </span>}>
      <LocationMap vps={vps} />
      <dl className="vps-facts">
        <Fact label="Дата-центр"><span className="font-mono">{vps.datacenter || '—'}</span></Fact>
        <Fact label="Хостер">{provider?.name}</Fact>
        <Fact label="Аккаунт">{account?.name}</Fact>
        <Fact label="Синхронизация">
          {pendingHistory ? '—' : last ? <>
            <span className="text-xs font-normal text-muted-foreground">{formatRelativeTime(syncTime(last))}</span>
            <StatusBadge size="default" status={last.status} label={syncLabels[last.status]} />
          </> : <span className="font-normal text-muted-foreground">Нет данных</span>}
        </Fact>
      </dl>
    </Section>
  )
}

function Membership({ detail: { vps, project, fields } }: Props) {
  return (
    <Section title="Сведения о VPS" icon={FolderKanbanIcon}>
      <dl className="vps-facts">
        <Fact label="Проект">
          {project?.color && <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />}
          {project?.name || vps.project || 'Без проекта'}
        </Fact>
        <Fact label="Окружение">{vps.environment && <Badge variant="outline">{environmentLabel(vps.environment)}</Badge>}</Fact>
        {fields.map(({ label, value }) => <Fact key={label} label={label}>{value}</Fact>)}
        <Fact label="ID у хостера">{vps.externalId}</Fact>
        <Fact label="Дата создания">{vps.createdAt && journalDate(vps.createdAt)}</Fact>
      </dl>
    </Section>
  )
}

export function Overview({ detail, pendingHistory }: Props & { pendingHistory?: boolean }) {
  const { vps, domains } = detail
  return (
    <div className="vps-layout">
      <Configuration detail={detail} />
      <Placement detail={detail} pendingHistory={pendingHistory} />
      <Section title="Сеть и доступ" icon={GlobeIcon}>
        <dl className="vps-facts">
          <Fact label="IPv4"><span className="font-mono">{vps.ip || '—'}</span></Fact>
          <Fact label="IPv6">{vps.ipv6 ? <span className="font-mono">{vps.ipv6}</span> : <span className="font-normal text-muted-foreground">Не назначен</span>}</Fact>
          {!!vps.additionalIps?.length && <Fact label="Другие адреса"><span className="font-mono">{vps.additionalIps.join(', ')}</span></Fact>}
          <Fact label="DNS"><span className="font-mono">{vps.dns || '—'}</span></Fact>
          <Fact label="Порт SSH">{vps.sshPort ?? 22}</Fact>
          <Fact label="Домены CFDM">
            {pendingHistory ? '—' : domains.length ? <VpsDomainsCell domains={domains} /> : <span className="font-normal text-muted-foreground">Нет привязок</span>}
          </Fact>
        </dl>
      </Section>
      <Membership detail={detail} />
    </div>
  )
}

export function Finance({ detail, snapshot, rates }: Props & { snapshot: DataSnapshot; rates: RatesData | null }) {
  const { vps, account, provider, payments, days, paidUntil } = detail
  const [paymentId, setPaymentId] = useState<string | null>(null)
  const money = useMemo(() => transactionAmounts(snapshot, rates), [snapshot, rates])
  const columns = journalColumns<Payment>(money, () => null, undefined, p => setPaymentId(p.id))
    .filter(c => c.key !== 'actions')
  const { from, to } = recentRange()
  const balance = useMemo(() => account && balanceReconciliation(snapshot).find(row => row.id === account.id),
    [snapshot, account])
  const currency = effectiveVpsTariffCurrency(vps, provider)
  const rate = vpsTariffRateAmount(vps)
  const daily = vps.tariffType === 'daily'
  const sums = new Map<string, number>()
  for (const p of payments) sums.set(p.currency, (sums.get(p.currency) ?? 0) + p.amount)
  return (
    <div className="vps-layout vps-finance">
      <Section title="Расходы VPS" icon={CreditCardIcon} aside={
        <Button className="ml-auto" size="sm" variant="ghost" nativeButton={false}
          render={<Link to="/payments" search={{ vps: vps.id }} />}>
          Все платежи<ArrowRightIcon data-icon="inline-end" />
        </Button>
      }>
        <dl className="vps-facts">
          <Fact label={tariffTypeLabel(vps.tariffType) + ' тариф'}>{rate > 0 ? formatCurrency(rate, currency) : null}</Fact>
          {daily && rate > 0 && <Fact label="Оценка на 30 дней">{formatCurrency(vpsTariffMonthlyBurn(vps), currency)}</Fact>}
          <Fact label={daily ? 'Прогноз до' : 'Оплачено до'}>
            {paidUntil && days != null && <>
              <time dateTime={localDateKey(paidUntil)}>{journalDate(localDateKey(paidUntil))}</time>
              {days <= 7
                ? <Badge variant={days < 0 ? 'destructive-light' : 'warning-light'}>{relative.format(days, 'day')}</Badge>
                : <span className="text-xs font-normal text-muted-foreground">{relative.format(days, 'day')}</span>}
            </>}
          </Fact>
        </dl>
        {payments.length ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/40 px-4 py-3">
            <span className="text-sm font-medium">Списано за всё время</span>
            <div className="flex flex-wrap gap-x-3 text-lg font-semibold tabular-nums">
              {Array.from(sums, ([cur, value]) => <span key={cur}>{formatCurrency(value, cur)}</span>)}
            </div>
          </div>
        ) : <p className="border-t px-4 py-4 text-sm text-muted-foreground">
          По этому VPS нет отдельных платежей. Пополнения и общие списания аккаунта в расходы VPS не входят.
        </p>}
      </Section>
      <Section title="Баланс аккаунта" icon={WalletIcon} aside={account && (
        <Button className="ml-auto" size="sm" variant="ghost" nativeButton={false}
          render={<Link to="/balance" search={{ account: account.id }} />}>
          Журнал<ArrowRightIcon data-icon="inline-end" />
        </Button>
      )}>
        {account && balance ? <>
          <dl className="vps-facts vps-balance">
            <Fact label="Хостер">{provider?.name}</Fact>
            <Fact label="Аккаунт">{account.name}</Fact>
            <Fact label="У хостера">
              {balance.api == null ? null : <>
                {isLowBalance(account) && <Badge variant="warning-light">Ниже порога</Badge>}
                <strong className="font-semibold">{formatCurrency(balance.api, balance.currency)}</strong>
              </>}
            </Fact>
            <Fact label="По журналу">{balance.ledger == null ? null : formatCurrency(balance.ledger, balance.currency)}</Fact>
            <Fact label="Обновлено">{balance.updatedAt && <time dateTime={balance.updatedAt}>
              {formatRelativeTime(balance.updatedAt)}
            </time>}</Fact>
            <Fact label="Сверка">
              <Badge variant={balance.status === 'mismatch' ? 'warning-light' : balance.status === 'ok' ? 'success-light' : 'outline'}>
                {balance.label}
              </Badge>
              {balance.difference != null && balance.difference !== 0 &&
                <span>{balance.difference > 0 && '+'}{formatCurrency(balance.difference, balance.currency)}</span>}
            </Fact>
          </dl>
          {daily && <p className="border-t px-4 py-3 text-xs leading-relaxed text-muted-foreground">
            Прогноз учитывает общий остаток и тарифы всех активных VPS с посуточной оплатой на этом аккаунте.
          </p>}
        </> : <p className="p-4 text-sm text-muted-foreground">Аккаунт хостера недоступен.</p>}
      </Section>
      {payments.length > 0 && (
        <section className="col-span-full min-w-0" aria-label="Платежи за VPS">
          <ResourcePage<Payment>
            key={vps.id}
            className="finance-journal"
            columns={columnDefFromDataGrid(columns)}
            data={payments}
            getRowId={p => p.id}
            initialSorting={[{ id: 'date', desc: true }]}
            inventory={{
              placeholder: 'ID, дата, сумма, заметка…',
              search: p => [p.id, p.externalId, p.date, journalDate(p.date), journalOperation(p).label,
                money.accounts.get(p.providerAccountId)?.name, p.amount, formatCurrency(p.amount, p.currency), p.currency, p.note],
              facets: [
                { label: 'Месяц', value: p => {
                  const date = calendarDate(p.date)
                  return date ? paymentMonth.format(date) : 'Без даты'
                } },
                { label: 'Операция', value: p => journalOperation(p).label },
                { label: 'Валюта', value: p => p.currency },
              ],
              segments: [{ label: 'За 30 дней', test: p => {
                const date = calendarDate(p.date)
                const day = date && localDateKey(date)
                return !!day && day >= from && day <= to
              } }],
            }}
          />
        </section>
      )}
      <TransactionSheet row={payments.find(p => p.id === paymentId) ?? null}
        snapshot={snapshot} rates={rates} onClose={() => setPaymentId(null)} />
    </div>
  )
}

export function Notes({ detail }: Props) {
  const notes = detail.vps.notes?.trim()
  return (
    <div className="vps-layout items-start">
      <Section title="Заметки" icon={StickyNoteIcon}>
        <p className={'p-5 text-sm leading-relaxed whitespace-pre-wrap ' + (notes ? '' : 'text-muted-foreground')}>
          {notes || 'Нет заметок'}
        </p>
      </Section>
      <Membership detail={detail} />
    </div>
  )
}

const stamp = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export function Synchronization({ detail }: Props) {
  const { account, provider, sync, protectedFields } = detail
  const lastOk = account?.lastOkSyncAt || sync.find(row => row.status === 'ok')?.finishedAt
  const ready = account && accountSyncUiReady(account, provider)
  return (
    <div className="vps-layout items-start">
      <Section title="История синхронизации аккаунта" icon={HistoryIcon}>
        {sync.length ? (
          <Timeline value={0} className="p-5">
            {sync.map((r, i) => {
              const time = new Date(syncTime(r))
              const Icon = r.status === 'error' ? CircleAlertIcon : r.status === 'ok' ? CheckIcon : RefreshCwIcon
              return (
                <TimelineItem step={i + 1} key={r.id}>
                  <TimelineHeader className="flex flex-wrap items-center justify-between gap-2">
                    <TimelineSeparator />
                    <TimelineIndicator className="flex size-5 items-center justify-center border-none">
                      <Icon className={r.status === 'error' ? 'text-destructive' : r.status === 'ok' ? 'vps-positive' : 'text-muted-foreground'} />
                    </TimelineIndicator>
                    <span className="text-sm font-medium">{syncLabels[r.status]}</span>
                    {Number.isFinite(time.getTime()) && <time className="text-xs text-muted-foreground tabular-nums" dateTime={syncTime(r)}>{stamp.format(time)}</time>}
                  </TimelineHeader>
                  <TimelineContent className="mt-1">
                    {r.error || formatSyncSummaryLine(r.summary) || formatRelativeTime(syncTime(r))}
                  </TimelineContent>
                </TimelineItem>
              )
            })}
          </Timeline>
        ) : <p className="p-5 text-sm text-muted-foreground">В журнале аккаунта нет записей.</p>}
      </Section>
      <div className="flex flex-col gap-4">
        <Section title="Подключение" icon={RefreshCwIcon}>
          <dl className="vps-facts">
            <Fact label="Хостер">{provider?.name}</Fact>
            <Fact label="Аккаунт">{account?.name}</Fact>
            <Fact label="Источник">{provider?.apiType === 'billmanager' ? 'BILLmanager' : ready ? provider?.apiType : 'Не настроен'}</Fact>
            <Fact label="Успешное обновление">{lastOk ? formatRelativeTime(lastOk) : <span className="font-normal text-muted-foreground">Нет данных</span>}</Fact>
          </dl>
        </Section>
        <Section title="Защита от перезаписи" icon={ShieldCheckIcon}>
          {protectedFields.length
            ? <ul className="flex flex-wrap gap-2 p-4">{protectedFields.map(label => <li key={label}><Badge variant="outline">{label}</Badge></li>)}</ul>
            : <p className="p-4 text-sm leading-relaxed text-muted-foreground">
              {ready ? 'При синхронизации хостер может обновить все поля, для которых настроен импорт.' : 'Защищённых полей нет.'}
            </p>}
        </Section>
      </div>
    </div>
  )
}
