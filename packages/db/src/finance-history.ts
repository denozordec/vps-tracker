import { AsyncLocalStorage } from 'node:async_hooks'
import type Database from 'better-sqlite3'
import { convertCurrency, convertWithProviderRate, type RatesData } from '@cfdm/shared/utils/billing'
import { toIsoCurrency } from '@cfdm/shared/utils/currency'
import { calendarDate, localDateKey } from '@cfdm/shared/utils/paid-until'

type FinanceSource = 'sync' | 'restore' | 'correction' | 'migration'
const source = new AsyncLocalStorage<FinanceSource>()

export function withFinanceSource<T>(origin: FinanceSource, run: () => T): T {
  return source.run(origin, run)
}

function day(value: unknown) {
  const parsed = calendarDate(String(value))
  return parsed ? localDateKey(parsed) : null
}

/** У старого VPS известна цена на момент миграции, но не на момент создания. */
export function seedTariffHistory(sqlite: Database.Database, spaceId: string | null = null) {
  sqlite.prepare(`
    INSERT INTO vps_tariff_history (spaceId, vpsId, effectiveFrom, tariffType, dailyRate, monthlyRate, currency, source, billingState)
    SELECT v.spaceId, v.id, ?, v.tariffType, v.dailyRate, v.monthlyRate, v.currency, 'migration',
      CASE WHEN v.status = 'active' THEN 'paid' ELSE 'unknown' END
    FROM vps v WHERE (? IS NULL OR v.spaceId = ?)
      AND NOT EXISTS (SELECT 1 FROM vps_tariff_history h WHERE h.spaceId = v.spaceId AND h.vpsId = v.id AND h.billingState IS NOT NULL)
    ON CONFLICT(spaceId, vpsId, effectiveFrom) DO UPDATE SET billingState = excluded.billingState
  `).run(localDateKey(), spaceId, spaceId)
}

export function hasCrossSpaceHistory(sqlite: Database.Database) {
  return !!sqlite.prepare(`
    SELECT 1 FROM vps_tariff_history h JOIN vps v ON v.id = h.vpsId WHERE h.spaceId <> v.spaceId
    UNION ALL
    SELECT 1 FROM financial_plans p JOIN provider_accounts a ON a.id = p.providerAccountId
    LEFT JOIN vps v ON v.id = p.vpsId
    LEFT JOIN payments f ON p.kind = 'payment' AND f.id = p.postedId
    LEFT JOIN balance_ledger b ON p.kind = 'ledger' AND b.id = p.postedId
    WHERE p.spaceId <> a.spaceId OR p.spaceId <> v.spaceId OR p.spaceId <> f.spaceId OR p.spaceId <> b.spaceId
    LIMIT 1
  `).get()
}

function snapshot(date: string | null, currency: string | null, base: string | null, providerBase: string | null,
  usdRate: string | null, eurRate: string | null, globalBase: string | null, rates: string | null) {
  if (!date || source.getStore() === 'migration') return null
  const baseCurrency = toIsoCurrency(base || 'RUB')
  // Настройка хостера подтверждает курс только на сегодняшний день.
  const provider = date === localDateKey() ? { baseCurrency: providerBase, usdRate, eurRate } : null
  const global = globalBase && rates ? { base: globalBase, rates: JSON.parse(rates) } : null
  const result = convertWithProviderRate(1, currency || baseCurrency, provider, { baseCurrency }, global)
  const known = result.source !== 'no-rates' && result.value > 0 && Number.isFinite(result.value)
  return JSON.stringify([known ? result.value : null, baseCurrency,
    known ? (result.source === 'native' ? 'identity' : result.source) : null, date])
}

const journals = ['payments', 'balance_ledger']

