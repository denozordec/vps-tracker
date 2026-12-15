import dashboard from '@/assets/sections/dashboard.webp'
import vps from '@/assets/sections/vps.webp'
import projects from '@/assets/sections/projects.webp'
import topology from '@/assets/sections/topology.webp'
import geo from '@/assets/sections/geo.webp'
import blocking from '@/assets/sections/blocking.webp'
import providers from '@/assets/sections/providers.webp'
import accounts from '@/assets/sections/accounts.webp'
import tariffs from '@/assets/sections/tariffs.webp'
import payments from '@/assets/sections/payments.webp'
import balance from '@/assets/sections/balance.webp'
import reports from '@/assets/sections/reports.webp'
import resources from '@/assets/sections/resources.webp'
import renewals from '@/assets/sections/renewals.webp'
import syncJournal from '@/assets/sections/sync-journal.webp'
import audit from '@/assets/sections/audit.webp'
import spaces from '@/assets/sections/spaces.webp'
import settings from '@/assets/sections/settings.webp'

const illustrations = {
  dashboard, vps, projects, topology, geo, blocking,
  providers, accounts, tariffs, payments, balance, reports,
  resources, renewals, 'sync-journal': syncJournal, audit, spaces, settings,
}

export type SectionKind = keyof typeof illustrations

export function SectionMark({ kind }: { kind: SectionKind }) {
  return (
    <span className="section-art" aria-hidden="true">
      <img className="section-mark" src={illustrations[kind]} alt="" draggable={false} />
    </span>
  )
}
