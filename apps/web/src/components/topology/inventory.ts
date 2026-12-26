import { createContext } from 'react'
import type { Provider, Vps } from '@/types/entities'
import type { CfdmTopologyService } from './cfdm-services'

export const TopologyInventory = createContext<{
  vps: Vps[]
  providers: Provider[]
  services: CfdmTopologyService[]
}>({ vps: [], providers: [], services: [] })
