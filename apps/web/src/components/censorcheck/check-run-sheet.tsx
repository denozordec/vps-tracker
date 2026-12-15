import { ShieldAlertIcon } from 'lucide-react'
import { ProbeDetails, probeGroup } from '@/components/censorcheck/probe-layout'
import { ServiceGlyph } from './service-icons'
import { useQuery } from '@tanstack/react-query'

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@cfdm/ui/components/sheet'
import { DetailPanel } from '@/components/reui-kit/detail-panel'
import { StatusBadge } from '@/components/status-badge'
import { censorcheckRunQueryOptions } from '@/queries/censorcheck'
import {
  CENSORCHECK_STATUS_LABELS,
  formatCheckedAt,
  formatVpsResources,
  type CensorcheckRunDto,
} from './types'

interface CheckRunSheetProps {
  run: CensorcheckRunDto | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function CheckRunSheet({ run, open, onOpenChange }: CheckRunSheetProps) {
  const needFetch = Boolean(run && !run.results)
  const { data: fetched } = useQuery({
    ...censorcheckRunQueryOptions(needFetch ? run?.id ?? null : null),
  })
  const detail = run?.results ? run : fetched ?? run
  const title = detail?.vps?.dns || detail?.probePublicIp || 'Проверка'

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            {detail ? formatCheckedAt(detail.createdAt) : 'Загрузка…'}
          </SheetDescription>
        </SheetHeader>
        {detail ? (
          <DetailPanel className="min-h-0 overflow-y-auto px-4 pb-5">
            <ProbeDetails run={detail} />
            <DetailPanel.Section title="Результат проверки">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  status={detail.status}
                  label={CENSORCHECK_STATUS_LABELS[detail.status] ?? detail.status}
                />
                {detail.vps ? (
                  <span className="text-muted-foreground text-[13px]">
                    {formatVpsResources(detail.vps.vcpu, detail.vps.ramGb, detail.vps.diskGb)}
                  </span>
                ) : null}
              </div>
            </DetailPanel.Section>
            <DetailPanel.Section title="Сервисы">
              <div className="flex flex-col divide-y">
                {(detail.results ?? []).map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <ServiceGlyph serviceKey={item.serviceKey} className="text-muted-foreground" />
                      <div className="flex min-w-0 flex-col">
                        <span className="wrap-anywhere text-[13px] font-medium">{item.serviceLabel}</span>
                        <span className="text-muted-foreground text-xs">
                          {probeGroup(item.category)}{item.httpStatus != null && ` · HTTP ${item.httpStatus}`}
                        </span>
                      </div>
                    </div>
                    <StatusBadge
                      status={item.status}
                      label={CENSORCHECK_STATUS_LABELS[item.status] ?? item.status}
                    />
                  </div>
                ))}
              </div>
            </DetailPanel.Section>
          </DetailPanel>
        ) : (
          <div className="text-muted-foreground flex items-center gap-2 p-4 text-sm">
            <ShieldAlertIcon className="size-4" />
            Нет данных прогона
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
