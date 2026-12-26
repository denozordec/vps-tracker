import { getSqlite, MAIN_SPACE_ID } from '../index.js'

const columns = {
  // Поля старого экспортёра. REPLACE удалил бы историю тарифов и связь VPS с планом.
  providers: 'name, website, contact, baseCurrency, usdRate, eurRate, notes, apiType, apiBaseUrl',
  provider_accounts: 'providerId, name, panelUrl, currency, billingMode, notes, apiType, apiBaseUrl, apiCredentials',
  vps: 'ip, ipv6, additionalIps, dns, providerId, providerAccountId, country, city, datacenter, os, vcpu, ramGb, diskGb, diskType, virtualization, bandwidthTb, sshPort, rootUser, purpose, environment, project, projectId, monitoringEnabled, backupEnabled, status, tariffType, currency, dailyRate, monthlyRate, createdAt, paidUntil, notes, userOverrides',
  payments: 'type, date, amount, currency, providerAccountId, vpsId, note',
  balance_ledger: 'type, date, amount, currency, direction, providerAccountId, vpsId, note',
  settings: 'baseCurrency, ratesUrl, autoConvert, ratesUpdatedAt, syncEnabled, syncIntervalMinutes',
}

export class LegacySpaceConflict extends Error {}

export function prepareLegacyWrite(table: keyof typeof columns) {
  const fields = columns[table].split(', ')
  const references = { providerId: 'providers', providerAccountId: 'provider_accounts', vpsId: 'vps', projectId: 'server_projects' }
  const checks = Object.entries(references).filter(([field]) => fields.includes(field))
    .map(([field, parent]) => `(i.${field} IS NULL OR EXISTS (
      SELECT 1 FROM ${parent} p WHERE p.id = i.${field} AND p.spaceId = i.spaceId))`)
  const statement = getSqlite().prepare(`
    WITH incoming(spaceId, id, ${columns[table]}) AS (VALUES (?, ?, ${fields.map(() => '?').join(', ')}))
    INSERT INTO ${table} (spaceId, id, ${columns[table]})
    SELECT * FROM incoming i WHERE ${checks.join(' AND ') || '1'}
    ON CONFLICT(id) DO UPDATE SET ${fields.map(name => `${name} = excluded.${name}`).join(', ')}
    WHERE ${table}.spaceId = excluded.spaceId
  `)
  return {
    run(...values: unknown[]) {
      if (!statement.run(MAIN_SPACE_ID, ...values).changes) {
        throw new LegacySpaceConflict('Проверьте ID и доступность связанных записей в основном пространстве')
      }
    },
  }
}
