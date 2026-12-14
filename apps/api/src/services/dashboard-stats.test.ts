import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeDb, getSqlite, runWithSpace } from '@cfdm/db'
import { resetTestDb, seedTestProvider, seedTestProviderAccount } from '@cfdm/db/test-setup'
import { getSnapshot } from '@cfdm/db/repositories/snapshot'
import { ledgerBalances } from '@cfdm/shared/utils/paid-until'
import { computeInventoryHealth } from '@cfdm/shared/utils/inventory-health'
import { buildPaymentExpiryNotification } from './notifications/rules.js'

import { computeDashboardStats, computeMinRunwayDays } from './dashboard-stats.js'

describe('computeMinRunwayDays', () => {
  const now = new Date(2026, 6, 20, 12)
  const accounts = [{ id: 'acc-1', balanceApi: 0 }]
  const emptyExtra = { payments: [], balanceLedger: [] }

  it('не продлевает предоплату за счёт баланса и старых платежей', () => {
    expect(computeMinRunwayDays([
      { id: 'v', status: 'active', providerAccountId: 'a', tariffType: 'monthly', monthlyRate: 300, paidUntil: '2026-07-21' },
    ], {
      providerAccounts: [{ id: 'a', balanceApi: 900 }],
      payments: [{ vpsId: 'v', type: 'direct_vps_payment', amount: 300 }],
      balanceLedger: [],
    }, now)).toBe(1)
  })

  it('делит общий остаток на суммарный суточный расход с даты получения баланса', () => {
    const ctx = {
      ...emptyExtra,
      providerAccounts: [{ id: 'a', billingMode: 'daily', balanceApi: 100, balanceUpdatedAt: '2026-07-18' }],
    }
    const daily = { status: 'active', providerAccountId: 'a', tariffType: 'daily' }
    expect(computeMinRunwayDays([
      { ...daily, id: 'v1', dailyRate: 2 },
      { ...daily, id: 'v2', dailyRate: 8 },
      { ...daily, id: 'v3', dailyRate: 5, status: 'paused' },
      { ...daily, id: 'v5', tariffType: 'monthly', monthlyRate: 900 },
      { ...daily, id: 'v4', tariffType: 'monthly', monthlyRate: 900, paidUntil: '2026-09-01' },
    ], ctx, now)).toBe(8)
  })

  it('различает ноль, отсутствие данных, дробную ставку и валюты журнала', () => {
    const vps = [{ id: 'v', status: 'active', providerAccountId: 'acc-1', currency: 'RUB', tariffType: 'daily', dailyRate: 0.1 }]
    expect(computeMinRunwayDays(vps, { ...emptyExtra, providerAccounts: accounts }, now)).toBe(0)
    const ctx = { ...emptyExtra, providerAccounts: [{ id: 'acc-1', currency: 'RUB' }] }
    expect(computeMinRunwayDays(vps, ctx, now)).toBeNull()
    expect(computeMinRunwayDays(vps, { ...ctx, balanceLedger: [
      { providerAccountId: 'acc-1', direction: 'credit', amount: 0.3, currency: 'RUB' },
      { providerAccountId: 'acc-1', direction: 'credit', amount: 100, currency: 'USD' },
    ] }, now)).toBe(3)
  })

  it('не выводит срок предоплаты из остатка без даты продления', () => {
    const vps = [{ id: 'v', status: 'active', providerAccountId: 'acc-1', tariffType: 'monthly', monthlyRate: 300 }]
    expect(computeMinRunwayDays(vps, { ...emptyExtra, providerAccounts: accounts }, now)).toBeNull()
  })

  it('не выбирает случайную валюту для смешанного журнала без валюты счёта', () => {
    const rows = ['EUR', 'USD', 'EUR'].map((currency) => ({
      currency, providerAccountId: 'acc-1', amount: 10, direction: 'credit',
    }))
    expect(ledgerBalances(accounts, rows).has('acc-1')).toBe(false)
  })

  it('prepaid: берёт ближайший paidUntil, игнорирует нулевой баланс', () => {
    const days = computeMinRunwayDays(
      [
        {
          id: 'v1',
          status: 'active',
          providerAccountId: 'acc-1',
          tariffType: 'monthly',
          monthlyRate: 500,
          paidUntil: '2026-08-21',
        },
        {
          id: 'v2',
          status: 'active',
          providerAccountId: 'acc-1',
          tariffType: 'monthly',
          monthlyRate: 300,
          paidUntil: '2026-09-01',
        },
      ],
      { providerAccounts: accounts, ...emptyExtra },
      now,
    )
    // 2026-07-20 → 2026-08-21 = 32 дня
    expect(days).toBe(32)
  })

  it('просроченный VPS → запас 0', () => {
    const days = computeMinRunwayDays(
      [
        {
          id: 'v1',
          status: 'active',
          providerAccountId: 'acc-1',
          tariffType: 'monthly',
          monthlyRate: 100,
          paidUntil: '2026-07-01',
        },
        {
          id: 'v2',
          status: 'active',
          providerAccountId: 'acc-1',
          tariffType: 'monthly',
          monthlyRate: 100,
          paidUntil: '2026-09-01',
        },
      ],
      { providerAccounts: accounts, ...emptyExtra },
      now,
    )
    expect(days).toBe(0)
  })

  it('daily: запас из баланса / burn, а не из нулевого paidUntil-логики', () => {
    const days = computeMinRunwayDays(
      [
        {
          id: 'v1',
          status: 'active',
          providerAccountId: 'acc-1',
          tariffType: 'daily',
          dailyRate: 10,
          paidUntil: '2026-07-21',
        },
      ],
      {
        providerAccounts: [{ id: 'acc-1', balanceApi: 100, billingMode: 'daily' }],
        ...emptyExtra,
      },
      now,
    )
    // 100 / 10 = 10 дней покрытия
    expect(days).toBe(10)
  })

  it('без активных с датой → null', () => {
    expect(
      computeMinRunwayDays(
        [{ id: 'v1', status: 'stopped', paidUntil: '2026-08-01' }],
        { providerAccounts: accounts, ...emptyExtra },
        now,
      ),
    ).toBeNull()
  })
})

