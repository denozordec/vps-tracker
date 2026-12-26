import { Link } from '@tanstack/react-router'
import type { FxMode } from '@cfdm/shared/utils/finance'
import { MoneySum } from '@cfdm/shared/utils/money'
import { ArrowUpRightIcon, CopyIcon } from 'lucide-react'

import { Button } from '@cfdm/ui/components/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@cfdm/ui/components/sheet'
import { DetailPanel } from '@/components/reui-kit/detail-panel'
import { IconTile } from '@/components/reui/icon-tile'
import { transactionAmounts } from '@/lib/chart-analytics'
import { copyText } from '@/lib/clipboard'
import type { Entry } from '@/lib/finance-journal'
import type { DataSnapshot, RatesData } from '@/types/entities'
import { journalAmount, journalDate, journalOperation } from './finance-journal'

interface TransactionSheetProps {
  row: Entry | null
  snapshot: DataSnapshot
  rates: RatesData | null
  mode?: FxMode
  onClose: () => void
}

function Identifier({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="flex items-center justify-end gap-1">
        <span className="min-w-0 font-mono select-all">{value}</span>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Скопировать ${label}`}
          onClick={() => void copyText(value, 'ID скопирован')}>
          <CopyIcon className="size-3.5" aria-hidden />
        </Button>
      </dd>
    </div>
  )
}

export function TransactionSheet({ row, snapshot, rates, mode, onClose }: TransactionSheetProps) {
  if (!row) return null
  const { Icon, label } = journalOperation(row)
  const { accounts, providerById, transactionCurrency, transactionRate, base: appBase } = transactionAmounts(snapshot, rates, mode)
  const currency = transactionCurrency(row)
  const base = row.currentBase ?? appBase
  const rate = row.currentRate === undefined ? transactionRate(row) : row.currentRate
  const account = accounts.get(row.providerAccountId)
  const provider = account && providerById.get(account.providerId)
  const vpsId = 'vpsId' in row && row.vpsId
  const vps = vpsId && snapshot.vps.find(v => v.id === vpsId)

  return (
    <Sheet defaultOpen onOpenChangeComplete={open => { if (!open) onClose() }}>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        <SheetHeader className="flex-row items-center gap-3 border-b pr-12">
          <IconTile aria-hidden><Icon /></IconTile>
          <div>
            <SheetTitle>{label}</SheetTitle>
            <SheetDescription><time dateTime={row.date}>{journalDate(row.date)}</time></SheetDescription>
          </div>
        </SheetHeader>
        <DetailPanel className="min-h-0 overflow-y-auto px-4 pb-5">
          <DetailPanel.Section title="Сумма операции">
            <dl className="transaction-facts">
              <div>
                <dt>{currency === base ? 'В базовой валюте' : 'Исходная сумма'} · {currency}</dt>
                <dd className="text-base font-semibold">{journalAmount(row, currency)}</dd>
              </div>
              {currency !== base && (
                <div>
                  <dt>{mode === 'historical' ? 'На дату операции' : 'В базовой валюте'} · {base}</dt>
                  <dd>{journalAmount(row, base, new MoneySum().add(row.amount, rate).rounded())}</dd>
                </div>
              )}
            </dl>
          </DetailPanel.Section>
          <DetailPanel.Section title="Реквизиты">
            <dl className="transaction-facts">
              <Identifier label="ID операции" value={row.id} />
              {row.serviceFrom && row.serviceUntil && <div>
                <dt>Период услуги</dt>
                <dd>{journalDate(row.serviceFrom)} – {journalDate(row.serviceUntil)}</dd>
              </div>}
              {'externalId' in row && row.externalId && <Identifier label="ID у хостера" value={row.externalId} />}
              <div><dt>Провайдер</dt><dd>{provider?.name || '—'}</dd></div>
              <div><dt>Аккаунт</dt><dd>{account?.name || row.providerAccountId || '—'}</dd></div>
              {vpsId && (
                <div>
                  <dt>VPS</dt>
                  <dd>
                    {vps ? (
                      <Link to="/vps/$vpsId" params={{ vpsId }} onClick={onClose}
                        className="inline-flex max-w-full items-center gap-1.5 hover:underline">
                        <span className="min-w-0">
                          {vps.dns || vps.ip || vpsId}
                          {vps.dns && vps.ip && <span className="block font-mono text-xs text-muted-foreground">{vps.ip}</span>}
                        </span>
                        <ArrowUpRightIcon className="size-3.5 shrink-0" aria-hidden />
                      </Link>
                    ) : vpsId}
                  </dd>
                </div>
              )}
            </dl>
          </DetailPanel.Section>
          {row.note?.trim() && (
            <DetailPanel.Section title="Заметка">
              <p className="px-1 text-[13px] wrap-anywhere whitespace-pre-wrap">{row.note}</p>
            </DetailPanel.Section>
          )}
        </DetailPanel>
      </SheetContent>
    </Sheet>
  )
}
