import { addDays, format, subMinutes, subMonths } from 'date-fns'
import type { DataSnapshot, ProviderAccount, ServerProject, Vps, VpsDomain } from '@/types/entities'

const now = new Date()
const day = (offset: number, monthsAgo = 0) => format(subMonths(addDays(now, offset), monthsAgo), 'yyyy-MM-dd')
const ago = (minutes: number) => subMinutes(now, minutes).toISOString()
const currency = 'RUB'
const projects: ServerProject[] = [
  { id: 'p1', name: 'Сеть', color: '#0ea5e9', notes: 'Основной и резервный шлюзы' },
  { id: 'p2', name: 'Платформа', color: '#8b5cf6', notes: 'Сайты, API и базы данных' },
  { id: 'p3', name: 'Мониторинг', color: '#10b981', notes: 'Проверки доступности и резервные копии' },
  { id: 'p4', name: 'Разработка', color: '#f59e0b', notes: 'Сборки и тестовые стенды' },
]
const providers: DataSnapshot['providers'] = ['Северный узел', 'Маяк Хост', 'Облако 54', 'Линия ДЦ'].map((name, i) => ({
  id: 'h' + (i + 1), name, baseCurrency: currency, apiType: 'billmanager',
  apiBaseUrl: `https://panel${i + 1}.example/billmgr`,
}))
const accounts: ProviderAccount[] = ([
  ['a1', 'h1', 'Север · Европа', 3870, 7],
  ['a2', 'h2', 'Маяк · Продакшн', 320, 12],
  ['a3', 'h3', 'Облако · Сибирь', 2050, 18],
  ['a4', 'h4', 'Линия · Запад', 6490, 4460],
  ['a5', 'h2', 'Маяк · Тесты', 1580, 27],
] as const).map(([id, providerId, name, balanceApi, minutes]) => ({
  id, providerId, name, currency, billingMode: id === 'a3' ? 'daily' : 'monthly',
  apiLogin: `team-${id}@north.example`, apiCredentialsSet: true, balanceApi,
  balanceCurrency: currency, balanceAlertBelow: 1000, lastOkSyncAt: ago(minutes), balanceUpdatedAt: ago(minutes),
}))

// Имя, город, страна, аккаунт, проект, ядра, диск, ставка, дней до оплаты, назначение.
const hosts = [
  ['arn-gw01', 'Стокгольм', 'Швеция', 'a1', 'p1', 2, 40, 690, 3, 'Основной шлюз'],
  ['msk-gw01', 'Москва', 'Россия', 'a2', 'p1', 2, 40, 550, 15, 'Резервный шлюз'],
  ['nsk-api01', 'Новосибирск', 'Россия', 'a3', 'p2', 4, 80, 36, 0, 'Сервис API'],
  ['fra-web01', 'Франкфурт', 'Германия', 'a4', 'p2', 4, 80, 1150, -2, 'Веб-приложение'],
  ['ams-db01', 'Амстердам', 'Нидерланды', 'a4', 'p2', 8, 320, 3190, 11, 'Основная база'],
  ['msk-api01', 'Москва', 'Россия', 'a2', 'p2', 4, 80, 990, 6, 'Сервис API'],
  ['spb-db01', 'Санкт-Петербург', 'Россия', 'a2', 'p2', 8, 320, 2690, 18, 'Реплика базы'],
  ['hel-web01', 'Хельсинки', 'Финляндия', 'a1', 'p2', 4, 80, 1290, 21, 'Веб-приложение'],
  ['ekb-mon01', 'Екатеринбург', 'Россия', 'a3', 'p3', 2, 60, 19, 0, 'Сбор метрик'],
  ['nsk-bak01', 'Новосибирск', 'Россия', 'a3', 'p3', 2, 500, 48, 0, 'Хранилище копий'],
  ['msk-ci01', 'Москва', 'Россия', 'a5', 'p4', 8, 160, 1890, 25, 'Сборка приложений'],
  ['arn-mon01', 'Стокгольм', 'Швеция', 'a1', 'p3', 2, 40, 690, 9, 'Внешние проверки'],
  ['fra-dev01', 'Франкфурт', 'Германия', 'a4', 'p4', 2, 40, 620, -8, 'Тестовый стенд'],
  ['msk-old01', 'Москва', 'Россия', 'a5', 'p4', 1, 20, 350, -75, 'Архив сборок'],
] as const
const vps: (Vps & { lastHealthStatus?: string })[] = hosts.map(([label, city, country, providerAccountId, projectId, vcpu, diskGb, rate, days, purpose], i) => {
  const account = accounts.find(a => a.id === providerAccountId)!
  const daily = account.billingMode === 'daily'
  const status = label === 'msk-old01' ? 'archived' : label === 'fra-dev01' ? 'paused' : 'active'
  return {
    id: 'v' + (i + 1), spaceId: 'main', access: 'owned', externalId: String(4200 + i),
    ip: ['192.0.2.', '198.51.100.', '203.0.113.'][i % 3] + (11 + i), dns: label + '.example',
    country, city, datacenter: label.slice(0, 3).toUpperCase() + '-1', providerAccountId, providerId: account.providerId,
    projectId, project: projects.find(p => p.id === projectId)!.name, purpose, notes: purpose,
    status, lastHealthStatus: label === 'fra-web01' ? 'down' : 'up', createdAt: day(-330 + i * 19), environment: projectId === 'p4' ? 'dev' : 'prod',
    os: i % 2 ? 'Ubuntu 24.04 LTS' : 'Debian 12', virtualization: 'KVM', vcpu, ramGb: vcpu * 2,
    diskGb, diskType: diskGb > 320 ? 'SSD' : 'NVMe', bandwidthTb: 10, sshPort: 22,
    backupEnabled: projectId === 'p2', monitoringEnabled: status === 'active' && projectId !== 'p4',
    currency, tariffType: account.billingMode!, monthlyRate: daily ? null : rate, dailyRate: daily ? rate : null,
    paidUntil: daily ? undefined : day(days), customData: { team: projectId === 'p2' ? 'Платформа' : 'Инфраструктура' },
  }
})

