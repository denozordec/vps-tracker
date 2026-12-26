type Decimal = { units: bigint; scale: number }

// Use the decimal representation sent in JSON and CSV, before any binary multiplication.
function decimal(value: number): Decimal {
  if (Number.isSafeInteger(value)) return { units: BigInt(value), scale: 0 }
  const [digits, exponent] = String(value).split('e')
  const point = digits.indexOf('.')
  const scale = (point < 0 ? 0 : digits.length - point - 1) - Number(exponent ?? 0)
  return { units: BigInt(digits.replace('.', '')), scale }
}

export function moneyProduct(amount: number, rate: number | null): number | Decimal | null {
  if (amount === 0) return 0
  if (rate == null || !Number.isFinite(rate) || !Number.isFinite(amount)) return null
  if (Number.isSafeInteger(amount) && Number.isSafeInteger(rate) && Number.isSafeInteger(amount * rate)) return amount * rate
  const a = decimal(amount)
  if (rate === 1) return a
  const b = decimal(rate)
  return { units: a.units * b.units, scale: a.scale + b.scale }
}

/** Sum exact decimal products. Round only the final amount to cents, ties away from zero. */
export class MoneySum {
  private whole = 0
  private units = 0n
  private scale = 2
  private missing = false

  add(amount: number | Decimal | null, rate: number | null = 1, count = 1) {
    let value = typeof amount === 'number' ? moneyProduct(amount, rate) : amount
    if (value === null) {
      this.missing = true
      return this
    }
    if (typeof value === 'number') {
      const increment = value * count
      if (Number.isSafeInteger(increment) && Number.isSafeInteger(this.whole + increment)) {
        this.whole += increment
        return this
      }
      value = decimal(value)
    }
    const units = count === 1 ? value.units : value.units * BigInt(count)
    if (value.scale === this.scale) this.units += units
    else if (value.scale < this.scale) this.units += units * 10n ** BigInt(this.scale - value.scale)
    else {
      this.units = this.units * 10n ** BigInt(value.scale - this.scale) + units
      this.scale = value.scale
    }
    return this
  }

  rounded(): number {
    if (this.missing) return NaN
    if (!this.units) return this.whole
    const total = this.units + BigInt(this.whole) * 10n ** BigInt(this.scale)
    const divisor = 10n ** BigInt(this.scale - 2)
    const offset = total < 0n ? -divisor / 2n : divisor / 2n
    const cents = (total + offset) / divisor
    return Number(cents + 'e-2')
  }
}
