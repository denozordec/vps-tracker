import { and, desc, eq, isNotNull, max } from 'drizzle-orm'
import { getDb, getSqlite, schema } from '../index.js'
import { getCurrentSpaceId } from '../space-context.js'
import { generateId } from './utils.js'

type Row = typeof schema.payments.$inferSelect
type Insert = Partial<typeof schema.payments.$inferInsert> & { type: string; date: string; amount: number }

function normalize(input: Partial<Row>) {
  return {
    type: input.type ?? '',
    date: input.date ?? '',
    amount: Number(input.amount) || 0,
    currency: input.currency ?? '',
    providerAccountId: input.providerAccountId || null,
    vpsId: input.vpsId || null,
    note: input.note ?? '',
    serviceFrom: input.serviceFrom || null,
    serviceUntil: input.serviceUntil || null,
  }
}

export const paymentsRepository = {
  addSynced(source: string, payments: (Pick<Row, 'type' | 'date' | 'amount' | 'currency' | 'providerAccountId' | 'vpsId' | 'note'> & { externalId: string } | null)[]): number {
    if (!payments.length) return 0
    const sqlite = getSqlite()
    const spaceId = getCurrentSpaceId()
    const insert = sqlite.prepare(`
      INSERT INTO payments (id, spaceId, type, date, amount, currency, providerAccountId, vpsId, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING
    `)
    return sqlite.transaction(() => {
      let count = 0
      for (const p of payments) {
        if (!p?.externalId || !p.providerAccountId || !Number.isFinite(p.amount) || p.amount <= 0) continue
        // Один и тот же комментарий может встречаться у разных транзакций.
        const id = `pay-${source}-${p.providerAccountId}-${p.externalId}`
        count += insert.run(id, spaceId, p.type, p.date, p.amount, p.currency, p.providerAccountId, p.vpsId, p.note).changes
      }
      return count
    })()
  },
  latestDatesByVps() {
    const { payments } = schema
    return getDb().select({ vpsId: payments.vpsId, date: max(payments.date) })
      .from(payments)
      .where(and(eq(payments.spaceId, getCurrentSpaceId()), isNotNull(payments.vpsId)))
      .groupBy(payments.vpsId).all()
  },
  list(): Row[] {
    const spaceId = getCurrentSpaceId()
    return getDb()
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.spaceId, spaceId))
      .orderBy(desc(schema.payments.date))
      .all()
  },
  get(id: string): Row | undefined {
    const spaceId = getCurrentSpaceId()
    return getDb()
      .select()
      .from(schema.payments)
      .where(and(eq(schema.payments.id, id), eq(schema.payments.spaceId, spaceId)))
      .get()
  },
  create(input: Insert, id?: string): Row {
    const finalId = id ?? input.id ?? generateId('pay')
    getDb()
      .insert(schema.payments)
      .values({ id: finalId, spaceId: getCurrentSpaceId(), ...normalize(input) })
      .run()
    return this.get(finalId)!
  },
  update(id: string, input: Partial<Row>): Row | undefined {
    const existing = this.get(id)
    if (!existing) return undefined
    getDb()
      .update(schema.payments)
      .set({ ...normalize({ ...existing, ...input }), spaceId: existing.spaceId })
      .where(and(eq(schema.payments.id, id), eq(schema.payments.spaceId, existing.spaceId)))
      .run()
    return this.get(id)
  },
  delete(id: string): boolean {
    const existing = this.get(id)
    if (!existing) return false
    const r = getDb()
      .delete(schema.payments)
      .where(and(eq(schema.payments.id, id), eq(schema.payments.spaceId, existing.spaceId)))
      .run()
    return r.changes > 0
  },
}
