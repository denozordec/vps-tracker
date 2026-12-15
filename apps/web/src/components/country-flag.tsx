import { cn } from '@cfdm/ui/lib/utils'
import { getCountryFlagUrl, resolveCountryCode } from '@/lib/format'

interface CountryFlagProps {
  code?: string
  country?: string
  className?: string
}

export function CountryFlag({ code, country, className }: CountryFlagProps) {
  const resolvedCode = code ?? resolveCountryCode(country)
  if (!resolvedCode) return null
  const flag = {
    RU: 'linear-gradient(white 33%,#1644b7 33% 67%,#e1353d 67%)',
    NL: 'linear-gradient(#b32439 33%,white 33% 67%,#25458a 67%)',
    DE: 'linear-gradient(#111 33%,#e21e25 33% 67%,#ffce00 67%)',
    SE: 'linear-gradient(transparent 40%,#fecc00 40% 60%,transparent 60%),linear-gradient(90deg,#006aa7 28%,#fecc00 28% 46%,#006aa7 46%)',
    FI: 'linear-gradient(transparent 37%,#003580 37% 63%,transparent 63%),linear-gradient(90deg,white 25%,#003580 25% 48%,white 48%)',
  }[resolvedCode.toUpperCase()]
  const classes = cn('inline-block size-4 shrink-0 rounded-full', className)
  if (flag) return <span aria-hidden className={classes} style={{ background: flag }} />
  const url = getCountryFlagUrl(resolvedCode)
  return url ? <img src={url} alt="" className={cn(classes, 'object-cover')} /> : null
}
