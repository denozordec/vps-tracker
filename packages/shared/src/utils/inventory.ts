type Inventory = { revision: string; vps: { id: string; lastHealthStatus?: string | null }[] }

export type InventoryDelta<T extends Inventory> = Pick<T, 'revision' | 'vps'> & {
  base: string
  order?: string[]
  health?: [id: string, status: string | null][]
  metadata?: Omit<T, 'revision' | 'vps'>
}

/** Удаления, добавления и перестановки приходят с новым порядком ID. */
export function applyInventoryDelta<T extends Inventory>(current: T, delta: InventoryDelta<T>): T | undefined {
  if (current.revision !== delta.base) return undefined
  const rows = new Map(current.vps.map(row => [row.id, row]))
  for (const row of delta.vps) rows.set(row.id, row)
  for (const [id, lastHealthStatus] of delta.health ?? []) {
    const row = rows.get(id)
    if (!row) return undefined
    rows.set(id, { ...row, lastHealthStatus })
  }
  const order = delta.order ?? current.vps.map(row => row.id)
  if (new Set(order).size !== order.length || order.some(id => !rows.has(id))) return undefined
  return { ...current, ...delta.metadata, revision: delta.revision, vps: order.map(id => rows.get(id)!) }
}
