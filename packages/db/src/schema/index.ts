import { sqliteTable, text, integer, real, uniqueIndex, index } from 'drizzle-orm/sqlite-core'
import { sql } from 'drizzle-orm'
import { extendedSnapshotRow } from '../snapshot-columns.js'

export const spaces = sqliteTable('spaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  kind: text('kind').notNull().default('personal'),
  ownerUserId: text('ownerUserId'),
  createdAt: text('createdAt').notNull(),
  /** Soft-delete (корзина); null = active */
  deletedAt: text('deletedAt'),
})

export const spaceMembers = sqliteTable(
  'space_members',
  {
    spaceId: text('spaceId')
      .notNull()
      .references(() => spaces.id),
    userId: text('userId').notNull(),
    role: text('role').notNull().default('member'),
    createdAt: text('createdAt').notNull(),
  },
  (t) => ({
    pk: uniqueIndex('space_members_pk').on(t.spaceId, t.userId),
  }),
)

export const vpsGrants = sqliteTable(
  'vps_grants',
  {
    id: text('id').primaryKey(),
    vpsId: text('vpsId')
      .notNull()
      .references(() => vps.id),
    fromSpaceId: text('fromSpaceId')
      .notNull()
      .references(() => spaces.id),
    toSpaceId: text('toSpaceId')
      .notNull()
      .references(() => spaces.id),
    permission: text('permission').notNull().default('read'),
    grantedByUserId: text('grantedByUserId'),
    createdAt: text('createdAt').notNull(),
  },
  (t) => ({
    uniq: uniqueIndex('vps_grants_vps_to').on(t.vpsId, t.toSpaceId),
  }),
)

export const providers = sqliteTable('providers', {
  id: text('id').primaryKey(),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  name: text('name').notNull(),
  website: text('website'),
  contact: text('contact'),
  baseCurrency: text('baseCurrency'),
  usdRate: text('usdRate'),
  eurRate: text('eurRate'),
  notes: text('notes'),
  apiType: text('apiType'),
  apiBaseUrl: text('apiBaseUrl'),
})

export const providerAccounts = sqliteTable('provider_accounts', {
  id: text('id').primaryKey(),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  providerId: text('providerId')
    .notNull()
    .references(() => providers.id),
  name: text('name').notNull(),
  panelUrl: text('panelUrl'),
  currency: text('currency'),
  billingMode: text('billingMode'),
  notes: text('notes'),
  apiType: text('apiType'),
  apiBaseUrl: text('apiBaseUrl'),
  apiCredentials: text('apiCredentials'),
  balanceApi: real('balance_api'),
  balanceCurrency: text('balance_currency'),
  balanceUpdatedAt: text('balance_updated_at'),
  enoughmoneyto: text('enoughmoneyto'),
  balanceAlertBelow: real('balance_alert_below'),
})

export const serverProjects = sqliteTable('server_projects', {
  id: text('id').primaryKey(),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  name: text('name').notNull(),
  color: text('color'),
  sortOrder: integer('sortOrder').default(0),
  notes: text('notes'),
  createdAt: text('createdAt'),
})

export const vps = sqliteTable('vps', {
  id: text('id').primaryKey(),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  ip: text('ip'),
  ipv6: text('ipv6'),
  additionalIps: text('additionalIps'),
  dns: text('dns'),
  providerId: text('providerId').references(() => providers.id),
  providerAccountId: text('providerAccountId').references(() => providerAccounts.id),
  country: text('country'),
  city: text('city'),
  datacenter: text('datacenter'),
  os: text('os'),
  vcpu: real('vcpu'),
  ramGb: real('ramGb'),
  diskGb: real('diskGb'),
  diskType: text('diskType'),
  virtualization: text('virtualization'),
  bandwidthTb: real('bandwidthTb'),
  sshPort: integer('sshPort'),
  rootUser: text('rootUser'),
  purpose: text('purpose'),
  environment: text('environment'),
  project: text('project'),
  projectId: text('projectId').references(() => serverProjects.id),
  monitoringEnabled: integer('monitoringEnabled'),
  backupEnabled: integer('backupEnabled'),
  status: text('status'),
  tariffType: text('tariffType'),
  currency: text('currency'),
  dailyRate: real('dailyRate'),
  monthlyRate: real('monthlyRate'),
  createdAt: text('createdAt'),
  paidUntil: text('paidUntil'),
  notes: text('notes'),
  userOverrides: text('userOverrides'),
  customData: text('customData'),
  lastHealthStatus: text('last_health_status'),
  lastHealthCheckedAt: text('last_health_checked_at'),
}, (t) => ({
  vps_account: index('vps_account').on(t.providerAccountId),
}))

