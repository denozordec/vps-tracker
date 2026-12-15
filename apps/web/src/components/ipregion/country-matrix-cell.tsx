import { Badge } from '@/components/reui/badge'
import { CountryFlag } from '@/components/country-flag'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@cfdm/ui/components/tooltip'
import { canonicalizeCountryValue } from '@cfdm/shared/contracts/ipregion'
import { COUNTRY_BY_CODE } from '@cfdm/shared/geo'
import { countryBadgeText } from './geo-filters'
import { IPREGION_STATUS_LABELS, formatCheckedAt } from './types'

const STATUS_VARIANT: Record<
  string,
  'success-light' | 'outline' | 'destructive-light' | 'warning-light'
> = {
  ok: 'success-light',
  denied: 'destructive-light',
  rate_limit: 'warning-light',
  server_error: 'warning-light',
}

function countryLabel(code: string | null | undefined): string {
  if (!code) return ''
  const iso = canonicalizeCountryValue(code).country ?? code
  return COUNTRY_BY_CODE[iso.toUpperCase()]?.name ?? iso
}

function formatTipCountry(value: string | null | undefined): string | null {
  const parsed = canonicalizeCountryValue(value)
  const iso = parsed.country
  const name = iso ? countryLabel(iso) : ''
  const parts = [iso, parsed.iata, name && name !== iso ? name : null].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

/** Compact ISO cell — preview: https://reui.io/docs/components/base/badge · data-grid-base-4 */
export function CountryMatrixCell({
  status,
  countryIpv4,
  countryIpv6,
  serviceLabel,
  vpsLabel,
  checkedAt,
  onSelect,
  expected,
}: {
  /** Ожидаемая страна (большинство сервисов в строке) — отличие подсвечивается как расхождение. */
  expected?: string | null
  status?: string | null
  countryIpv4?: string | null
  countryIpv6?: string | null
  serviceLabel: string
  vpsLabel: string
  checkedAt?: string
  onSelect?: () => void
}) {
  const stored = countryIpv4 || countryIpv6 || null
  const badgeIso = countryBadgeText(stored)
  const statusLabel = status ? (IPREGION_STATUS_LABELS[status] ?? status) : 'Нет результата'
  const display = status === 'ok' && badgeIso ? badgeIso : status ? (IPREGION_STATUS_LABELS[status] ?? status) : '—'
  const mismatch = status === 'ok' && Boolean(badgeIso) && Boolean(expected) && badgeIso !== expected
  const variant =
    status === 'ok' && badgeIso
      ? mismatch
        ? 'warning-light'
        : 'outline'
      : status
        ? (STATUS_VARIANT[status] ?? 'outline')
        : 'outline'
  const tip = [
    mismatch ? `Расхождение: большинство сервисов видят ${expected}` : null,
    serviceLabel,
    vpsLabel,
    formatTipCountry(stored) ?? statusLabel,
    countryIpv4 ? `IPv4 ${countryIpv4}` : null,
    countryIpv6 ? `IPv6 ${countryIpv6}` : null,
    checkedAt ? formatCheckedAt(checkedAt) : null,
  ]
    .filter(Boolean)
    .join(' · ')

  const badge = !status || status === 'na' ? (
    <span className="text-xs text-muted-foreground">{display}</span>
  ) : (
    <Badge variant={variant} radius="full" aria-label={tip} className="gap-1 tabular-nums">
      {status === 'ok' && badgeIso ? <CountryFlag code={badgeIso} className="size-3.5" /> : null}
      {display}
    </Badge>
  )

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={tip}
            onClick={(event) => {
              if (!onSelect) return
              event.stopPropagation()
              onSelect()
            }}
          />
        }
      >
        {badge}
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  )
}
