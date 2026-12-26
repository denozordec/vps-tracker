import { describe, expect, it } from 'vitest'
import { resolveProviderCurrency } from '@cfdm/shared/utils/currency'
import { accountBalanceCurrency, effectiveAccountBalanceCurrency, syncFallbackCurrency } from '@cfdm/shared/utils/account-balance'

describe('resolveProviderCurrency', () => {
  it('prefers account currency over provider baseCurrency', () => {
    expect(resolveProviderCurrency({ baseCurrency: 'EUR' }, 'USD')).toBe('USD')
  })

  it('falls back to provider when account currency is empty', () => {
    expect(resolveProviderCurrency({ baseCurrency: 'EUR' }, '')).toBe('EUR')
  })
})

describe('syncFallbackCurrency', () => {
  it('uses fresh balance currency when account currency is empty', () => {
    expect(
      syncFallbackCurrency(
        { currency: '', providerBaseCurrency: 'EUR', balanceCurrency: 'EUR' },
        { balanceCurrency: 'RUB' },
      ),
    ).toBe('RUB')
  })

  it('prefers explicit account currency over balance', () => {
    expect(
      syncFallbackCurrency(
        { currency: 'RUB', providerBaseCurrency: 'EUR', balanceCurrency: 'EUR' },
        { balanceCurrency: 'EUR' },
      ),
    ).toBe('RUB')
  })
})

describe('accountBalanceCurrency', () => {
  it('prefers the API currency and falls back to the account, provider and app in order', () => {
    const provider = { baseCurrency: 'USD' }
    expect(accountBalanceCurrency({ currency: 'RUB', balanceCurrency: 'EUR' }, provider)).toBe('EUR')
    expect(accountBalanceCurrency({ currency: 'RUB', balance_currency: ' EUR ' }, provider)).toBe('EUR')
    expect(accountBalanceCurrency({ currency: 'RUB', balanceCurrency: ' ' }, provider)).toBe('RUB')
    expect(accountBalanceCurrency({ currency: ' ' }, provider)).toBe('USD')
    expect(accountBalanceCurrency({}, null, 'EUR')).toBe('EUR')
  })
})

describe('effectiveAccountBalanceCurrency', () => {
  it('uses the reported balance currency before the provider default', () => {
    expect(effectiveAccountBalanceCurrency({ currency: '', balanceCurrency: 'EUR' }, { baseCurrency: 'USD' })).toBe('EUR')
  })

  it('keeps the account currency for ledger entries without their own currency', () => {
    expect(
      effectiveAccountBalanceCurrency({ currency: 'USD', balance_currency: 'EUR' }, { baseCurrency: 'EUR' }),
    ).toBe('USD')
  })
})