export const vpsTariffHistory = sqliteTable('vps_tariff_history', {
  spaceId: text('spaceId').notNull().references(() => spaces.id),
  vpsId: text('vpsId').notNull().references(() => vps.id, { onDelete: 'cascade' }),
  effectiveFrom: text('effectiveFrom').notNull(),
  billingState: text('billingState', { enum: ['paid', 'free', 'unknown'] }),
  tariffType: text('tariffType'),
  dailyRate: real('dailyRate'),
  monthlyRate: real('monthlyRate'),
  currency: text('currency'),
  source: text('source', { enum: ['manual', 'sync', 'migration'] }).notNull(),
}, (t) => ({
  start: uniqueIndex('tariff_history_start').on(t.spaceId, t.vpsId, t.effectiveFrom),
}))

export const financialPlans = sqliteTable('financial_plans', {
  id: text('id').primaryKey(),
  spaceId: text('spaceId').notNull().references(() => spaces.id),
  kind: text('kind', { enum: ['payment', 'ledger'] }).notNull(),
  type: text('type').notNull(),
  date: text('date').notNull(),
  amount: real('amount').notNull(),
  currency: text('currency').notNull(),
  providerAccountId: text('providerAccountId').notNull().references(() => providerAccounts.id),
  direction: text('direction'),
  vpsId: text('vpsId').references(() => vps.id, { onDelete: 'set null' }),
  note: text('note'),
  status: text('status', { enum: ['planned', 'posted', 'cancelled'] }).notNull().default('planned'),
  postedId: text('postedId'),
  serviceFrom: text('serviceFrom'),
  serviceUntil: text('serviceUntil'),
}, (t) => ({
  posted: uniqueIndex('financial_plans_posted').on(t.spaceId, t.kind, t.postedId),
  due: index('financial_plans_due').on(t.spaceId, t.status, t.date),
}))

export const fxRates = sqliteTable('fx_rates', {
  spaceId: text('spaceId').notNull().references(() => spaces.id),
  date: text('date').notNull(),
  base: text('base').notNull(),
  rates: text('rates').notNull(),
}, (t) => ({
  day: uniqueIndex('fx_rates_day').on(t.spaceId, t.date),
}))

function transactionColumns() {
  return {
    serviceFrom: text('serviceFrom'),
    serviceUntil: text('serviceUntil'),
    fxRate: real('fxRate'),
    fxBase: text('fxBase'),
    fxSource: text('fxSource', { enum: ['identity', 'provider', 'global'] }),
    fxDate: text('fxDate'),
  }
}

export const payments = sqliteTable('payments', {
  ...transactionColumns(),
  id: text('id').primaryKey(),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  type: text('type').notNull(),
  date: text('date').notNull(),
  amount: real('amount').notNull(),
  currency: text('currency'),
  providerAccountId: text('providerAccountId').references(() => providerAccounts.id),
  vpsId: text('vpsId').references(() => vps.id),
  note: text('note'),
}, (t) => ({
  payments_account: index('payments_account').on(t.providerAccountId),
  payments_space_date: index('payments_space_date').on(t.spaceId, t.date),
  snapshotExtra: index('payments_snapshot_extra').on(t.spaceId).where(sql.raw(extendedSnapshotRow)),
  payments_space_account_currency_date: index('payments_space_account_currency_date')
    .on(t.spaceId, t.providerAccountId, t.currency, t.type, t.amount, t.date),
  pendingFx: index('payments_pending_fx').on(t.spaceId, t.fxDate)
    .where(sql`${t.fxRate} is null and ${t.fxDate} is not null`),
}))

