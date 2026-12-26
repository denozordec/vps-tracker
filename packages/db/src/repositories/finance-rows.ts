import { getSqlite } from '../index.js'
import { getCurrentSpaceId } from '../space-context.js'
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
  const stmt = getSqlite().prepare(`SELECT id,spaceId,type,date,amount,currency,providerAccountId,vpsId,note,
    serviceFrom,serviceUntil,fxRate,fxBase,fxSource,fxDate${ledger ? ',direction' : ''}
    FROM ${table} WHERE ${conditions.join(' AND ')} ORDER BY date DESC`).raw()
  const rows: (Payment | Movement)[] = []
  for (const raw of stmt.iterate(...params)) {
    const [id,spaceId,type,date,amount,currency,providerAccountId,vpsId,note,serviceFrom,serviceUntil,
      fxRate,fxBase,fxSource,fxDate,direction] = raw as [string,string,string,string,number,string|null,string|null,
        string|null,string|null,string|null,string|null,number|null,string|null,Payment['fxSource'],string|null,string|null]
    const row: Payment | Movement = { id, spaceId, type, date, amount, currency, providerAccountId, vpsId, note }
    if (ledger) (row as Movement).direction = direction
    if (serviceFrom || serviceUntil) Object.assign(row, { serviceFrom, serviceUntil })
    if ((fxSource !== 'identity' || !currency?.trim()) && (fxBase || fxRate != null)) {
      Object.assign(row, { fxRate, fxBase, fxSource, fxDate })
    }
    rows.push(row)
  }
  return rows
}
