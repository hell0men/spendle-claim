import { NextResponse, type NextRequest } from 'next/server'
import { getAddress, isAddress } from 'viem'

import type { PendleRewardApiResponse, RewardsProxyResponse } from '@/lib/types'

const PENDLE_REWARD_BASE =
  'https://api-v2.pendle.finance/bff/v1/spendle'

export const dynamic = 'force-dynamic'

export async function GET(
  _request: NextRequest,
  { params }: { params: { address: string } }
) {
  if (!isAddress(params.address)) {
    return NextResponse.json({ error: 'Invalid address' }, { status: 400 })
  }

  const account = getAddress(params.address)
  const response = await fetch(`${PENDLE_REWARD_BASE}/${account}/reward`, {
    cache: 'no-store',
    headers: {
      accept: 'application/json',
      origin: 'https://app.pendle.finance',
      referer: 'https://app.pendle.finance/'
    }
  })

  if (!response.ok) {
    const body = await response.text()
    return NextResponse.json(
      {
        error: 'Pendle reward API request failed',
        status: response.status,
        body
      },
      { status: response.status }
    )
  }

  const raw = (await response.json()) as PendleRewardApiResponse
  const mainnetResult =
    raw.multiTokenProof?.results?.find((result) => result.chainId === 1) ?? null

  const payload: RewardsProxyResponse = {
    merkleRoot: mainnetResult?.merkleRoot ?? null,
    rewards:
      mainnetResult?.proof?.map((reward) => ({
        token: getAddress(reward.token),
        accruedAmount: reward.accruedAmount,
        proof: reward.proof
      })) ?? [],
    raw
  }

  return NextResponse.json(payload, {
    headers: {
      'Cache-Control': 'no-store'
    }
  })
}
