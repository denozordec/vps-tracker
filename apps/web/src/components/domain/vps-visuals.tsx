import { resolveCountryCode } from '@/lib/format'
import { locations, outlines } from '@/lib/vps-locations'
import type { Vps } from '@/types/entities'

// Natural Earth city centre, never an inferred street address or a lookup by IP.
export function LocationMap({ vps }: { vps: Vps }) {
  const centre = locations[vps.city?.trim() || '']
  if (!centre || centre[0] !== resolveCountryCode(vps.country)) return null
  const [code, x, y] = centre
  return (
    <div className="vps-location-map" role="img" aria-label={'Город на карте — ' + vps.city}>
      <svg viewBox={[x - 182, y - 66, 364, 132].join(' ')} preserveAspectRatio="xMidYMid slice" aria-hidden>
        {Object.entries(outlines).map(([id,path]) => (
          <path key={id} d={path} className={id === code ? 'is-location' : ''} vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      <div className="city-pin" aria-hidden />
      {vps.datacenter && <span className="city-label" title={vps.datacenter}>{vps.datacenter}</span>}
    </div>
  )
}
