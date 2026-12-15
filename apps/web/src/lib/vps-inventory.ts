import type { RowSelectionState } from '@tanstack/react-table'
import type { Vps } from '@/types/entities'
import { vpsHealth } from './vps-details'

export function summarizeHealth(rows: (Vps & { lastHealthStatus?: string })[]) {
  const counts = { up: 0, down: 0, disabled: 0, unknown: 0 }
  for (const row of rows) counts[vpsHealth(row)]++
  return counts
}

export function visibleSelection(rows: Vps[], selection: RowSelectionState) {
  const visible: RowSelectionState = {}
  for (const row of rows) if (row.access !== 'shared' && selection[row.id]) visible[row.id] = true
  return visible
}

export function canEditVps(vps: Vps) {
  return vps.access !== 'shared' || vps.grantPermission === 'write'
}

// PUT своего VPS заменяет и поля, которые в макете доступны только для просмотра.
export function vpsUpdatePayload(current: Vps, form: Partial<Vps>): Partial<Vps> {
  if (current.access === 'shared') {
    const { providerId: _provider, providerAccountId: _account, ...editable } = form
    return editable
  }
  const { ipv6, additionalIps, os, diskType, virtualization, bandwidthTb, sshPort,
    rootUser, purpose, environment, backupEnabled, createdAt } = current
  return { ipv6, additionalIps, os, diskType, virtualization, bandwidthTb, sshPort,
    rootUser, purpose, environment, backupEnabled, createdAt, ...form }
}
