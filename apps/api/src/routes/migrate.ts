import type { FastifyPluginAsync } from 'fastify'
import { consolidateAllProviderApiSources, getSqlite, MAIN_SPACE_ID, withFinanceSource } from '@cfdm/db'
import { LegacySpaceConflict, prepareLegacyWrite } from '@cfdm/db/repositories/legacy-migration'
import { requireGlobalAdmin } from '../plugins/space.js'

export const migrateRoutes: FastifyPluginAsync = async (app) => {
  app.post('/api/migrate', async (req, reply) => {
    if (!requireGlobalAdmin(req, reply)) return reply
    const data = req.body
    if (!data || typeof data !== 'object') {
      return reply.code(400).send({ error: { code: 'VALIDATION', message: 'Invalid payload' } })
    }

    const payload = data as Record<string, unknown>
    const sqlite = getSqlite()

    const migrate = sqlite.transaction(() => {
      if (Array.isArray(payload.providers) && payload.providers.length > 0) {
        const stmt = prepareLegacyWrite('providers')
        for (const raw of payload.providers) {
          const p = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
          stmt.run(
            p.id ?? '',
            p.name ?? '',
            p.website ?? '',
            p.contact ?? '',
            p.baseCurrency ?? '',
            p.usdRate ?? '',
            p.eurRate ?? '',
            p.notes ?? '',
            p.apiType ?? '',
            p.apiBaseUrl ?? '',
          )
        }
      }

      if (Array.isArray(payload.providerAccounts) && payload.providerAccounts.length > 0) {
        const stmt = prepareLegacyWrite('provider_accounts')
        for (const raw of payload.providerAccounts) {
          const acc = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
          stmt.run(
            acc.id ?? '',
            acc.providerId ?? '',
            acc.name ?? '',
            acc.panelUrl ?? '',
            acc.currency ?? '',
            acc.billingMode ?? '',
            acc.notes ?? '',
            acc.apiType ?? '',
            acc.apiBaseUrl ?? '',
            acc.apiCredentials ?? '',
          )
        }
      }

      if (Array.isArray(payload.vps) && payload.vps.length > 0) {
        const stmt = prepareLegacyWrite('vps')
        for (const raw of payload.vps) {
          const v = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
          const additionalIps = Array.isArray(v.additionalIps) ? JSON.stringify(v.additionalIps) : '[]'
          const dailyRate = v.dailyRate === '' || v.dailyRate == null ? null : Number(v.dailyRate)
          const monthlyRate = v.monthlyRate === '' || v.monthlyRate == null ? null : Number(v.monthlyRate)
          const userOverrides = Array.isArray(v.userOverrides)
            ? JSON.stringify(v.userOverrides)
            : String(v.userOverrides ?? '[]')
          stmt.run(
            v.id ?? '',
            v.ip ?? '',
            v.ipv6 ?? '',
            additionalIps,
            v.dns ?? '',
            v.providerId || null,
            v.providerAccountId || null,
            v.country ?? '',
            v.city ?? '',
            v.datacenter ?? '',
            v.os ?? '',
            v.vcpu ?? 0,
            v.ramGb ?? 0,
            v.diskGb ?? 0,
            v.diskType ?? '',
            v.virtualization ?? '',
            v.bandwidthTb ?? 0,
            v.sshPort ?? 22,
            v.rootUser ?? '',
            v.purpose ?? '',
            v.environment ?? '',
            v.project ?? '',
            v.projectId || null,
            v.monitoringEnabled ? 1 : 0,
            v.backupEnabled ? 1 : 0,
            v.status ?? 'active',
            v.tariffType ?? '',
            v.currency ?? '',
            dailyRate,
            monthlyRate,
            v.createdAt ?? '',
            v.paidUntil ?? '',
            v.notes ?? '',
            userOverrides,
          )
        }
      }

      if (Array.isArray(payload.payments) && payload.payments.length > 0) {
        const stmt = prepareLegacyWrite('payments')
        for (const raw of payload.payments) {
          const pm = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
          stmt.run(
            pm.id ?? '',
            pm.type ?? '',
            pm.date ?? '',
            Number(pm.amount) || 0,
            pm.currency ?? '',
            pm.providerAccountId || null,
            pm.vpsId || null,
            pm.note ?? '',
          )
        }
      }

      if (Array.isArray(payload.balanceLedger) && payload.balanceLedger.length > 0) {
        const stmt = prepareLegacyWrite('balance_ledger')
        for (const raw of payload.balanceLedger) {
          const bl = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
          stmt.run(
            bl.id ?? '',
            bl.type ?? '',
            bl.date ?? '',
            Number(bl.amount) || 0,
            bl.currency ?? '',
            bl.direction ?? '',
            bl.providerAccountId || null,
            bl.vpsId || null,
            bl.note ?? '',
          )
        }
      }

      const settingsList = Array.isArray(payload.settings)
        ? payload.settings
        : payload.settings
          ? [payload.settings]
          : []
      if (settingsList.length > 0) {
        const stmt = prepareLegacyWrite('settings')
        for (const raw of settingsList) {
          const s = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
          stmt.run(
            s.id ?? 'settings-main',
            s.baseCurrency ?? 'RUB',
            s.ratesUrl ?? '',
            s.autoConvert !== false ? 1 : 0,
            s.ratesUpdatedAt ?? '',
            s.syncEnabled ? 1 : 0,
            s.syncIntervalMinutes ?? 60,
          )
        }
      }

      consolidateAllProviderApiSources(sqlite, MAIN_SPACE_ID)
    })
    try {
      withFinanceSource('migration', migrate)
      return { ok: true }
    } catch (err) {
      if (err instanceof LegacySpaceConflict) {
        return reply.code(409).send({ error: { code: 'CONFLICT', message: err.message } })
      }
      req.log.error(err)
      const message = err instanceof Error ? err.message : 'Migration failed'
      return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message } })
    }
  })
}
