// Bound both tiny spaces and large inventories. Reading does not extend the five-minute lifetime.
export function snapshotCache<T>(maxEntries: number, maxWeight: number) {
  const entries = new Map<string, { value: T; weight: number; until: number }>()
  let retained = 0
  function remove(key: string) {
    retained -= entries.get(key)?.weight ?? 0
    entries.delete(key)
  }
  return {
    get(key: string) {
      const item = entries.get(key)
      if (!item) return
      if (item.until <= Date.now()) {
        remove(key)
        return
      }
      entries.delete(key)
      entries.set(key, item)
      return item.value
    },
    set(key: string, value: T, weight: number) {
      if (weight > maxWeight) return
      const now = Date.now()
      for (const [id, entry] of entries) if (entry.until <= now) remove(id)
      remove(key)
      entries.set(key, { value, weight, until: now + 300_000 })
      retained += weight
      while (entries.size > maxEntries || retained > maxWeight) remove(entries.keys().next().value!)
    },
  }
}
