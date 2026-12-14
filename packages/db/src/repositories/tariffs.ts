import { parseMoneyCurrency, parseProviderNumber } from '@cfdm/shared/utils/currency'
import { roundMoney } from '@cfdm/shared/utils/billing'
import { asc, eq } from 'drizzle-orm'
import { getDb, schema } from '../index.js'
import { getCurrentSpaceId } from '../space-context.js'

type Row = typeof schema.activeTariffs.$inferSelect

export type ActiveTariffDto = Omit<Row, 'orderAvailable' | 'ramGb' | 'price'> & {
  orderAvailable: boolean
  ramGb: number
  monthlyRate: number | null
  currency: string | null
}

/** Результат парсинга строки цены тарифа. */
export interface ParsedTariffPrice {
  /** Сумма из строки (суточная для /day, месячная иначе). */
  amount: number | null
  monthlyRate: number | null
  currency: string | null
  period: 'day' | 'month' | null
}

/** BILLmanager «100.50 RUB», UserAPI «1.55 USD/day», «1.55 ₽/день». */
export function parseTariffPrice(price: string | null | undefined): ParsedTariffPrice {
  const raw = price?.trim() ?? ''
  const amount = parseProviderNumber(raw)
  if (amount == null) return { amount: null, monthlyRate: null, currency: null, period: null }
  const currency = parseMoneyCurrency(raw)
  const daily = /(?:^|[\s/])(?:day\b|день|сутки)/i.test(raw)
  return {
    amount,
    monthlyRate: roundMoney(daily ? amount * 30 : amount),
    currency,
    period: daily ? 'day' : 'month',
  }
}

function toDto(row: Row | undefined): ActiveTariffDto | undefined {
  if (!row) return undefined
  const { monthlyRate, currency } = parseTariffPrice(row.price)
  const { price: _price, ...rest } = row
  return {
    ...rest,
    orderAvailable: Boolean(row.orderAvailable),
    ramGb: row.ramGb != null ? Number(row.ramGb) : 0,
    monthlyRate,
    currency,
  }
}

export const activeTariffsRepository = {
  list(): ActiveTariffDto[] {
    const spaceId = getCurrentSpaceId()
    const rows = getDb()
      .select()
      .from(schema.activeTariffs)
      .where(eq(schema.activeTariffs.spaceId, spaceId))
      .orderBy(asc(schema.activeTariffs.name))
      .all()
    return rows.map((r) => toDto(r)!) as ActiveTariffDto[]
  },
  byAccount(accountId: string): ActiveTariffDto[] {
    const rows = getDb()
      .select()
      .from(schema.activeTariffs)
      .where(eq(schema.activeTariffs.providerAccountId, accountId))
      .all()
    return rows.map((r) => toDto(r)!) as ActiveTariffDto[]
  },
  upsertMany(rows: (typeof schema.activeTariffs.$inferInsert)[]): void {
    const db = getDb()
    const spaceId = getCurrentSpaceId()
    for (const r of rows) {
      const withSpace = { ...r, spaceId: r.spaceId ?? spaceId }
      const existing = db
        .select({ id: schema.activeTariffs.id })
        .from(schema.activeTariffs)
        .where(eq(schema.activeTariffs.id, r.id))
        .get()
      if (existing) {
        db.update(schema.activeTariffs).set(withSpace).where(eq(schema.activeTariffs.id, r.id)).run()
      } else {
        db.insert(schema.activeTariffs).values(withSpace).run()
      }
    }
  },
}

export type TariffSyncOptionsRow = typeof schema.tariffSyncOptions.$inferSelect
export interface TariffSyncOptionsDto {
  providerAccountId: string
  datacenters: unknown[]
  periods: unknown[]
  syncedAt: string
}

export function toTariffSyncOptionsDto(
  row: TariffSyncOptionsRow | undefined,
): TariffSyncOptionsDto | undefined {
  if (!row) return undefined
  let datacenters: unknown[] = []
  let periods: unknown[] = []
  try {
    datacenters = row.datacenters ? JSON.parse(row.datacenters) : []
  } catch {
    datacenters = []
  }
  try {
    periods = row.periods ? JSON.parse(row.periods) : []
  } catch {
    periods = []
  }
  return {
    providerAccountId: row.providerAccountId,
    datacenters: Array.isArray(datacenters) ? datacenters : [],
    periods: Array.isArray(periods) ? periods : [],
    syncedAt: row.syncedAt ?? '',
  }
}

export const tariffSyncOptionsRepository = {
  list(): TariffSyncOptionsDto[] {
    const spaceId = getCurrentSpaceId()
    const rows = getDb()
      .select()
      .from(schema.tariffSyncOptions)
      .where(eq(schema.tariffSyncOptions.spaceId, spaceId))
      .all()
    return rows.map((r) => toTariffSyncOptionsDto(r)!) as TariffSyncOptionsDto[]
  },
  byAccount(accountId: string): TariffSyncOptionsDto | undefined {
    return toTariffSyncOptionsDto(
      getDb()
        .select()
        .from(schema.tariffSyncOptions)
        .where(eq(schema.tariffSyncOptions.providerAccountId, accountId))
        .get(),
    )
  },
  upsert(input: typeof schema.tariffSyncOptions.$inferInsert): void {
    const db = getDb()
    const withSpace = { ...input, spaceId: input.spaceId ?? getCurrentSpaceId() }
    const existing = db
      .select({ providerAccountId: schema.tariffSyncOptions.providerAccountId })
      .from(schema.tariffSyncOptions)
      .where(eq(schema.tariffSyncOptions.providerAccountId, input.providerAccountId))
      .get()
    if (existing) {
      db.update(schema.tariffSyncOptions)
        .set(withSpace)
        .where(eq(schema.tariffSyncOptions.providerAccountId, input.providerAccountId))
        .run()
    } else {
      db.insert(schema.tariffSyncOptions).values(withSpace).run()
    }
  },
}