export const balanceLedger = sqliteTable('balance_ledger', {
  ...transactionColumns(),
  id: text('id').primaryKey(),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  type: text('type').notNull(),
  date: text('date').notNull(),
  amount: real('amount').notNull(),
  currency: text('currency'),
  direction: text('direction'),
  providerAccountId: text('providerAccountId').references(() => providerAccounts.id),
  vpsId: text('vpsId').references(() => vps.id),
  note: text('note'),
}, (t) => ({
  ledger_space_date: index('ledger_space_date').on(t.spaceId, t.date),
  snapshotExtra: index('balance_ledger_snapshot_extra').on(t.spaceId).where(sql.raw(extendedSnapshotRow)),
  ledger_space_account_currency_date: index('ledger_space_account_currency_date')
    .on(t.spaceId, t.providerAccountId, t.currency, t.direction, t.amount, t.date),
  pendingFx: index('balance_ledger_pending_fx').on(t.spaceId, t.fxDate)
    .where(sql`${t.fxRate} is null and ${t.fxDate} is not null`),
}))

export const settings = sqliteTable('settings', {
  id: text('id').primaryKey(),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  baseCurrency: text('baseCurrency'),
  ratesUrl: text('ratesUrl'),
  autoConvert: integer('autoConvert'),
  ratesUpdatedAt: text('ratesUpdatedAt'),
  syncEnabled: integer('syncEnabled'),
  syncIntervalMinutes: integer('syncIntervalMinutes'),
  syncTariffsIntervalMinutes: integer('syncTariffsIntervalMinutes'),
  customFields: text('customFields'),
  telegramBotToken: text('telegramBotToken'),
  telegramChatId: text('telegramChatId'),
  telegramApiUrl: text('telegramApiUrl'),
  notifyPaymentExpiryEnabled: integer('notifyPaymentExpiryEnabled'),
  notifyNewTariffsEnabled: integer('notifyNewTariffsEnabled'),
  telegramMessageThreadId: text('telegramMessageThreadId'),
  notifyLowBalanceEnabled: integer('notifyLowBalanceEnabled'),
  notifySyncDigestEnabled: integer('notifySyncDigestEnabled'),
  notifyVpsDownEnabled: integer('notifyVpsDownEnabled'),
  webhookUrl: text('webhookUrl'),
  webhookEnabled: integer('webhookEnabled'),
  notifyIntervalMinutes: integer('notifyIntervalMinutes'),
  uptimeCheckIntervalMinutes: integer('uptimeCheckIntervalMinutes'),
  appSwitcherJson: text('appSwitcherJson'),
  integrationToken: text('integrationToken'),
  integrationEnabled: integer('integrationEnabled'),
  integrationLastSyncAt: text('integrationLastSyncAt'),
  cfdmApiUrl: text('cfdmApiUrl'),
  showQuickActions: integer('showQuickActions'),
})

export const vpsDomains = sqliteTable(
  'vps_domains',
  {
    id: text('id').primaryKey(),
    spaceId: text('spaceId')
      .notNull()
      .default('space-main')
      .references(() => spaces.id),
    vpsId: text('vpsId').references(() => vps.id, { onDelete: 'set null' }),
    fqdn: text('fqdn').notNull(),
    zoneName: text('zoneName').notNull(),
    hostname: text('hostname').notNull(),
    serviceName: text('serviceName').notNull(),
    serviceSlug: text('serviceSlug').notNull(),
    cfdmServiceId: integer('cfdmServiceId').notNull(),
    cfdmBindingId: integer('cfdmBindingId').notNull(),
    source: text('source').notNull().default('cfdm'),
    matchStatus: text('matchStatus').notNull().default('unmatched'),
    targetIps: text('targetIps'),
    lbMode: text('lbMode'),
    syncedAt: text('syncedAt').notNull(),
  },
  (t) => ({
    bindingVpsUniq: uniqueIndex('vps_domains_binding_vps').on(t.cfdmBindingId, t.vpsId),
  }),
)

export const notificationLog = sqliteTable('notification_log', {
  id: text('id').primaryKey(),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  event: text('event').notNull(),
  channel: text('channel').notNull(),
  status: text('status').notNull(),
  fingerprint: text('fingerprint'),
  message: text('message'),
  payload: text('payload'),
  createdAt: text('createdAt').notNull(),
}, (t) => ({
  failedWindow: index('notification_space_status_created').on(t.spaceId, t.status, t.createdAt),
}))

