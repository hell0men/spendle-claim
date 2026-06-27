import type { Address, Hex } from 'viem'

export type PendleRewardApiResponse = {
  multiTokenProof?: {
    total?: string
    results?: Array<{
      merkleRoot: Hex
      chainId: number
      proof: Array<{
        token: Address
        accruedAmount: string
        proof: Hex[]
      }>
    }>
  }
}

export type NormalizedReward = {
  token: Address
  accruedAmount: string
  proof: Hex[]
}

export type RewardsProxyResponse = {
  merkleRoot: Hex | null
  rewards: NormalizedReward[]
  raw: PendleRewardApiResponse
}

export type QuoteRequestReward = {
  token: Address
  amount: string
}

export type ZeroExQuote = {
  sellTokenAddress: Address
  buyTokenAddress: Address
  sellAmount: string
  buyAmount: string
  guaranteedPrice?: string
  price?: string
  allowanceTarget: Address
  to: Address
  data: Hex
  value?: string
}

export type QuotesProxyResponse = {
  quotes: ZeroExQuote[]
  skipped: Array<{
    token: Address
    reason: string
  }>
}
