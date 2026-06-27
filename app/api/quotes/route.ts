import { NextResponse, type NextRequest } from 'next/server'
import { getAddress, isAddress } from 'viem'

import type {
  QuoteRequestReward,
  QuotesProxyResponse,
  ZeroExQuote
} from '@/lib/types'

const ZEROX_QUOTE_URL = 'https://api.0x.org/swap/allowance-holder/quote'
const ETHEREUM_CHAIN_ID = '1'

export const dynamic = 'force-dynamic'

type QuoteRequestBody = {
  takerAddress: string
  targetToken: string
  slippagePercentage?: number
  rewards: QuoteRequestReward[]
}

type ZeroExV2Quote = {
  buyAmount?: string
  buyToken?: string
  sellAmount?: string
  sellToken?: string
  allowanceTarget?: string
  issues?: {
    allowance?: {
      spender?: string
      actual?: string
      expected?: string
    } | null
  }
  transaction?: {
    to?: string
    data?: string
    value?: string
  }
}

export async function POST(request: NextRequest) {
  const body = (await request.json()) as Partial<QuoteRequestBody>

  if (!body.takerAddress || !isAddress(body.takerAddress)) {
    return NextResponse.json({ error: 'Invalid takerAddress' }, { status: 400 })
  }

  if (!body.targetToken || !isAddress(body.targetToken)) {
    return NextResponse.json({ error: 'Invalid targetToken' }, { status: 400 })
  }

  const rewards = Array.isArray(body.rewards) ? body.rewards : []
  const slippagePercentage =
    typeof body.slippagePercentage === 'number'
      ? Math.min(Math.max(body.slippagePercentage, 0.001), 0.5)
      : 0.01

  const quotes: ZeroExQuote[] = []
  const skipped: QuotesProxyResponse['skipped'] = []

  for (const reward of rewards) {
    if (!isAddress(reward.token)) {
      skipped.push({ token: reward.token, reason: 'Invalid token address' })
      continue
    }

    if (!reward.amount || BigInt(reward.amount) === BigInt(0)) {
      skipped.push({ token: getAddress(reward.token), reason: 'Zero amount' })
      continue
    }

    const searchParams = new URLSearchParams({
      chainId: ETHEREUM_CHAIN_ID,
      sellToken: getAddress(reward.token),
      buyToken: getAddress(body.targetToken),
      sellAmount: reward.amount,
      taker: getAddress(body.takerAddress),
      slippageBps: String(Math.round(slippagePercentage * 10_000))
    })

    const headers: HeadersInit = {
      accept: 'application/json',
      '0x-version': 'v2'
    }

    if (process.env.ZEROX_API_KEY) {
      headers['0x-api-key'] = process.env.ZEROX_API_KEY
    }

    const quoteResponse = await fetch(`${ZEROX_QUOTE_URL}?${searchParams}`, {
      cache: 'no-store',
      headers
    })

    if (!quoteResponse.ok) {
      const errorBody = await quoteResponse.text()
      skipped.push({
        token: getAddress(reward.token),
        reason: `0x quote failed: ${quoteResponse.status} ${errorBody.slice(0, 220)}`
      })
      continue
    }

    const quote = (await quoteResponse.json()) as ZeroExV2Quote
    const allowanceTarget =
      quote.issues?.allowance?.spender ?? quote.allowanceTarget

    if (!quote.transaction?.to || !quote.transaction.data || !allowanceTarget) {
      skipped.push({
        token: getAddress(reward.token),
        reason: '0x quote response missed transaction or allowance target'
      })
      continue
    }

    quotes.push({
      sellTokenAddress: getAddress(reward.token),
      buyTokenAddress: getAddress(body.targetToken),
      sellAmount: quote.sellAmount ?? reward.amount,
      buyAmount: quote.buyAmount ?? '0',
      allowanceTarget: getAddress(allowanceTarget),
      to: getAddress(quote.transaction.to),
      data: quote.transaction.data as ZeroExQuote['data'],
      value: quote.transaction.value ?? '0'
    })
  }

  return NextResponse.json(
    {
      quotes,
      skipped
    } satisfies QuotesProxyResponse,
    {
      headers: {
        'Cache-Control': 'no-store'
      }
    }
  )
}
