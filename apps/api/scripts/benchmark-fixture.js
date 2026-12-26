export const today = '2026-12-26'
export const now = today + 'T12:00:00.000Z'
export const fixture = { now, timezone: 'UTC', accounts: 25, vps: 500, days: 730, operations: [5000, 50000] }

export function seed(db, operations) {
  db.exec("UPDATE settings SET baseCurrency='RUB', ratesUrl=''; INSERT INTO providers(id,name,baseCurrency) VALUES('p','Hoster','RUB')")
  const account = db.prepare(`INSERT INTO provider_accounts
    (id,name,providerId,currency,balance_api,balance_currency,balance_updated_at) VALUES(?,?,'p','RUB',20000,'RUB',?)`)
  const vps = db.prepare(`INSERT INTO vps (id,providerId,providerAccountId,ip,status,tariffType,currency,dailyRate,createdAt)
    VALUES(?,'p',?,?,'active','daily','RUB',10,?)`)
  const payment = db.prepare(`INSERT INTO payments (id,type,date,providerAccountId,vpsId,currency,amount,note)
    VALUES(?,'direct',?,?,?,'RUB',170,?)`)
  const debit = db.prepare(`INSERT INTO balance_ledger (id,type,date,providerAccountId,vpsId,currency,amount,direction,note)
    VALUES(?,'manual',?,?,?,'RUB',10,'debit',?)`)
  db.transaction(() => {
    for (let i = 0; i < fixture.accounts; i++) account.run('a' + i, 'account ' + i, now)
    for (let i = 0; i < fixture.vps; i++) {
      vps.run('v' + i, 'a' + i % fixture.accounts, `192.0.${Math.floor(i / 250)}.${i % 250 + 1}`, now)
    }
    for (let i = 0; i < operations / 2; i++) {
      const day = new Date(Date.parse(now) - (i % fixture.days) * 86400000).toISOString().slice(0, 10)
      const row = [day, 'a' + i % fixture.accounts, 'v' + i % fixture.vps]
      payment.run('pay' + i, ...row, i % 100 ? 'Monthly payment' : 'Monthly checked')
      debit.run('mov' + i, ...row, i % 100 ? 'Daily charges' : 'Daily checked')
    }
  })()
}
