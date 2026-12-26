import type Database from 'better-sqlite3'
import { consolidateAllProviderApiSources } from './maintenance/consolidate-api.js'
import { extendedSnapshotRow } from './snapshot-columns.js'
import { installFinanceHistory } from './finance-history.js'

const MAIN_SPACE_ID = 'space-main'

/**
 * Full bootstrap for empty DB (clean Docker install).
 * CREATE IF NOT EXISTS — safe on existing databases; column upgrades stay in COLUMN_MIGRATIONS.
 */
const CORE_TABLE_MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS spaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'personal',
    ownerUserId TEXT,
    createdAt TEXT NOT NULL,
    deletedAt TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS space_members (
    spaceId TEXT NOT NULL REFERENCES spaces(id),
    userId TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    createdAt TEXT NOT NULL,
    UNIQUE(spaceId, userId)
  )`,
  `CREATE TABLE IF NOT EXISTS providers (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    name TEXT NOT NULL,
    website TEXT,
    contact TEXT,
    baseCurrency TEXT,
    usdRate TEXT,
    eurRate TEXT,
    notes TEXT,
    apiType TEXT,
    apiBaseUrl TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS provider_accounts (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    providerId TEXT NOT NULL,
    name TEXT NOT NULL,
    panelUrl TEXT,
    currency TEXT,
    billingMode TEXT,
    notes TEXT,
    apiType TEXT,
    apiBaseUrl TEXT,
    apiCredentials TEXT,
    balance_api REAL,
    balance_currency TEXT,
    balance_updated_at TEXT,
    enoughmoneyto TEXT,
    balance_alert_below REAL,
    FOREIGN KEY (providerId) REFERENCES providers(id)
  )`,
  `CREATE TABLE IF NOT EXISTS server_projects (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    name TEXT NOT NULL,
    color TEXT,
    sortOrder INTEGER DEFAULT 0,
    notes TEXT,
    createdAt TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS vps (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    ip TEXT,
    ipv6 TEXT,
    additionalIps TEXT,
    dns TEXT,
    providerId TEXT,
    providerAccountId TEXT,
    country TEXT,
    city TEXT,
    datacenter TEXT,
    os TEXT,
    vcpu REAL,
    ramGb REAL,
    diskGb REAL,
    diskType TEXT,
    virtualization TEXT,
    bandwidthTb REAL,
    sshPort INTEGER,
    rootUser TEXT,
    purpose TEXT,
    environment TEXT,
    project TEXT,
    projectId TEXT,
    monitoringEnabled INTEGER,
    backupEnabled INTEGER,
    status TEXT,
    tariffType TEXT,
    currency TEXT,
    dailyRate REAL,
    monthlyRate REAL,
    createdAt TEXT,
    paidUntil TEXT,
    notes TEXT,
    userOverrides TEXT,
    customData TEXT,
    last_health_status TEXT,
    last_health_checked_at TEXT,
    FOREIGN KEY (providerId) REFERENCES providers(id),
    FOREIGN KEY (providerAccountId) REFERENCES provider_accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    type TEXT NOT NULL,
    date TEXT NOT NULL,
    amount REAL NOT NULL,
    currency TEXT,
    providerAccountId TEXT,
    vpsId TEXT,
    note TEXT,
    FOREIGN KEY (providerAccountId) REFERENCES provider_accounts(id),
    FOREIGN KEY (vpsId) REFERENCES vps(id)
  )`,
  `CREATE TABLE IF NOT EXISTS balance_ledger (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    type TEXT NOT NULL,
    date TEXT NOT NULL,
    amount REAL NOT NULL,
    currency TEXT,
    direction TEXT,
    providerAccountId TEXT,
    vpsId TEXT,
    note TEXT,
    FOREIGN KEY (providerAccountId) REFERENCES provider_accounts(id),
    FOREIGN KEY (vpsId) REFERENCES vps(id)
  )`,
  `CREATE TABLE IF NOT EXISTS vps_tariff_history (
    spaceId TEXT NOT NULL REFERENCES spaces(id),
    vpsId TEXT NOT NULL REFERENCES vps(id) ON DELETE CASCADE,
    effectiveFrom TEXT NOT NULL,
    tariffType TEXT,
    dailyRate REAL,
    monthlyRate REAL,
    currency TEXT,
    source TEXT NOT NULL CHECK (source IN ('manual', 'sync', 'migration'))
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tariff_history_start ON vps_tariff_history(spaceId, vpsId, effectiveFrom)`,
  `CREATE TABLE IF NOT EXISTS financial_plans (
    id TEXT PRIMARY KEY NOT NULL,
    spaceId TEXT NOT NULL REFERENCES spaces(id),
    kind TEXT NOT NULL CHECK (kind IN ('payment', 'ledger')),
    type TEXT NOT NULL,
    date TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount >= 0),
    currency TEXT NOT NULL,
    providerAccountId TEXT NOT NULL REFERENCES provider_accounts(id),
    direction TEXT,
    vpsId TEXT REFERENCES vps(id) ON DELETE SET NULL,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'posted', 'cancelled')),
    postedId TEXT,
    serviceFrom TEXT,
    serviceUntil TEXT,
    CHECK ((status = 'posted') = (postedId IS NOT NULL))
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS financial_plans_posted ON financial_plans(spaceId, kind, postedId)`,
  `CREATE INDEX IF NOT EXISTS financial_plans_due ON financial_plans(spaceId, status, date)`,
  `CREATE TABLE IF NOT EXISTS fx_rates (
    spaceId TEXT NOT NULL REFERENCES spaces(id),
    date TEXT NOT NULL,
    base TEXT NOT NULL,
    rates TEXT NOT NULL CHECK (json_valid(rates))
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS fx_rates_day ON fx_rates(spaceId, date)`,
  `CREATE TABLE IF NOT EXISTS settings (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    baseCurrency TEXT,
    ratesUrl TEXT,
    autoConvert INTEGER,
    ratesUpdatedAt TEXT,
    syncEnabled INTEGER,
    syncIntervalMinutes INTEGER,
    syncTariffsIntervalMinutes INTEGER,
    customFields TEXT,
    telegramBotToken TEXT,
    telegramChatId TEXT,
    telegramApiUrl TEXT,
    notifyPaymentExpiryEnabled INTEGER,
    notifyNewTariffsEnabled INTEGER,
    telegramMessageThreadId TEXT,
    notifyLowBalanceEnabled INTEGER,
    notifySyncDigestEnabled INTEGER,
    notifyVpsDownEnabled INTEGER,
    webhookUrl TEXT,
    webhookEnabled INTEGER,
    notifyIntervalMinutes INTEGER,
    uptimeCheckIntervalMinutes INTEGER,
    appSwitcherJson TEXT,
    integrationToken TEXT,
    integrationEnabled INTEGER,
    integrationLastSyncAt TEXT,
    cfdmApiUrl TEXT,
    showQuickActions INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS sync_log (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    accountId TEXT NOT NULL,
    startedAt TEXT NOT NULL,
    finishedAt TEXT,
    status TEXT,
    vpsCount INTEGER,
    paymentsCount INTEGER,
    error TEXT,
    summary TEXT,
    FOREIGN KEY (accountId) REFERENCES provider_accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS active_tariffs (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    providerAccountId TEXT NOT NULL,
    providerId TEXT NOT NULL,
    externalId TEXT NOT NULL,
    datacenterKey TEXT,
    datacenterName TEXT,
    name TEXT,
    desc TEXT,
    vcpu INTEGER,
    ramGb REAL,
    diskGb INTEGER,
    diskType TEXT,
    virtualization TEXT,
    channel TEXT,
    location TEXT,
    country TEXT,
    cpuModel TEXT,
    orderAvailable INTEGER,
    price TEXT,
    syncedAt TEXT,
    FOREIGN KEY (providerAccountId) REFERENCES provider_accounts(id),
    FOREIGN KEY (providerId) REFERENCES providers(id)
  )`,
  `CREATE TABLE IF NOT EXISTS tariff_sync_options (
    providerAccountId TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    datacenters TEXT,
    periods TEXT,
    syncedAt TEXT,
    FOREIGN KEY (providerAccountId) REFERENCES provider_accounts(id)
  )`,
  `CREATE TABLE IF NOT EXISTS vps_health_checks (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    vpsId TEXT NOT NULL REFERENCES vps(id),
    checkedAt TEXT NOT NULL,
    status TEXT NOT NULL,
    latencyMs INTEGER,
    error TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS audit_log (
    id TEXT PRIMARY KEY,
    eventId TEXT,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    entity TEXT NOT NULL,
    entityId TEXT NOT NULL,
    action TEXT NOT NULL,
    diff TEXT,
    actorUserId TEXT,
    createdAt TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS notification_log (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    event TEXT NOT NULL,
    channel TEXT NOT NULL,
    status TEXT NOT NULL,
    fingerprint TEXT,
    message TEXT,
    payload TEXT,
    createdAt TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS notification_state (
    key TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    lastFingerprint TEXT,
    lastSentAt TEXT,
    lastStatus TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS vps_domains (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main',
    vpsId TEXT REFERENCES vps(id) ON DELETE SET NULL,
    fqdn TEXT NOT NULL,
    zoneName TEXT NOT NULL,
    hostname TEXT NOT NULL,
    serviceName TEXT NOT NULL,
    serviceSlug TEXT NOT NULL,
    cfdmServiceId INTEGER NOT NULL,
    cfdmBindingId INTEGER NOT NULL,
    source TEXT NOT NULL DEFAULT 'cfdm',
    matchStatus TEXT NOT NULL DEFAULT 'unmatched',
    targetIps TEXT,
    lbMode TEXT,
    syncedAt TEXT NOT NULL,
    UNIQUE(cfdmBindingId, vpsId)
  )`,
  `CREATE TABLE IF NOT EXISTS vps_grants (
    id TEXT PRIMARY KEY,
    vpsId TEXT NOT NULL REFERENCES vps(id),
    fromSpaceId TEXT NOT NULL REFERENCES spaces(id),
    toSpaceId TEXT NOT NULL REFERENCES spaces(id),
    permission TEXT NOT NULL DEFAULT 'read',
    grantedByUserId TEXT,
    createdAt TEXT NOT NULL,
    UNIQUE(vpsId, toSpaceId)
  )`,
  `CREATE TABLE IF NOT EXISTS topology_diagrams (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main' REFERENCES spaces(id),
    name TEXT NOT NULL,
    document TEXT NOT NULL DEFAULT '{"nodes":[],"edges":[],"viewport":{"x":0,"y":0,"zoom":1}}',
    locked INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS censorcheck_runs (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main' REFERENCES spaces(id),
    runId TEXT NOT NULL UNIQUE,
    probePublicIp TEXT NOT NULL,
    claimedPublicIp TEXT,
    matchedVpsId TEXT REFERENCES vps(id) ON DELETE SET NULL,
    status TEXT NOT NULL,
    schemaVersion INTEGER NOT NULL DEFAULT 1,
    launcherVersion TEXT,
    censorcheckVersion TEXT,
    summaryJson TEXT NOT NULL DEFAULT '{}',
    createdAt TEXT NOT NULL,
    completedAt TEXT NOT NULL,
    observedSourceIp TEXT,
    detectedHoster TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS censorcheck_results (
    id TEXT PRIMARY KEY,
    runId TEXT NOT NULL REFERENCES censorcheck_runs(id) ON DELETE CASCADE,
    serviceKey TEXT NOT NULL,
    serviceLabel TEXT NOT NULL,
    category TEXT NOT NULL,
    status TEXT NOT NULL,
    httpStatus INTEGER,
    detail TEXT,
    rawJson TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS censorcheck_runs_probe_created ON censorcheck_runs(probePublicIp, createdAt)`,
  `CREATE INDEX IF NOT EXISTS censorcheck_runs_matched_created ON censorcheck_runs(matchedVpsId, createdAt)`,
  `CREATE INDEX IF NOT EXISTS censorcheck_runs_created ON censorcheck_runs(createdAt)`,
  `CREATE INDEX IF NOT EXISTS censorcheck_results_runId ON censorcheck_results(runId)`,
  `CREATE INDEX IF NOT EXISTS censorcheck_results_service_status ON censorcheck_results(serviceKey, status)`,
  `CREATE TABLE IF NOT EXISTS ipregion_runs (
    id TEXT PRIMARY KEY,
    spaceId TEXT NOT NULL DEFAULT 'space-main' REFERENCES spaces(id),
    runId TEXT NOT NULL UNIQUE,
    probePublicIp TEXT NOT NULL,
    claimedPublicIp TEXT,
    matchedVpsId TEXT REFERENCES vps(id) ON DELETE SET NULL,
    status TEXT NOT NULL,
    schemaVersion INTEGER NOT NULL DEFAULT 1,
    launcherVersion TEXT,
    ipregionVersion TEXT,
    summaryJson TEXT NOT NULL DEFAULT '{}',
    createdAt TEXT NOT NULL,
    completedAt TEXT NOT NULL,
    observedSourceIp TEXT,
    detectedHoster TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS ipregion_results (
    id TEXT PRIMARY KEY,
    runId TEXT NOT NULL REFERENCES ipregion_runs(id) ON DELETE CASCADE,
    serviceKey TEXT NOT NULL,
    serviceLabel TEXT NOT NULL,
    "group" TEXT NOT NULL,
    countryIpv4 TEXT,
    countryIpv6 TEXT,
    status TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ipregion_runs_probe_created ON ipregion_runs(probePublicIp, createdAt)`,
  `CREATE INDEX IF NOT EXISTS ipregion_runs_matched_created ON ipregion_runs(matchedVpsId, createdAt)`,
  `CREATE INDEX IF NOT EXISTS ipregion_runs_created ON ipregion_runs(createdAt)`,
  `CREATE INDEX IF NOT EXISTS ipregion_results_runId ON ipregion_results(runId)`,
  `CREATE INDEX IF NOT EXISTS ipregion_results_service_status ON ipregion_results(serviceKey, status)`,
]

/** Additive columns for DBs created before spaces / notifications / etc. */
const COLUMN_MIGRATIONS: string[] = [
  ...['payments', 'balance_ledger'].flatMap(table =>
    ['fxRate REAL', 'fxBase TEXT', 'fxSource TEXT', 'fxDate TEXT', 'serviceFrom TEXT', 'serviceUntil TEXT']
      .map(column => `ALTER TABLE ${table} ADD COLUMN ${column}`)),
  `ALTER TABLE vps ADD COLUMN customData TEXT`,
  `ALTER TABLE vps ADD COLUMN status TEXT`,
  `ALTER TABLE vps_tariff_history ADD COLUMN billingState TEXT CHECK (billingState IN ('paid','free','unknown'))`,
  `ALTER TABLE vps ADD COLUMN last_health_status TEXT`,
  `ALTER TABLE vps ADD COLUMN last_health_checked_at TEXT`,
  `ALTER TABLE settings ADD COLUMN notifyVpsDownEnabled INTEGER`,
  `ALTER TABLE settings ADD COLUMN webhookUrl TEXT`,
  `ALTER TABLE settings ADD COLUMN webhookEnabled INTEGER`,
  `ALTER TABLE settings ADD COLUMN notifyIntervalMinutes INTEGER`,
  `ALTER TABLE settings ADD COLUMN uptimeCheckIntervalMinutes INTEGER`,
  `ALTER TABLE settings ADD COLUMN appSwitcherJson TEXT`,
  `ALTER TABLE settings ADD COLUMN integrationToken TEXT`,
  `ALTER TABLE settings ADD COLUMN integrationEnabled INTEGER`,
  `ALTER TABLE settings ADD COLUMN integrationLastSyncAt TEXT`,
  `ALTER TABLE settings ADD COLUMN cfdmApiUrl TEXT`,
  `ALTER TABLE settings ADD COLUMN showQuickActions INTEGER`,
  `ALTER TABLE settings ADD COLUMN telegramBotToken TEXT`,
  `ALTER TABLE settings ADD COLUMN telegramChatId TEXT`,
  `ALTER TABLE settings ADD COLUMN telegramApiUrl TEXT`,
  `ALTER TABLE settings ADD COLUMN notifyPaymentExpiryEnabled INTEGER`,
  `ALTER TABLE settings ADD COLUMN notifyNewTariffsEnabled INTEGER`,
  `ALTER TABLE settings ADD COLUMN telegramMessageThreadId TEXT`,
  `ALTER TABLE settings ADD COLUMN notifyLowBalanceEnabled INTEGER`,
  `ALTER TABLE settings ADD COLUMN notifySyncDigestEnabled INTEGER`,
  `ALTER TABLE vps_domains ADD COLUMN targetIps TEXT`,
  `ALTER TABLE vps_domains ADD COLUMN lbMode TEXT`,
  `ALTER TABLE providers ADD COLUMN spaceId TEXT`,
  `ALTER TABLE provider_accounts ADD COLUMN spaceId TEXT`,
  `ALTER TABLE provider_accounts ADD COLUMN balance_api REAL`,
  `ALTER TABLE provider_accounts ADD COLUMN balance_currency TEXT`,
  `ALTER TABLE provider_accounts ADD COLUMN balance_updated_at TEXT`,
  `ALTER TABLE provider_accounts ADD COLUMN enoughmoneyto TEXT`,
  `ALTER TABLE provider_accounts ADD COLUMN balance_alert_below REAL`,
  `ALTER TABLE server_projects ADD COLUMN spaceId TEXT`,
  `ALTER TABLE vps ADD COLUMN spaceId TEXT`,
  `ALTER TABLE payments ADD COLUMN spaceId TEXT`,
  // Legacy payment tables may predate classification. Do not invent a type for existing rows.
  `ALTER TABLE payments ADD COLUMN type TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE balance_ledger ADD COLUMN spaceId TEXT`,
  `ALTER TABLE settings ADD COLUMN spaceId TEXT`,
  `ALTER TABLE vps_domains ADD COLUMN spaceId TEXT`,
  `ALTER TABLE notification_log ADD COLUMN spaceId TEXT`,
  `ALTER TABLE notification_state ADD COLUMN spaceId TEXT`,
  `ALTER TABLE vps_health_checks ADD COLUMN spaceId TEXT`,
  `ALTER TABLE audit_log ADD COLUMN spaceId TEXT`,
  `ALTER TABLE audit_log ADD COLUMN actorUserId TEXT`,
  `ALTER TABLE audit_log ADD COLUMN eventId TEXT`,
  `ALTER TABLE spaces ADD COLUMN deletedAt TEXT`,
  `ALTER TABLE sync_log ADD COLUMN spaceId TEXT`,
  `ALTER TABLE sync_log ADD COLUMN summary TEXT`,
  `ALTER TABLE active_tariffs ADD COLUMN spaceId TEXT`,
  `ALTER TABLE tariff_sync_options ADD COLUMN spaceId TEXT`,
  `ALTER TABLE censorcheck_runs ADD COLUMN detectedHoster TEXT`,
]

const PROVIDER_API_MIGRATIONS: string[] = [
  `ALTER TABLE providers ADD COLUMN apiType TEXT`,
  `ALTER TABLE providers ADD COLUMN apiBaseUrl TEXT`,
]

const SPACE_BACKFILL_TABLES = [
  'providers',
  'provider_accounts',
  'server_projects',
  'vps',
  'payments',
  'balance_ledger',
  'settings',
  'vps_domains',
  'notification_log',
  'notification_state',
  'vps_health_checks',
  'audit_log',
  'sync_log',
  'active_tariffs',
  'tariff_sync_options',
  'topology_diagrams',
] as const

function ensureMainSpace(sqlite: Database.Database): void {
  const now = new Date().toISOString()
  const owner = process.env.VPS_MAIN_SPACE_OWNER_USER_ID?.trim() || null
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO spaces (id, name, slug, kind, ownerUserId, createdAt)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(MAIN_SPACE_ID, 'Основное', 'main', 'main', owner, now)

  if (owner) {
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO space_members (spaceId, userId, role, createdAt)
         VALUES (?, ?, 'owner', ?)`,
      )
      .run(MAIN_SPACE_ID, owner, now)
  }

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO settings (id, spaceId, baseCurrency, autoConvert, syncEnabled)
       VALUES ('settings-main', ?, 'USD', 1, 0)`,
    )
    .run(MAIN_SPACE_ID)
}

function backfillSpaceIds(sqlite: Database.Database): void {
  for (const table of SPACE_BACKFILL_TABLES) {
    sqlite
      .prepare(`UPDATE ${table} SET spaceId = ? WHERE spaceId IS NULL OR spaceId = ''`)
      .run(MAIN_SPACE_ID)
  }
}

function rebuildVpsDomainsBindingUnique(sqlite: Database.Database): void {
  const row = sqlite
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'vps_domains'`)
    .get() as { sql?: string } | undefined
  const sql = row?.sql ?? ''
  if (!sql) return
  if (sql.includes('UNIQUE(cfdmBindingId, vpsId)') || sql.includes('UNIQUE (cfdmBindingId, vpsId)')) {
    return
  }

  const colRows = sqlite.prepare(`PRAGMA table_info(vps_domains)`).all() as { name: string }[]
  const hasLbMode = colRows.some((c) => c.name === 'lbMode')
  const lbSelect = hasLbMode ? 'lbMode' : 'NULL'

  sqlite.exec('PRAGMA foreign_keys = OFF')
  sqlite.exec('BEGIN')
  try {
    sqlite.exec(`CREATE TABLE vps_domains_new (
      id TEXT PRIMARY KEY,
      spaceId TEXT NOT NULL DEFAULT 'space-main',
      vpsId TEXT REFERENCES vps(id) ON DELETE SET NULL,
      fqdn TEXT NOT NULL,
      zoneName TEXT NOT NULL,
      hostname TEXT NOT NULL,
      serviceName TEXT NOT NULL,
      serviceSlug TEXT NOT NULL,
      cfdmServiceId INTEGER NOT NULL,
      cfdmBindingId INTEGER NOT NULL,
      source TEXT NOT NULL DEFAULT 'cfdm',
      matchStatus TEXT NOT NULL DEFAULT 'unmatched',
      targetIps TEXT,
      lbMode TEXT,
      syncedAt TEXT NOT NULL,
      UNIQUE(cfdmBindingId, vpsId)
    )`)
    sqlite.exec(`INSERT INTO vps_domains_new (
      id, spaceId, vpsId, fqdn, zoneName, hostname, serviceName, serviceSlug,
      cfdmServiceId, cfdmBindingId, source, matchStatus, targetIps, lbMode, syncedAt
    ) SELECT
      id, COALESCE(spaceId, 'space-main'), vpsId, fqdn, zoneName, hostname, serviceName, serviceSlug,
      cfdmServiceId, cfdmBindingId, source, matchStatus, targetIps, ${lbSelect}, syncedAt
    FROM vps_domains`)
    sqlite.exec('DROP TABLE vps_domains')
    sqlite.exec('ALTER TABLE vps_domains_new RENAME TO vps_domains')
    sqlite.exec('COMMIT')
  } catch (err) {
    sqlite.exec('ROLLBACK')
    throw err
  } finally {
    sqlite.exec('PRAGMA foreign_keys = ON')
  }
}

let migrated = new WeakSet<Database.Database>()

export function resetRuntimeMigrate(): void {
  migrated = new WeakSet()
}

function addColumn(sqlite: Database.Database, sql: string): boolean {
  try {
    sqlite.exec(sql)
    return true
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('duplicate column name:')) return false
    throw error
  }
}

export function ensureRuntimeSchema(sqlite: Database.Database): void {
  if (migrated.has(sqlite)) return
  for (const sql of CORE_TABLE_MIGRATIONS) {
    sqlite.exec(sql)
  }
  for (const sql of COLUMN_MIGRATIONS) addColumn(sqlite, sql)
  // Pre-provider-API DBs: columns appear empty, URLs still sit on accounts → move them once.
  let providerApiAdded = false
  for (const sql of PROVIDER_API_MIGRATIONS) {
    if (addColumn(sqlite, sql)) providerApiAdded = true
  }
  if (providerApiAdded) consolidateAllProviderApiSources(sqlite)
  rebuildVpsDomainsBindingUnique(sqlite)
  ensureMainSpace(sqlite)
  backfillSpaceIds(sqlite)
  sqlite.exec(`
    CREATE INDEX IF NOT EXISTS notification_space_status_created ON notification_log(spaceId, status, createdAt);
    CREATE INDEX IF NOT EXISTS sync_space_started ON sync_log(spaceId, startedAt);
    CREATE INDEX IF NOT EXISTS sync_account_started ON sync_log(spaceId, accountId, startedAt);
    CREATE INDEX IF NOT EXISTS sync_account_finished ON sync_log(spaceId, accountId, status, finishedAt);
    CREATE INDEX IF NOT EXISTS health_space_vps_checked ON vps_health_checks(spaceId, vpsId, checkedAt);
    CREATE INDEX IF NOT EXISTS vps_account ON vps(providerAccountId);
    CREATE INDEX IF NOT EXISTS payments_account ON payments(providerAccountId);
    CREATE INDEX IF NOT EXISTS payments_space_date ON payments(spaceId, date);
    CREATE INDEX IF NOT EXISTS payments_space_account_currency_date ON payments(spaceId, providerAccountId, currency, type, amount, date);
    CREATE INDEX IF NOT EXISTS ledger_space_date ON balance_ledger(spaceId, date);
    CREATE INDEX IF NOT EXISTS ledger_space_account_currency_date ON balance_ledger(spaceId, providerAccountId, currency, direction, amount, date);
    DROP INDEX IF EXISTS ledger_space_account_currency;
    CREATE INDEX IF NOT EXISTS balance_ledger_pending_fx ON balance_ledger(spaceId, fxDate) WHERE fxRate IS NULL AND fxDate IS NOT NULL;
    CREATE INDEX IF NOT EXISTS payments_pending_fx ON payments(spaceId, fxDate) WHERE fxRate IS NULL AND fxDate IS NOT NULL;
    CREATE INDEX IF NOT EXISTS payments_snapshot_extra ON payments(spaceId) WHERE ${extendedSnapshotRow};
    CREATE INDEX IF NOT EXISTS balance_ledger_snapshot_extra ON balance_ledger(spaceId) WHERE ${extendedSnapshotRow};
    CREATE INDEX IF NOT EXISTS ipregion_space_probe_created ON ipregion_runs(spaceId, probePublicIp, createdAt, id);
    CREATE INDEX IF NOT EXISTS ipregion_space_created ON ipregion_runs(spaceId, createdAt, id);
    CREATE INDEX IF NOT EXISTS censorcheck_space_probe_created ON censorcheck_runs(spaceId, probePublicIp, createdAt, id);
    CREATE INDEX IF NOT EXISTS censorcheck_space_created ON censorcheck_runs(spaceId, createdAt, id);
  `)
  // Non-main spaces' notification_state rows written before key prefixing would block main's inserts.
  sqlite.exec(
    `UPDATE notification_state SET key = spaceId || '::' || key
     WHERE spaceId != '${MAIN_SPACE_ID}' AND instr(key, '::') = 0`,
  )
  installFinanceHistory(sqlite)
  migrated.add(sqlite)
}