/** Триггеры привязаны к соединению приложения, функции не требуются для чтения файла SQLite. */
export function installFinanceHistory(sqlite: Database.Database) {
  sqlite.function('cfdm_day', day)
  sqlite.function('cfdm_today', () => localDateKey())
  sqlite.function('cfdm_source', () => source.getStore() ?? 'manual')
  sqlite.function('cfdm_fx', snapshot)
  sqlite.function('cfdm_cross', (currency: string, base: string, rateBase: string, rates: string) => {
    const rate = convertCurrency(1, currency, base, { base: rateBase, rates: JSON.parse(rates) })
    return rate > 0 && Number.isFinite(rate) ? rate : null
  })
  seedTariffHistory(sqlite)
  for (const action of ['INSERT', 'UPDATE']) {
    const changed = (columns: string[]) => action === 'INSERT' ? '1'
      : columns.map(c => `OLD.${c} IS NOT NEW.${c}`).join(' OR ')
    sqlite.exec(`
      CREATE TEMP TRIGGER IF NOT EXISTS tariff_${action} AFTER ${action} ON main.vps
      WHEN cfdm_source() IN ('manual', 'sync', 'migration')
        AND (${changed(['tariffType', 'dailyRate', 'monthlyRate', 'currency', 'status'])})
      BEGIN
        INSERT INTO vps_tariff_history (spaceId, vpsId, effectiveFrom, tariffType, dailyRate, monthlyRate, currency, source, billingState)
        VALUES (NEW.spaceId, NEW.id, cfdm_today(), NEW.tariffType, NEW.dailyRate, NEW.monthlyRate, NEW.currency, cfdm_source(),
          CASE WHEN ${changed(['status'])} THEN CASE WHEN NEW.status = 'active' THEN 'paid' ELSE 'unknown' END
          ELSE coalesce((SELECT billingState FROM vps_tariff_history
            WHERE spaceId = NEW.spaceId AND vpsId = NEW.id AND effectiveFrom <= cfdm_today()
            ORDER BY effectiveFrom DESC LIMIT 1), 'unknown') END)
        ON CONFLICT(spaceId, vpsId, effectiveFrom) DO UPDATE SET
          tariffType = excluded.tariffType, dailyRate = excluded.dailyRate,
          monthlyRate = excluded.monthlyRate, currency = excluded.currency, source = excluded.source,
          billingState = excluded.billingState;
      END;
    `)
    for (const table of [...journals, 'financial_plans']) {
      sqlite.exec(`
        CREATE TEMP TRIGGER IF NOT EXISTS ${table}_period_${action} BEFORE ${action} ON main.${table}
        WHEN (NEW.serviceFrom IS NOT NULL OR NEW.serviceUntil IS NOT NULL)
          AND (cfdm_day(NEW.serviceFrom) IS NOT NEW.serviceFrom OR cfdm_day(NEW.serviceUntil) IS NOT NEW.serviceUntil
            OR NEW.serviceFrom IS NULL OR NEW.serviceUntil IS NULL OR NEW.serviceUntil < NEW.serviceFrom)
        BEGIN SELECT RAISE(ABORT, 'Invalid service period'); END;
      `)
    }
    for (const table of journals) {
      sqlite.exec(`
        CREATE TEMP TRIGGER IF NOT EXISTS ${table}_fx_${action} AFTER ${action} ON main.${table}
        WHEN cfdm_source() <> 'restore' AND (${changed(['date', 'currency', 'providerAccountId', 'spaceId'])})
        BEGIN
          UPDATE ${table} SET (fxRate, fxBase, fxSource, fxDate) = (
            WITH quote AS MATERIALIZED (
              SELECT cfdm_fx(cfdm_day(NEW.date),
                COALESCE(NULLIF(trim(NEW.currency), ''), NULLIF(trim(a.currency), ''),
                  NULLIF(trim(a.balance_currency), ''), NULLIF(trim(p.baseCurrency), '')),
                s.baseCurrency, p.baseCurrency, p.usdRate, p.eurRate, f.base, f.rates) AS data
              FROM (SELECT 1)
              LEFT JOIN settings s ON s.spaceId = NEW.spaceId
              LEFT JOIN provider_accounts a ON a.id = NEW.providerAccountId AND a.spaceId = NEW.spaceId
              LEFT JOIN providers p ON p.id = a.providerId AND p.spaceId = NEW.spaceId
              LEFT JOIN fx_rates f ON f.spaceId = NEW.spaceId AND f.date = cfdm_day(NEW.date)
              ORDER BY s.id
              LIMIT 1
            )
            SELECT data ->> 0, data ->> 1, data ->> 2, data ->> 3 FROM quote
          ) WHERE rowid = NEW.rowid;
        END;
      `)
    }
  }
}

/** Первый подтверждённый курс закрывает пробел, уже рассчитанные операции не меняются. */
export function saveGlobalRates(sqlite: Database.Database, spaceId: string, rates: RatesData) {
  const date = rates.date ? day(rates.date.slice(0, 10)) : localDateKey()
  const entries = Object.entries(rates.rates).filter(([code, rate]) =>
    /^[A-Z]{3}$/.test(code) && rate > 0 && Number.isFinite(rate))
  if (!date || !entries.length) return
  const payload = JSON.stringify(Object.fromEntries(entries))
  sqlite.transaction(() => {
    const result = sqlite.prepare(`
      INSERT INTO fx_rates (spaceId, date, base, rates) VALUES (?, ?, ?, ?)
      ON CONFLICT(spaceId, date) DO UPDATE SET base = excluded.base, rates = excluded.rates
      WHERE base <> excluded.base OR rates <> excluded.rates
    `).run(spaceId, date, rates.base, payload)
    if (!result.changes) return
    for (const table of journals) {
      sqlite.prepare(`
        WITH missing AS MATERIALIZED (
          SELECT rowid AS id, cfdm_cross(currency, fxBase, ?, ?) AS rate FROM ${table}
          WHERE spaceId = ? AND fxDate = ? AND fxRate IS NULL AND trim(currency) <> ''
        )
        UPDATE ${table} SET fxRate = missing.rate, fxSource = 'global'
        FROM missing WHERE ${table}.rowid = missing.id AND missing.rate IS NOT NULL
      `).run(rates.base, payload, spaceId, date)
    }
  })()
}