export const notificationState = sqliteTable('notification_state', {
  key: text('key').primaryKey(),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  lastFingerprint: text('lastFingerprint'),
  lastSentAt: text('lastSentAt'),
  lastStatus: text('lastStatus'),
})

export const vpsHealthChecks = sqliteTable('vps_health_checks', {
  id: text('id').primaryKey(),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  vpsId: text('vpsId')
    .notNull()
    .references(() => vps.id),
  checkedAt: text('checkedAt').notNull(),
  status: text('status').notNull(),
  latencyMs: integer('latencyMs'),
  error: text('error'),
}, (t) => ({
  health_space_vps_checked: index('health_space_vps_checked').on(t.spaceId, t.vpsId, t.checkedAt),
}))

export const auditLog = sqliteTable('audit_log', {
  id: text('id').primaryKey(),
  eventId: text('eventId'),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  entity: text('entity').notNull(),
  entityId: text('entityId').notNull(),
  action: text('action').notNull(),
  diff: text('diff'),
  actorUserId: text('actorUserId'),
  createdAt: text('createdAt').notNull(),
})

export const syncLog = sqliteTable('sync_log', {
  id: text('id').primaryKey(),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  accountId: text('accountId')
    .notNull()
    .references(() => providerAccounts.id),
  startedAt: text('startedAt').notNull(),
  finishedAt: text('finishedAt'),
  status: text('status'),
  vpsCount: integer('vpsCount'),
  paymentsCount: integer('paymentsCount'),
  error: text('error'),
  summary: text('summary'),
}, (t) => ({
  sync_space_started: index('sync_space_started').on(t.spaceId, t.startedAt),
  sync_account_started: index('sync_account_started').on(t.spaceId, t.accountId, t.startedAt),
  sync_account_finished: index('sync_account_finished').on(t.spaceId, t.accountId, t.status, t.finishedAt),
}))

export const activeTariffs = sqliteTable('active_tariffs', {
  id: text('id').primaryKey(),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  providerAccountId: text('providerAccountId')
    .notNull()
    .references(() => providerAccounts.id),
  providerId: text('providerId')
    .notNull()
    .references(() => providers.id),
  externalId: text('externalId').notNull(),
  datacenterKey: text('datacenterKey'),
  datacenterName: text('datacenterName'),
  name: text('name'),
  desc: text('desc'),
  vcpu: integer('vcpu'),
  ramGb: real('ramGb'),
  diskGb: integer('diskGb'),
  diskType: text('diskType'),
  virtualization: text('virtualization'),
  channel: text('channel'),
  location: text('location'),
  country: text('country'),
  cpuModel: text('cpuModel'),
  orderAvailable: integer('orderAvailable'),
  price: text('price'),
  syncedAt: text('syncedAt'),
})

export const tariffSyncOptions = sqliteTable('tariff_sync_options', {
  providerAccountId: text('providerAccountId')
    .primaryKey()
    .references(() => providerAccounts.id),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  datacenters: text('datacenters'),
  periods: text('periods'),
  syncedAt: text('syncedAt'),
})

export const topologyDiagrams = sqliteTable('topology_diagrams', {
  id: text('id').primaryKey(),
  spaceId: text('spaceId')
    .notNull()
    .default('space-main')
    .references(() => spaces.id),
  name: text('name').notNull(),
  document: text('document').notNull().default('{"nodes":[],"edges":[],"viewport":{"x":0,"y":0,"zoom":1}}'),
  locked: integer('locked').notNull().default(0),
  createdAt: text('createdAt').notNull(),
  updatedAt: text('updatedAt').notNull(),
})

