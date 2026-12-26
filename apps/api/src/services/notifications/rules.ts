import { and, desc, eq } from 'drizzle-orm'
import { getCurrentSpaceId, getDb, schema } from '@cfdm/db'
import { balanceLedgerRepository } from '@cfdm/db/repositories/balance-ledger'
import { calendarDaysBetween, localDateKey, paidUntilDates, paidUntilForecast } from '@cfdm/shared/utils/paid-until'
import type { RatesData } from '@cfdm/shared/utils/billing'
import type { NotificationPayload } from './types.js'

const UPCOMING_DAYS = 7

/** Names/errors come from hosters and users; Telegram parse_mode=HTML rejects the whole message on a stray < or &. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const htmlLines = (lines: string[]) => lines.map(escapeHtml).join('\n')

type VpsRow = typeof schema.vps.$inferSelect

export function paymentExpirySnapshot(now: Date) {
  const db = getDb()
  const spaceId = getCurrentSpaceId()
  const vpsList = db
    .select()
    .from(schema.vps)
    .where(and(eq(schema.vps.spaceId, spaceId), eq(schema.vps.status, 'active')))
    .orderBy(desc(schema.vps.createdAt))
    .all()
  const providerAccounts = db
    .select()
    .from(schema.providerAccounts)
    .where(eq(schema.providerAccounts.spaceId, spaceId))
    .all()
  const balanceLedger = providerAccounts.some((a) => a.balanceApi == null)
    ? balanceLedgerRepository.totalsByAccount(now) : []
  const providers = db.select().from(schema.providers).where(eq(schema.providers.spaceId, spaceId)).all()
  const settings = db.select({ baseCurrency: schema.settings.baseCurrency })
    .from(schema.settings).where(eq(schema.settings.spaceId, spaceId)).all()
  const context = { vps: vpsList, providers, providerAccounts, balanceLedger, settings, now }
  return { ...context, ...paidUntilForecast(context) }
}

export function buildPaymentExpiryNotification(
  now = new Date(), rates: RatesData | null = null, snapshot = paymentExpirySnapshot(now),
): NotificationPayload | null {
  const providerNames = new Map(snapshot.providers.map((p) => [p.id, p.name]))
  const dates = rates ? paidUntilDates({ ...snapshot, rates }) : snapshot.dates

  const upcoming: { vps: VpsRow; paidUntil: Date; provider: string }[] = []
  for (const vps of snapshot.vps) {
    const paidUntil = dates.get(vps.id)
    if (!paidUntil) continue
    const days = calendarDaysBetween(paidUntil, now)
    if (days < 0 || days > UPCOMING_DAYS) continue
    upcoming.push({ vps, paidUntil, provider: providerNames.get(vps.providerId ?? '') || '-' })
  }
  upcoming.sort((a, b) => a.paidUntil.getTime() - b.paidUntil.getTime())
  if (upcoming.length === 0) return null

  const lines = upcoming.map(({ vps, paidUntil, provider }) => {
    const dateStr = paidUntil.toLocaleDateString('ru-RU')
    return `• ${vps.dns || vps.ip} (${provider}) — до ${dateStr}`.replace(/[\r\n]+/g, ' ')
  })
  const summary = `(ближайшие ${UPCOMING_DAYS} дней)\nВсего VPS — ${upcoming.length}\n\n`
  const plain = `Истекает оплата ${summary}${lines.join('\n')}`
  const html = `⚠️ <b>Истекает оплата</b> ${summary}${htmlLines(lines)}`
  const fingerprint = upcoming
    .map(({ vps, paidUntil }) => `${vps.id}:${localDateKey(paidUntil)}`)
    .sort()
    .join('|')

  return {
    event: 'payment_expiry',
    fingerprint,
    messagePlain: plain,
    messageHtml: html,
    data: { count: upcoming.length, vpsIds: upcoming.map((u) => u.vps.id) },
    dedup: 'daily',
  }
}

export function buildSyncDigestNotification(digestLines: string[]): NotificationPayload | null {
  const changed = digestLines.filter((line) => !line.includes('без изменений'))
  if (changed.length === 0) return null
  const plain = `Синхронизация VPS:\n\n${changed.join('\n')}`
  const html = `📋 <b>Синхронизация VPS</b>\n\n${htmlLines(changed)}`
  return {
    event: 'sync_digest',
    fingerprint: changed.sort().join('|'),
    messagePlain: plain,
    messageHtml: html,
    data: { lines: changed },
    dedup: 'fingerprint',
  }
}

export function buildLowBalanceNotification(lines: string[]): NotificationPayload | null {
  if (lines.length === 0) return null
  const plain = `Низкий баланс:\n\n${lines.join('\n')}`
  const html = `💰 <b>Низкий баланс</b>\n\n${htmlLines(lines)}`
  return {
    event: 'low_balance',
    fingerprint: lines.sort().join('|'),
    messagePlain: plain,
    messageHtml: html,
    data: { lines },
    dedup: 'daily',
  }
}

export function buildNewTariffsNotification(
  providerName: string,
  tariffs: { name?: string | null; price?: string | null }[],
): NotificationPayload | null {
  if (tariffs.length === 0) return null
  const lines = tariffs.slice(0, 15).map((t) => `• ${t.name || '—'} — ${t.price || '—'}`)
  const plain = `Новые тарифы (${providerName}):\n\n${lines.join('\n')}`
  const html = `🆕 <b>Новые тарифы</b> (${escapeHtml(providerName)}):\n\n${htmlLines(lines)}`
  const fingerprint = tariffs
    .map((t) => `${t.name}:${t.price}`)
    .sort()
    .join('|')
  return {
    event: 'new_tariffs',
    fingerprint: `${providerName}:${fingerprint}`,
    messagePlain: plain,
    messageHtml: html,
    data: { providerName, count: tariffs.length },
    dedup: 'fingerprint',
  }
}

export function buildVpsHealthNotification(
  event: 'vps_down' | 'vps_up',
  hosts: { id: string; label: string }[],
): NotificationPayload | null {
  if (hosts.length === 0) return null
  const lines = hosts.map((h) => `• ${h.label}`)
  const title = event === 'vps_down' ? 'VPS недоступны' : 'VPS восстановлены'
  const icon = event === 'vps_down' ? '🔴' : '🟢'
  const plain = `${title}:\n\n${lines.join('\n')}`
  const html = `${icon} <b>${title}</b>\n\n${htmlLines(lines)}`
  const fingerprint = hosts
    .map((h) => h.id)
    .sort()
    .join('|')
  return {
    event,
    fingerprint,
    messagePlain: plain,
    messageHtml: html,
    data: { hosts: hosts.map((h) => h.id) },
    // newlyDown/newlyUp are already transitions (last_health_status); deduping again hid a repeat outage.
    dedup: 'none',
  }
}
