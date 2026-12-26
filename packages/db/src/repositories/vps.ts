import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { getDb, schema } from '../index.js'
import { getCurrentSpaceId } from '../space-context.js'
import { generateId } from './utils.js'
import { resolveOrCreateProject, getProjectNameById } from './projects.js'

type VpsRow = typeof schema.vps.$inferSelect

export interface VpsDeleteDependencies {
  payments: string[]
  balanceLedger: string[]
}

export type VpsDto = Omit<VpsRow, 'additionalIps' | 'userOverrides' | 'projectId' | 'monitoringEnabled' | 'backupEnabled' | 'dailyRate' | 'monthlyRate'> & {
  additionalIps: string[]
  userOverrides: string[]
  projectId: string
  monitoringEnabled: boolean
  backupEnabled: boolean
  dailyRate: number | ''
  monthlyRate: number | ''
  access?: 'owned' | 'shared'
  grantPermission?: 'read' | 'write'
}

const USER_OVERRIDABLE_FIELDS = [
  'country',
  'city',
  'datacenter',
  'os',
  'notes',
  'status',
  'tariffType',
  'currency',
  'dailyRate',
  'monthlyRate',
  'paidUntil',
  'project',
  'vcpu',
  'ramGb',
  'diskGb',
  'diskType',
  'virtualization',
  'purpose',
  'environment',
  'sshPort',
  'rootUser',
  'bandwidthTb',
  'monitoringEnabled',
  'backupEnabled',
] as const

function parseStringArray(value: string | null): string[] {
  try {
    const parsed: unknown = value ? JSON.parse(value) : []
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : []
  } catch {
    return []
  }
}

function toDto(row: VpsRow | undefined): VpsDto | undefined {
  if (!row) return undefined
  return {
    ...row,
    additionalIps: parseStringArray(row.additionalIps),
    userOverrides: parseStringArray(row.userOverrides),
    projectId: row.projectId ?? '',
    monitoringEnabled: Boolean(row.monitoringEnabled),
    backupEnabled: Boolean(row.backupEnabled),
    dailyRate: row.dailyRate != null ? row.dailyRate : '',
    monthlyRate: row.monthlyRate != null ? row.monthlyRate : '',
  }
}

interface VpsInput {
  ip?: string
  ipv6?: string
  additionalIps?: string[]
  dns?: string
  providerId?: string
  providerAccountId?: string
  country?: string
  city?: string
  datacenter?: string
  os?: string
  vcpu?: number
  ramGb?: number
  diskGb?: number
  diskType?: string
  virtualization?: string
  bandwidthTb?: number
  sshPort?: number
  rootUser?: string
  purpose?: string
  environment?: string
  project?: string
  projectId?: string
  monitoringEnabled?: boolean
  backupEnabled?: boolean
  status?: string
  tariffType?: string
  currency?: string
  dailyRate?: number | ''
  monthlyRate?: number | ''
  createdAt?: string
  paidUntil?: string
  notes?: string
  userOverrides?: string[] | 'clear'
  customData?: string | Record<string, unknown>
}

function projectColumnsForSave(projectInput: unknown): { project: string; projectId: string } {
  const resolved = resolveOrCreateProject(projectInput)
  if (!resolved.id) return { project: '', projectId: '' }
  return { project: resolved.name, projectId: resolved.id }
}

