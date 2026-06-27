import { formatUnits, type Address } from 'viem'

export function shortAddress(address: Address | string) {
  return `${address.slice(0, 6)}...${address.slice(-4)}`
}

export function formatTokenAmount(
  value: bigint,
  decimals: number,
  maxFractionDigits = 6
) {
  const formatted = formatUnits(value, decimals)
  const [whole, fraction = ''] = formatted.split('.')
  const trimmedFraction = fraction.slice(0, maxFractionDigits).replace(/0+$/, '')
  return trimmedFraction ? `${whole}.${trimmedFraction}` : whole
}

export function isSameAddress(a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase()
}
