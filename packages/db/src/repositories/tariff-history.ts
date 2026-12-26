import { and, desc, eq, gt, lte } from 'drizzle-orm'
import type { TariffChangeInput } from '@cfdm/shared/contracts/tariff-history'
import { getDb, schema } from '../index.js'
import { withFinanceSource } from '../finance-history.js'
import { getCurrentSpaceId } from '../space-context.js'
import { vpsRepository } from './vps.js'

export function listTariffHistory(spaceId: string, vpsId?: string) {
  const h = schema.vpsTariffHistory
  return getDb().select().from(h)
    .where(and(eq(h.spaceId, spaceId), vpsId === undefined ? undefined : eq(h.vpsId, vpsId)))
    .orderBy(h.vpsId, h.effectiveFrom).all()
}

/** Исправление действует до следующей границы. Только последний интервал меняет карточку VPS. */
export function correctTariff(vpsId: string, input: TariffChangeInput) {
  const spaceId = getCurrentSpaceId()
  const h = schema.vpsTariffHistory
  const { effectiveFrom, tariffType, currency } = input
  const tariff = { tariffType, currency, dailyRate: input.dailyRate ?? null, monthlyRate: input.monthlyRate ?? null }
  return getDb().transaction(tx => {
    if (!vpsRepository.get(vpsId)) return
    const later = tx.select({ date: h.effectiveFrom }).from(h)
      .where(and(eq(h.spaceId, spaceId), eq(h.vpsId, vpsId), gt(h.effectiveFrom, effectiveFrom))).get()
    if (!later) {
      withFinanceSource('correction', () => vpsRepository.update(vpsId, {
        ...tariff, dailyRate: tariff.dailyRate ?? '', monthlyRate: tariff.monthlyRate ?? '',
      }))
    }
    const billingState = input.billingState ?? tx.select({ state: h.billingState }).from(h)
      .where(and(eq(h.spaceId, spaceId), eq(h.vpsId, vpsId), lte(h.effectiveFrom, effectiveFrom)))
      .orderBy(desc(h.effectiveFrom)).get()?.state ?? 'unknown'
    return tx.insert(h).values({ spaceId, vpsId, effectiveFrom, ...tariff, billingState, source: 'manual' })
      .onConflictDoUpdate({ target: [h.spaceId, h.vpsId, h.effectiveFrom], set: { ...tariff, billingState, source: 'manual' } })
      .returning().get()
  }, { behavior: 'immediate' })
}