function numOrNull(v: unknown): number | null {
  if (v === '' || v == null) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function boolToInt(v: unknown): number {
  return v ? 1 : 0
}

function serializeCustomData(v: unknown): string | null {
  if (v == null) return null
  if (typeof v === 'string') return v || null
  return JSON.stringify(v)
}

function spaceFilter() {
  return eq(schema.vps.spaceId, getCurrentSpaceId())
}

export const vpsRepository = {
  list(): VpsDto[] {
    const rows = getDb()
      .select()
      .from(schema.vps)
      .where(spaceFilter())
      .orderBy(desc(schema.vps.createdAt))
      .all()
    return rows.map((r) => ({ ...toDto(r)!, access: 'owned' as const }))
  },

  listByIds(ids: string[]): VpsDto[] {
    if (ids.length === 0) return []
    const rows = getDb().select().from(schema.vps).where(inArray(schema.vps.id, ids)).all()
    return rows.map((r) => toDto(r)!) as VpsDto[]
  },

  listAllSpaces(): VpsDto[] {
    const rows = getDb().select().from(schema.vps).orderBy(desc(schema.vps.createdAt)).all()
    return rows.map((r) => toDto(r)!) as VpsDto[]
  },

  get(id: string): VpsDto | undefined {
    const row = getDb()
      .select()
      .from(schema.vps)
      .where(and(eq(schema.vps.id, id), spaceFilter()))
      .get()
    return row ? { ...toDto(row)!, access: 'owned' } : undefined
  },

  getAnySpace(id: string): VpsDto | undefined {
    const row = getDb().select().from(schema.vps).where(eq(schema.vps.id, id)).get()
    return toDto(row)
  },

  create(input: VpsInput, id?: string): VpsDto {
    const db = getDb()
    const finalId = id ?? generateId('vps')
    const additionalIps = Array.isArray(input.additionalIps) ? JSON.stringify(input.additionalIps) : '[]'
    const { project, projectId } = projectColumnsForSave(input.project)
    db.insert(schema.vps)
      .values({
        id: finalId,
        spaceId: getCurrentSpaceId(),
        ip: input.ip ?? '',
        ipv6: input.ipv6 ?? '',
        additionalIps,
        dns: input.dns ?? '',
        providerId: input.providerId || null,
        providerAccountId: input.providerAccountId || null,
        country: input.country ?? '',
        city: input.city ?? '',
        datacenter: input.datacenter ?? '',
        os: input.os ?? '',
        vcpu: input.vcpu ?? 0,
        ramGb: input.ramGb ?? 0,
        diskGb: input.diskGb ?? 0,
        diskType: input.diskType ?? '',
        virtualization: input.virtualization ?? '',
        bandwidthTb: input.bandwidthTb ?? 0,
        sshPort: input.sshPort ?? 22,
        rootUser: input.rootUser ?? '',
        purpose: input.purpose ?? '',
        environment: input.environment ?? '',
        project,
        projectId: projectId || null,
        monitoringEnabled: boolToInt(input.monitoringEnabled),
        backupEnabled: boolToInt(input.backupEnabled),
        status: input.status ?? 'active',
        tariffType: input.tariffType ?? '',
        currency: input.currency ?? '',
        dailyRate: numOrNull(input.dailyRate),
        monthlyRate: numOrNull(input.monthlyRate),
        createdAt: input.createdAt ?? new Date().toISOString().slice(0, 10),
        paidUntil: input.paidUntil ?? '',
        notes: input.notes ?? '',
        userOverrides: input.userOverrides && Array.isArray(input.userOverrides)
          ? JSON.stringify(input.userOverrides)
          : '[]',
        customData: serializeCustomData(input.customData),
      })
      .run()
    return this.get(finalId)!
  },

  update(id: string, input: VpsInput): VpsDto | undefined {
    const db = getDb()
    const existing = db.select().from(schema.vps).where(and(eq(schema.vps.id, id), spaceFilter())).get()
    if (!existing) return undefined

    // Drizzle skips undefined columns. Convert explicit clears to the stored representation.
    const changes: Partial<VpsRow> = {
      ip: input.ip,
      ipv6: input.ipv6,
      additionalIps: JSON.stringify(input.additionalIps),
      dns: input.dns,
      providerId: input.providerId === '' ? null : input.providerId,
      providerAccountId: input.providerAccountId === '' ? null : input.providerAccountId,
      country: input.country,
      city: input.city,
      datacenter: input.datacenter,
      os: input.os,
      vcpu: input.vcpu,
      ramGb: input.ramGb,
      diskGb: input.diskGb,
      diskType: input.diskType,
      virtualization: input.virtualization,
      bandwidthTb: input.bandwidthTb,
      sshPort: input.sshPort,
      rootUser: input.rootUser,
      purpose: input.purpose,
      environment: input.environment,
      monitoringEnabled: input.monitoringEnabled === undefined ? undefined : boolToInt(input.monitoringEnabled),
      backupEnabled: input.backupEnabled === undefined ? undefined : boolToInt(input.backupEnabled),
      status: input.status,
      tariffType: input.tariffType,
      currency: input.currency,
      dailyRate: input.dailyRate === undefined ? undefined : numOrNull(input.dailyRate),
      monthlyRate: input.monthlyRate === undefined ? undefined : numOrNull(input.monthlyRate),
      createdAt: input.createdAt,
      paidUntil: input.paidUntil,
      notes: input.notes,
      customData: input.customData === undefined ? undefined : serializeCustomData(input.customData),
    }
    if (input.project !== undefined) {
      const { project, projectId } = projectColumnsForSave(input.project)
      changes.project = project
      changes.projectId = projectId || null
    } else if (input.projectId !== undefined) {
      changes.project = input.projectId ? getProjectNameById(input.projectId) : ''
      changes.projectId = input.projectId || null
    }

    const overrides = new Set(parseStringArray(existing.userOverrides))
    if (input.userOverrides === 'clear') {
      overrides.clear()
    } else {
      for (const field of USER_OVERRIDABLE_FIELDS) {
        if (changes[field] === undefined) continue
        if (changes[field] !== existing[field] || (field === 'project' && changes.projectId !== existing.projectId)) {
          overrides.add(field)
        }
      }
    }

    db.update(schema.vps)
      .set({ ...changes, userOverrides: JSON.stringify([...overrides]) })
      .where(and(eq(schema.vps.id, id), eq(schema.vps.spaceId, existing.spaceId)))
      .run()
    return this.get(id)
  },

  /** Update VPS by id regardless of current space (for shared write grants). */
  updateAnySpace(id: string, input: VpsInput): VpsDto | undefined {
    const existing = getDb().select().from(schema.vps).where(eq(schema.vps.id, id)).get()
    if (!existing) return undefined
    // Temporarily treat as owned update in its home space via raw set of fields
    const additionalIps = Array.isArray(input.additionalIps)
      ? JSON.stringify(input.additionalIps)
      : existing.additionalIps ?? '[]'

    let projectOut = existing.project ?? ''
    let projectIdOut = existing.projectId ?? ''
    if (input.project !== undefined) {
      const r = projectColumnsForSave(input.project)
      projectOut = r.project
      projectIdOut = r.projectId
    }

    getDb()
      .update(schema.vps)
      .set({
        ip: input.ip ?? existing.ip ?? '',
        ipv6: input.ipv6 ?? existing.ipv6 ?? '',
        additionalIps,
        dns: input.dns ?? existing.dns ?? '',
        country: input.country ?? existing.country ?? '',
        city: input.city ?? existing.city ?? '',
        datacenter: input.datacenter ?? existing.datacenter ?? '',
        os: input.os ?? existing.os ?? '',
        vcpu: input.vcpu ?? existing.vcpu ?? 0,
        ramGb: input.ramGb ?? existing.ramGb ?? 0,
        diskGb: input.diskGb ?? existing.diskGb ?? 0,
        diskType: input.diskType ?? existing.diskType ?? '',
        virtualization: input.virtualization ?? existing.virtualization ?? '',
        bandwidthTb: input.bandwidthTb ?? existing.bandwidthTb ?? 0,
        sshPort: input.sshPort ?? existing.sshPort ?? 22,
        rootUser: input.rootUser ?? existing.rootUser ?? '',
        purpose: input.purpose ?? existing.purpose ?? '',
        environment: input.environment ?? existing.environment ?? '',
        project: projectOut,
        projectId: projectIdOut || null,
        monitoringEnabled:
          input.monitoringEnabled !== undefined
            ? boolToInt(input.monitoringEnabled)
            : existing.monitoringEnabled,
        backupEnabled:
          input.backupEnabled !== undefined
            ? boolToInt(input.backupEnabled)
            : existing.backupEnabled,
        status: input.status ?? existing.status ?? 'active',
        tariffType: input.tariffType ?? existing.tariffType ?? '',
        currency: input.currency ?? existing.currency ?? '',
        dailyRate:
          input.dailyRate !== undefined ? numOrNull(input.dailyRate) : existing.dailyRate,
        monthlyRate:
          input.monthlyRate !== undefined ? numOrNull(input.monthlyRate) : existing.monthlyRate,
        paidUntil: input.paidUntil ?? existing.paidUntil ?? '',
        notes: input.notes ?? existing.notes ?? '',
        // Do not change providerAccountId / providerId / spaceId on shared edit
      })
      .where(eq(schema.vps.id, id))
      .run()
    return this.getAnySpace(id)
  },

  assignToSpace(id: string, toSpaceId: string): VpsDto | undefined {
    const existing = getDb().select().from(schema.vps).where(eq(schema.vps.id, id)).get()
    if (!existing) return undefined
    getDb()
      .update(schema.vps)
      .set({
        spaceId: toSpaceId,
        providerId: null,
        providerAccountId: null,
        projectId: null,
        project: '',
      })
      .where(eq(schema.vps.id, id))
      .run()
    return this.getAnySpace(id)
  },

  delete(id: string): boolean | VpsDeleteDependencies {
    const result = this.bulkDelete([id])
    return typeof result === 'number' ? result > 0 : result
  },

  bulkStatus(ids: string[], status: string): number {
    const { vps } = schema
    const overrides = vps.userOverrides
    return getDb()
      .update(vps)
      .set({
        status,
        userOverrides: sql`CASE
          WHEN json_valid(${overrides}) IS NOT 1 THEN json_array('status')
          WHEN json_type(${overrides}) <> 'array' THEN json_array('status')
          WHEN EXISTS (SELECT 1 FROM json_each(${overrides}) WHERE value = 'status') THEN ${overrides}
          ELSE json_insert(${overrides}, '$[#]', 'status')
        END`,
      })
      .where(and(inArray(vps.id, ids), spaceFilter(), sql`${vps.status} IS NOT ${status}`))
      .run().changes
  },

  bulkDelete(ids: string[]): number | VpsDeleteDependencies {
    const { vps, payments, balanceLedger, vpsHealthChecks, vpsGrants } = schema
    const selected = and(inArray(vps.id, ids), spaceFilter())
    return getDb().transaction((tx) => {
      const owned = tx.select({ id: vps.id }).from(vps).where(selected)
      const linkedIds = (table: typeof payments | typeof balanceLedger) =>
        tx.selectDistinct({ id: table.vpsId }).from(table)
          .where(inArray(table.vpsId, owned)).all().map((row) => row.id!)
      const dependencies = { payments: linkedIds(payments), balanceLedger: linkedIds(balanceLedger) }
      if (dependencies.payments.length || dependencies.balanceLedger.length) return dependencies

      tx.delete(vpsHealthChecks).where(inArray(vpsHealthChecks.vpsId, owned)).run()
      tx.delete(vpsGrants).where(inArray(vpsGrants.vpsId, owned)).run()
      return tx.delete(vps).where(selected).run().changes
    }, { behavior: 'immediate' })
  },

  bulkProject(ids: string[], project: string | null): { updated: number; project: string; projectId: string } {
    const { project: projName, projectId: projId } = projectColumnsForSave(project ?? '')
    const spaceId = getCurrentSpaceId()
    const rows = getDb()
      .select()
      .from(schema.vps)
      .where(and(inArray(schema.vps.id, ids), eq(schema.vps.spaceId, spaceId)))
      .all()
    let updated = 0
    for (const row of rows) {
      if (String(row.project ?? '') === projName && String(row.projectId ?? '') === String(projId ?? '')) {
        continue
      }
      let userOverrides: string[] = []
      try {
        userOverrides = row.userOverrides ? JSON.parse(row.userOverrides) : []
      } catch {
        userOverrides = []
      }
      if (!userOverrides.includes('project')) userOverrides.push('project')
      getDb()
        .update(schema.vps)
        .set({
          project: projName,
          projectId: projId || null,
          userOverrides: JSON.stringify([...new Set(userOverrides)]),
        })
        .where(eq(schema.vps.id, row.id))
        .run()
      updated++
    }
    return { updated, project: projName, projectId: projId }
  },
}