describe('dashboard totals', () => {
  beforeEach(() => {
    resetTestDb()
    seedTestProvider()
    seedTestProviderAccount()
  })
  afterEach(closeDb)

  it('не теряет успешный синк за пределами последних 50 записей и разделяет пространства', () => {
    const db = getSqlite()
    db.exec(`
      UPDATE provider_accounts SET apiCredentials = 'test';
      INSERT INTO sync_log(id, accountId, startedAt, finishedAt, status)
        VALUES ('ok', 'acc-1', '2020', strftime('%Y-%m-%dT%H:%M:%fZ','now'), 'ok');
      WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<51)
        INSERT INTO sync_log(id, accountId, startedAt, status)
        SELECT 'err'||i,'acc-1','2026','error' FROM seq;
    `)
    expect(computeDashboardStats()).toMatchObject({ staleSyncAccountCount: 0, lastGlobalSyncAt: expect.any(String) })
    expect(computeInventoryHealth(getSnapshot())).toEqual([])
    expect(getSnapshot().syncLog).toHaveLength(50)
    expect(runWithSpace('other', () => computeDashboardStats().lastGlobalSyncAt)).toBeNull()
  })

  it('различает неизвестную сумму, нулевой баланс и частичную оценку расходов', () => {
    const db = getSqlite()
    db.exec("INSERT INTO vps(id,status) VALUES ('missing','active')")
    expect(computeDashboardStats()).toMatchObject({
      monthlyBurnEstimate: null, totalBalanceApi: null, pricedVpsCount: 0, balanceAccountCount: 0,
    })
    db.exec(`
      UPDATE settings SET baseCurrency='RUB';
      UPDATE provider_accounts SET balance_api=0;
      INSERT INTO vps(id,status,currency,monthlyRate) VALUES ('known','active','RUB',99);
    `)
    expect(computeDashboardStats()).toMatchObject({
      monthlyBurnEstimate: 99, totalBalanceApi: 0, activeVpsCount: 2, pricedVpsCount: 1, balanceAccountCount: 1,
    })
  })

  it('считает суммы в базовой валюте, включая резервную ставку, и не подменяет недостающий курс единицей', () => {
    const db = getSqlite()
    db.exec(`
      UPDATE settings SET baseCurrency='RUB';
      UPDATE providers SET usdRate='90,5';
      UPDATE provider_accounts SET currency='USD', balance_api=2;
      INSERT INTO vps(id,providerId,status,currency,tariffType,monthlyRate) VALUES
        ('a','prov-1','active','USD','daily',2), ('b','prov-1','active','RUB','monthly',9.01),
        ('c','prov-1','paused','RUB','monthly',50);
    `)
    expect(computeDashboardStats()).toMatchObject({ monthlyBurnEstimate: 190.01, totalBalanceApi: 181 })
    db.exec("UPDATE providers SET usdRate=NULL")
    expect(computeDashboardStats()).toMatchObject({ monthlyBurnEstimate: null, totalBalanceApi: null })
  })

  it('учитывает все сбои за 24 часа, только активный мониторинг и только текущее пространство', () => {
    const db = getSqlite()
    db.exec(`
      INSERT INTO vps (id, status, monitoringEnabled, last_health_status) VALUES
        ('a','active',1,'down'), ('b','paused',1,'down'), ('c','active',0,'down');
      WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<25)
        INSERT INTO notification_log(id,event,channel,status,createdAt)
        SELECT 'n'||i,'test','webhook','failed',strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 hours') FROM seq;
      INSERT INTO notification_log(id,event,channel,status,createdAt)
        VALUES ('old','test','webhook','failed','2020-01-01'),('next','test','webhook','failed','2099-01-01');
    `)
    expect(computeDashboardStats()).toMatchObject({ failedNotificationCount: 25, monitoredVpsCount: 1, downVpsCount: 1 })
    expect(runWithSpace('other', () => computeDashboardStats().failedNotificationCount)).toBe(0)
  })

  it('включает весь седьмой календарный день в уведомления', () => {
    getSqlite().exec(`
      INSERT INTO vps(id, status, paidUntil) VALUES ('v','active','2026-07-27'), ('v2','active','2026-07-28');
    `)
    expect(buildPaymentExpiryNotification(new Date(2026, 6, 20, 0, 1))?.data).toEqual({ count: 1, vpsIds: ['v'] })
  })
})
