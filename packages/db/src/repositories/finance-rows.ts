import { getSqlite } from '../index.js'
import { getCurrentSpaceId } from '../space-context.js'
import { extendedSnapshotRow } from '../snapshot-columns.js'
import type { schema } from '../index.js'

type Compact<T> = Omit<T, 'serviceFrom' | 'serviceUntil' | 'fxRate' | 'fxBase' | 'fxSource' | 'fxDate'> & Partial<T>
export type Payment = Compact<typeof schema.payments.$inferSelect>
export type Movement = Compact<typeof schema.balanceLedger.$inferSelect>

/** Same projection for legacy snapshots and report detail. Backups keep all columns. */
export function financeRows(table: 'payments', from?: string, until?: string): Payment[]
export function financeRows(table: 'balance_ledger', from?: string, until?: string): Movement[]
export function financeRows(table: 'payments' | 'balance_ledger', from?: string, until?: string) {
  const conditions = ['spaceId = ?']
  const params = [getCurrentSpaceId()]
  if (from) { conditions.push('date >= ?'); params.push(from) }
  if (until) { conditions.push('date < ?'); params.push(until) }
  const ledger = table === 'balance_ledger'
  const db = getSqlite()
  // The index probe and the actual read must see the same SQLite snapshot.
  const compact = db.inTransaction && !db.prepare(
    `SELECT 1 FROM ${table} WHERE spaceId = ? AND ${extendedSnapshotRow} LIMIT 1`,
  ).get(params[0])
  const fields = 'id,spaceId,type,date,amount,currency,providerAccountId,vpsId,note' +
    (ledger ? ',direction' : compact ? '' : ',NULL') +
    (compact ? '' : ',serviceFrom,serviceUntil,fxRate,fxBase,fxSource,fxDate')
  const where = conditions.join(' AND ')
  let sql = `SELECT ${fields} FROM ${table} WHERE ${where} ORDER BY date DESC`
  if (from && until) {
    // Probe only IDs in the other journal's indexed window. Outside rows supply mirror metadata.
    const other = ledger ? 'payments' : 'balance_ledger'
    sql = `SELECT * FROM (${sql}) UNION ALL SELECT ${fields}
      FROM (SELECT id AS candidateId,spaceId AS candidateSpace FROM ${other} WHERE ${where})
      CROSS JOIN ${table} ON id=candidateId AND spaceId=candidateSpace
      WHERE date < ? OR date >= ?`
    params.push(...params, from, until)
  }
  const stmt = db.prepare(sql).raw()
  const rows: (Payment | Movement)[] = []
  for (const raw of stmt.iterate(...params)) {
    const [id,spaceId,type,date,amount,currency,providerAccountId,vpsId,note,direction,
      serviceFrom,serviceUntil,fxRate,fxBase,fxSource,fxDate] = raw as
      [string,string,string,string,number,string|null,string|null,string|null,string|null,Movement['direction'],
        (string|null)?,(string|null)?,(number|null)?,(string|null)?,Payment['fxSource']?,(string|null)?]
    const row: Payment | Movement = ledger
      ? { id, spaceId, type, date, amount, currency, providerAccountId, vpsId, note, direction }
      : { id, spaceId, type, date, amount, currency, providerAccountId, vpsId, note }
    rows.push(row)
    if (compact) continue
    if (serviceFrom || serviceUntil) Object.assign(row, { serviceFrom, serviceUntil })
    if ((fxSource !== 'identity' || !currency?.trim()) && (fxBase || fxRate != null)) {
      Object.assign(row, { fxRate, fxBase, fxSource, fxDate })
    }
  }
  return rows
}