export const censorcheckRuns = sqliteTable(
  'censorcheck_runs',
  {
    id: text('id').primaryKey(),
    spaceId: text('spaceId')
      .notNull()
      .default('space-main')
      .references(() => spaces.id),
    runId: text('runId').notNull(),
    probePublicIp: text('probePublicIp').notNull(),
    claimedPublicIp: text('claimedPublicIp'),
    matchedVpsId: text('matchedVpsId').references(() => vps.id, { onDelete: 'set null' }),
    status: text('status').notNull(),
    schemaVersion: integer('schemaVersion').notNull().default(1),
    launcherVersion: text('launcherVersion'),
    censorcheckVersion: text('censorcheckVersion'),
    summaryJson: text('summaryJson').notNull().default('{}'),
    createdAt: text('createdAt').notNull(),
    completedAt: text('completedAt').notNull(),
    observedSourceIp: text('observedSourceIp'),
    detectedHoster: text('detectedHoster'),
  },
  (t) => ({
    censorcheck_space_probe_created: index('censorcheck_space_probe_created').on(t.spaceId, t.probePublicIp, t.createdAt, t.id),
    censorcheck_space_created: index('censorcheck_space_created').on(t.spaceId, t.createdAt, t.id),
    runIdUniq: uniqueIndex('censorcheck_runs_runId').on(t.runId),
    probeCreated: index('censorcheck_runs_probe_created').on(t.probePublicIp, t.createdAt),
    matchedCreated: index('censorcheck_runs_matched_created').on(t.matchedVpsId, t.createdAt),
    created: index('censorcheck_runs_created').on(t.createdAt),
  }),
)

export const censorcheckResults = sqliteTable(
  'censorcheck_results',
  {
    id: text('id').primaryKey(),
    runId: text('runId')
      .notNull()
      .references(() => censorcheckRuns.id, { onDelete: 'cascade' }),
    serviceKey: text('serviceKey').notNull(),
    serviceLabel: text('serviceLabel').notNull(),
    category: text('category').notNull(),
    status: text('status').notNull(),
    httpStatus: integer('httpStatus'),
    detail: text('detail'),
    rawJson: text('rawJson'),
  },
  (t) => ({
    runIdx: index('censorcheck_results_runId').on(t.runId),
    serviceStatus: index('censorcheck_results_service_status').on(t.serviceKey, t.status),
  }),
)

export const ipregionRuns = sqliteTable(
  'ipregion_runs',
  {
    id: text('id').primaryKey(),
    spaceId: text('spaceId')
      .notNull()
      .default('space-main')
      .references(() => spaces.id),
    runId: text('runId').notNull(),
    probePublicIp: text('probePublicIp').notNull(),
    claimedPublicIp: text('claimedPublicIp'),
    matchedVpsId: text('matchedVpsId').references(() => vps.id, { onDelete: 'set null' }),
    status: text('status').notNull(),
    schemaVersion: integer('schemaVersion').notNull().default(1),
    launcherVersion: text('launcherVersion'),
    ipregionVersion: text('ipregionVersion'),
    summaryJson: text('summaryJson').notNull().default('{}'),
    createdAt: text('createdAt').notNull(),
    completedAt: text('completedAt').notNull(),
    observedSourceIp: text('observedSourceIp'),
    detectedHoster: text('detectedHoster'),
  },
  (t) => ({
    ipregion_space_probe_created: index('ipregion_space_probe_created').on(t.spaceId, t.probePublicIp, t.createdAt, t.id),
    ipregion_space_created: index('ipregion_space_created').on(t.spaceId, t.createdAt, t.id),
    runIdUniq: uniqueIndex('ipregion_runs_runId').on(t.runId),
    probeCreated: index('ipregion_runs_probe_created').on(t.probePublicIp, t.createdAt),
    matchedCreated: index('ipregion_runs_matched_created').on(t.matchedVpsId, t.createdAt),
    created: index('ipregion_runs_created').on(t.createdAt),
  }),
)

export const ipregionResults = sqliteTable(
  'ipregion_results',
  {
    id: text('id').primaryKey(),
    runId: text('runId')
      .notNull()
      .references(() => ipregionRuns.id, { onDelete: 'cascade' }),
    serviceKey: text('serviceKey').notNull(),
    serviceLabel: text('serviceLabel').notNull(),
    serviceGroup: text('group').notNull(),
    countryIpv4: text('countryIpv4'),
    countryIpv6: text('countryIpv6'),
    status: text('status').notNull(),
  },
  (t) => ({
    runIdx: index('ipregion_results_runId').on(t.runId),
    serviceStatus: index('ipregion_results_service_status').on(t.serviceKey, t.status),
  }),
)

export const now = sql`(datetime('now'))`