const services = [
  ['edge', 'Шлюз', 'failover', [1, 2]],
  ['api', 'API', 'round_robin', [3, 6]],
  ['www', 'Веб', 'round_robin', [4, 8]],
  ['status', 'Мониторинг', 'failover', [9, 12]],
  ['ci', 'Сборка', null, [11]],
] as const
const domains: VpsDomain[] = services.flatMap(([hostname, serviceName, lbMode, numbers], i) =>
  numbers.map(n => ({
    id: 'd' + n, vpsId: 'v' + n, hostname, fqdn: hostname + '.north.example', zoneName: 'north.example',
    serviceName, serviceSlug: hostname, cfdmServiceId: i + 1, cfdmBindingId: n, lbMode,
    targetIps: JSON.stringify([vps[n - 1].ip]), source: 'cfdm', matchStatus: 'matched' as const, syncedAt: ago(5),
  })),
)

const payments: DataSnapshot['payments'] = []
const balanceLedger: DataSnapshot['balanceLedger'] = []
for (const account of accounts) {
  const providerAccountId = account.id
  const machines = vps.filter(v => v.providerAccountId === account.id)
  const daily = machines.reduce((total, v) => total + (v.dailyRate ?? 0), 0)
  const opening = account.balanceApi! + (account.id === 'a4' ? 800 : 0)
  balanceLedger.push({ id: 'opening-' + account.id, type: 'manual', providerAccountId, date: day(-185), currency,
    amount: opening, direction: 'credit', note: 'Начальный остаток' })
  for (let month = 0; month < 6; month++) {
    for (const v of machines) {
      if (!v.monthlyRate || v.status !== 'active') continue
      const date = format(subMonths(new Date(v.paidUntil! + 'T12:00'), month + 1), 'yyyy-MM-dd')
      if (date < v.createdAt) continue
      payments.push({ id: `pay-${v.id}-${month}`, date, providerAccountId, currency, amount: v.monthlyRate,
        type: 'direct_vps_payment', vpsId: v.id, note: 'Продление ' + v.dns })
    }
    if (!daily) continue
    const credit = { id: 'credit-' + month, date: day(0, month + 1), providerAccountId, currency,
      amount: daily * 30, note: 'Пополнение на 30 дней' }
    payments.push({ ...credit, type: 'provider_balance_topup' })
    balanceLedger.push({ ...credit, type: 'manual', direction: 'credit' },
      { ...credit, type: 'manual', id: 'debit-' + month, date: day(0, month), direction: 'debit', note: 'Суточные списания за период' })
  }
}
payments.sort((a, b) => b.date.localeCompare(a.date))
balanceLedger.sort((a, b) => b.date.localeCompare(a.date))

const syncLog: DataSnapshot['syncLog'] = []
for (let run = 0; run < 3; run++) {
  for (const [i, account] of accounts.entries()) {
    const failed = account.id === 'a4'
    const minutes = [7, 12, 18, 22, 27][i] + run * 60
    syncLog.push({ id: `log-${account.id}-${run}`, accountId: account.id, startedAt: ago(minutes + 1), finishedAt: ago(minutes),
      status: failed ? 'error' : 'ok', error: failed ? 'Превышено время ожидания ответа BILLmanager' : undefined,
      summary: failed ? null : {
        vpsCount: vps.filter(v => v.providerAccountId === account.id).length,
        paymentsCount: payments.filter(p => p.providerAccountId === account.id).length,
      } })
  }
}
const snapshot: DataSnapshot = {
  providers, providerAccounts: accounts, serverProjects: projects, vps, vpsDomains: domains, payments, balanceLedger, syncLog,
  settings: [{
    id: 'settings-main', baseCurrency: currency, autoConvert: true, ratesUrl: 'https://rates.example/latest',
    syncEnabled: true, syncIntervalMinutes: 60, syncTariffsIntervalMinutes: 1440, showQuickActions: true,
    integrationEnabled: true, integrationTokenSet: true, integrationLastSyncAt: ago(5), cfdmApiUrl: 'https://dns.example',
    telegramApiUrl: 'https://bot.example', telegramBotTokenSet: true, webhookEnabled: true, webhookUrl: 'https://events.example',
    notifyLowBalanceEnabled: true, notifyPaymentExpiryEnabled: true, notifySyncDigestEnabled: true,
    notifyVpsDownEnabled: true, notifyNewTariffsEnabled: true, notifyIntervalMinutes: 60, uptimeCheckIntervalMinutes: 5,
    customFields: [{ key: 'team', label: 'Команда', type: 'text' }],
  }],
  activeTariffs: vps.slice(0, 12).map(v => ({
    id: 'plan-' + v.id, providerAccountId: v.providerAccountId, providerId: v.providerId, externalId: v.externalId,
    name: `${v.datacenter} · ${v.diskType} ${v.ramGb}`, vcpu: v.vcpu, ramGb: v.ramGb, diskGb: v.diskGb, diskType: v.diskType,
    monthlyRate: v.monthlyRate ?? v.dailyRate! * 30, currency, location: v.city, country: v.country,
    datacenterKey: v.datacenter, datacenterName: v.datacenter, orderAvailable: true, virtualization: v.virtualization,
  })),
}

export function snapshotFixture(): DataSnapshot {
  return structuredClone(snapshot)
}
