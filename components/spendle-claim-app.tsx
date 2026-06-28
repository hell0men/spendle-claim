'use client'

import { ConnectKitButton } from 'connectkit'
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Github,
  Loader2,
  RefreshCcw,
  Send,
  ShieldCheck,
  Wallet
} from 'lucide-react'
import {
  useCallback,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction
} from 'react'
import {
  encodeFunctionData,
  getAddress,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient
} from 'viem'
import { mainnet } from 'wagmi/chains'
import {
  useAccount,
  useChainId,
  usePublicClient,
  useSwitchChain,
  useWalletClient,
  useCapabilities,
  useSendCalls
} from 'wagmi'

import {
  DISTRIBUTOR_ABI,
  DISTRIBUTOR_ADDRESS,
  ERC20_ABI,
  PENDLE_ADDRESS,
  SPENDLE_ADDRESS
} from '@/lib/contracts'
import { formatTokenAmount, isSameAddress, shortAddress } from '@/lib/format'
import { TARGET_TOKENS } from '@/lib/tokens'
import type {
  NormalizedReward,
  QuotesProxyResponse,
  RewardsProxyResponse,
  ZeroExQuote
} from '@/lib/types'

type RewardRow = {
  token: Address
  accruedAmount: bigint
  claimedAmount: bigint
  claimableAmount: bigint
  proof: Hex[]
  symbol: string
  decimals: number
  claimedKnown: boolean
}

type RewardSelection = {
  claim: boolean
  swap: boolean
}

type RewardSelectionMap = Record<string, RewardSelection>

type TransactionCall = {
  to: Address
  data: Hex
  value?: bigint
}

type ApprovalAction = {
  token: Address
  spender: Address
  amount: bigint
}

type QuotePlan = {
  quotes: ZeroExQuote[]
  skipped: QuotesProxyResponse['skipped']
}

type SwapFailure = {
  token: Address
  stage: string
  reason: string
}

type StepStatus = 'idle' | 'loading' | 'success' | 'error'

const DEFAULT_TARGET = PENDLE_ADDRESS
const SPENDLE_SYMBOL = 'spendle'
const APPROVAL_BUFFER_MULTIPLIER = 4n
const GITHUB_URL = 'https://github.com/hell0men/spendle-claim'

function atomicBatchSupported(capabilities: unknown) {
  const byChain = capabilities as
    | Record<
        string | number,
        {
          atomic?: { status?: string }
          atomicBatch?: { supported?: boolean | string; status?: string }
        }
      >
    | undefined

  const chainCapabilities =
    byChain?.[mainnet.id] ?? byChain?.[String(mainnet.id)] ?? byChain?.['0x1']
  const atomicStatus =
    chainCapabilities?.atomic?.status ?? chainCapabilities?.atomicBatch?.status
  const atomicBatchSupported = chainCapabilities?.atomicBatch?.supported

  return (
    atomicStatus === 'supported' ||
    atomicStatus === 'ready' ||
    atomicBatchSupported === true ||
    atomicBatchSupported === 'supported' ||
    atomicBatchSupported === 'ready'
  )
}

function safeBigInt(value: string | undefined) {
  try {
    return BigInt(value ?? '0')
  } catch {
    return 0n
  }
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message
  }

  return String(error)
}

export function SpendleClaimApp() {
  const { address, isConnected } = useAccount()
  const chainId = useChainId()
  const publicClient = usePublicClient({ chainId: mainnet.id })
  const { data: walletClient } = useWalletClient()
  const { switchChainAsync } = useSwitchChain()
  const { sendCallsAsync } = useSendCalls()
  const { data: capabilities } = useCapabilities({
    account: address,
    query: { enabled: Boolean(address) }
  })

  const [rewards, setRewards] = useState<RewardRow[]>([])
  const [apiMerkleRoot, setApiMerkleRoot] = useState<Hex | null>(null)
  const [contractMerkleRoot, setContractMerkleRoot] = useState<Hex | null>(null)
  const [rewardSelections, setRewardSelections] = useState<RewardSelectionMap>({})
  const [targetToken, setTargetToken] = useState<Address>(DEFAULT_TARGET)
  const [slippage, setSlippage] = useState('1')
  const [useAtomicBatch, setUseAtomicBatch] = useState(false)
  const [useApprovalBuffer, setUseApprovalBuffer] = useState(false)
  const [loadStatus, setLoadStatus] = useState<StepStatus>('idle')
  const [sendStatus, setSendStatus] = useState<StepStatus>('idle')
  const [message, setMessage] = useState('Connect an EOA wallet on Ethereum mainnet.')

  const canBatch = atomicBatchSupported(capabilities)
  const canUseAtomicBatch = useAtomicBatch && canBatch
  const rootMatches =
    Boolean(apiMerkleRoot && contractMerkleRoot) &&
    apiMerkleRoot?.toLowerCase() === contractMerkleRoot?.toLowerCase()

  const claimableRewards = useMemo(
    () => rewards.filter((reward) => reward.claimableAmount > 0n),
    [rewards]
  )

  const selectedClaimRewards = useMemo(
    () =>
      claimableRewards.filter(
        (reward) => getSelection(rewardSelections, reward).claim
      ),
    [claimableRewards, rewardSelections]
  )

  const selectedSwapRewards = useMemo(
    () =>
      selectedClaimRewards.filter((reward) => {
        const selection = getSelection(rewardSelections, reward)
        return selection.swap && isSwapEligibleReward(reward, targetToken)
      }),
    [rewardSelections, selectedClaimRewards, targetToken]
  )

  const targetSymbol =
    TARGET_TOKENS.find((token) => isSameAddress(token.address, targetToken))
      ?.symbol ?? shortAddress(targetToken)
  const deploymentUrl =
    typeof window === 'undefined' ? 'https://spendle-claim.vercel.app' : window.location.origin

  const loadRewards = useCallback(async () => {
    if (!address || !publicClient) {
      return
    }

    setLoadStatus('loading')
    setSendStatus('idle')
    setMessage('Loading Pendle reward proof and on-chain distributor state.')

    try {
      const rewardsResponse = await fetch(`/api/rewards/${address}`, {
        cache: 'no-store'
      })

      if (!rewardsResponse.ok) {
        const error = await rewardsResponse.json().catch(() => null)
        throw new Error(error?.error ?? 'Reward API request failed')
      }

      const rewardPayload = (await rewardsResponse.json()) as RewardsProxyResponse
      setApiMerkleRoot(rewardPayload.merkleRoot)

      const chainMerkleRoot = await publicClient.readContract({
        address: DISTRIBUTOR_ADDRESS,
        abi: DISTRIBUTOR_ABI,
        functionName: 'merkleRoot'
      })
      setContractMerkleRoot(chainMerkleRoot)

      const normalized = rewardPayload.rewards.map((reward) => ({
        token: getAddress(reward.token),
        accruedAmount: safeBigInt(reward.accruedAmount),
        proof: reward.proof
      }))

      const enriched = await enrichRewards(address, normalized, publicClient)
      setRewards(enriched)
      setRewardSelections(createDefaultSelections(enriched, targetToken))
      setLoadStatus('success')

      if (!rewardPayload.merkleRoot) {
        setMessage('Pendle returned no mainnet reward group for this wallet.')
        return
      }

      if (rewardPayload.merkleRoot.toLowerCase() !== chainMerkleRoot.toLowerCase()) {
        setMessage('Merkle root mismatch. Refresh later before claiming.')
        return
      }

      const totalClaimable = enriched.filter(
        (reward) => reward.claimableAmount > 0n
      ).length

      setMessage(
        totalClaimable > 0
          ? `Ready: ${totalClaimable} reward token(s) can be claimed.`
          : 'No claimable rewards for this wallet right now.'
      )
    } catch (error) {
      setLoadStatus('error')
      setRewards([])
      setRewardSelections({})
      setMessage(error instanceof Error ? error.message : 'Failed to load rewards.')
    }
  }, [address, publicClient, targetToken])

  const ensureMainnet = useCallback(async () => {
    if (chainId === mainnet.id) {
      return
    }

    await switchChainAsync({ chainId: mainnet.id })
  }, [chainId, switchChainAsync])

  const fetchQuotePlan = useCallback(async (): Promise<QuotePlan> => {
    if (!address) {
      throw new Error('Connect wallet first.')
    }

    const response = await fetch('/api/quotes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        takerAddress: address,
        targetToken,
        slippagePercentage: Number(slippage) / 100,
        rewards: selectedSwapRewards.map((reward) => ({
          token: reward.token,
          amount: reward.claimableAmount.toString()
        }))
      })
    })

    if (!response.ok) {
      const error = await response.json().catch(() => null)
      throw new Error(error?.error ?? '0x quote proxy failed')
    }

    const quotePayload = (await response.json()) as QuotesProxyResponse

    return quotePayload
  }, [address, selectedSwapRewards, slippage, targetToken])

  const buildClaimCall = useCallback(() => {
    if (!address) {
      throw new Error('Connect wallet first.')
    }

    const tokens = selectedClaimRewards.map((reward) => reward.token)
    const amounts = selectedClaimRewards.map((reward) => reward.accruedAmount)
    const proofs = selectedClaimRewards.map((reward) => reward.proof)

    return {
      to: DISTRIBUTOR_ADDRESS,
      data: encodeFunctionData({
        abi: DISTRIBUTOR_ABI,
        functionName: 'claim',
        args: [address, tokens, amounts, proofs]
      })
    }
  }, [address, selectedClaimRewards])

  const updateRewardSelection = useCallback(
    (reward: RewardRow, nextSelection: RewardSelection) => {
      const normalizedSelection = {
        claim: nextSelection.claim,
        swap:
          nextSelection.claim &&
          nextSelection.swap &&
          isSwapEligibleReward(reward, targetToken)
      }

      setRewardSelections((current) => ({
        ...current,
        [selectionKey(reward.token)]: normalizedSelection
      }))
    },
    [targetToken]
  )

  const submit = useCallback(async () => {
    if (!address || !publicClient || !walletClient) {
      setMessage('Connect wallet first.')
      return
    }

    if (!rootMatches) {
      setMessage('Merkle root check has to pass before submitting.')
      return
    }

    if (selectedClaimRewards.length === 0) {
      setMessage('Select at least one reward token to claim.')
      return
    }

    setSendStatus('loading')
    setMessage(
      canUseAtomicBatch
        ? 'Preparing atomic batch quotes and transaction calls.'
        : 'Preparing classic EOA claim transaction.'
    )

    try {
      await ensureMainnet()
      const claimCall = buildClaimCall()

      if (canUseAtomicBatch) {
        const quotePlan = await fetchQuotePlan()
        const swapCalls = await buildSwapCalls({
          owner: address,
          publicClient,
          quotes: quotePlan.quotes,
          useApprovalBuffer
        })
        const calls = [claimCall, ...swapCalls]
        const result = await sendCallsAsync({
          account: address,
          chainId: mainnet.id,
          calls
        } as Parameters<typeof sendCallsAsync>[0])

        setSendStatus('success')
        setMessage(`Batch submitted through wallet_sendCalls: ${result.id}`)
        return
      }

      setMessage(
        `Classic EOA mode: claim first, then fresh quotes and swap confirmations.`
      )
      const failures = await runSequentialFallback({
        address,
        walletClient,
        publicClient,
        claimCall,
        claimedRewards: selectedClaimRewards,
        getQuotePlan: fetchQuotePlan,
        onClaimConfirmed: (claimedRewards) =>
          markRewardsClaimed(claimedRewards, setRewards, setRewardSelections),
        useApprovalBuffer,
        onStatus: setMessage
      })

      setSendStatus('success')
      setMessage(
        failures.length > 0
          ? `Sequential flow completed with ${failures.length} skipped/failed token(s).`
          : 'Sequential claim and swap flow completed.'
      )
    } catch (error) {
      setSendStatus('error')
      setMessage(error instanceof Error ? error.message : 'Transaction failed.')
    }
  }, [
    address,
    buildClaimCall,
    canUseAtomicBatch,
    ensureMainnet,
    fetchQuotePlan,
    publicClient,
    rootMatches,
    sendCallsAsync,
    selectedClaimRewards,
    useApprovalBuffer,
    walletClient
  ])

  return (
    <main className="min-h-screen px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <header className="flex flex-col gap-4 rounded-lg border border-line bg-white/80 p-4 shadow-soft backdrop-blur sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.18em] text-slate-500">
              Ethereum mainnet
            </p>
            <h1 className="mt-1 text-3xl font-semibold text-ink sm:text-4xl">
              sPENDLE Claim & Swap
            </h1>
          </div>
          <div className="flex flex-col items-start gap-3 sm:items-end">
            <ConnectKitButton />
            <div className="flex flex-wrap gap-2 text-xs font-semibold text-slate-600">
              <a
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 transition hover:border-slate-500 hover:text-ink"
                href={deploymentUrl}
                rel="noreferrer"
                target="_blank"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Live deploy
              </a>
              <a
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 transition hover:border-slate-500 hover:text-ink"
                href={GITHUB_URL}
                rel="noreferrer"
                target="_blank"
              >
                <Github className="h-3.5 w-3.5" />
                GitHub source
              </a>
            </div>
          </div>
        </header>

        <section className="grid gap-4 lg:grid-cols-[1fr_360px]">
          <div className="rounded-lg border border-line bg-white p-4 shadow-soft">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-ink">Rewards</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Claim calldata uses Pendle proofs from the server proxy.
                </p>
              </div>
              <button
                className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-medium text-ink transition hover:border-slate-500 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!isConnected || loadStatus === 'loading'}
                onClick={loadRewards}
                type="button"
              >
                {loadStatus === 'loading' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCcw className="h-4 w-4" />
                )}
                Refresh
              </button>
            </div>

            <div className="mt-4 grid gap-3">
              {rewards.length === 0 ? (
                <div className="flex min-h-44 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-600">
                  {isConnected
                    ? 'Refresh to load claimable sPENDLE rewards.'
                    : 'Connect a wallet to start.'}
                </div>
              ) : (
                rewards.map((reward) => (
                  <RewardItem
                    key={reward.token}
                    onSelectionChange={(selection) =>
                      updateRewardSelection(reward, selection)
                    }
                    reward={reward}
                    selection={getSelection(rewardSelections, reward)}
                    targetToken={targetToken}
                  />
                ))
              )}
            </div>
          </div>

          <aside className="rounded-lg border border-line bg-white p-4 shadow-soft">
            <h2 className="text-lg font-semibold text-ink">Swap settings</h2>
            <div className="mt-4 grid gap-4">
              <label className="grid gap-2 text-sm font-medium text-slate-700">
                Target token
                <select
                  className="h-11 rounded-lg border border-slate-300 bg-white px-3 text-ink outline-none ring-mint/50 transition focus:ring-4"
                  onChange={(event) => setTargetToken(event.target.value as Address)}
                  value={targetToken}
                >
                  {TARGET_TOKENS.map((token) => (
                    <option key={token.address} value={token.address}>
                      {token.symbol}
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-2 text-sm font-medium text-slate-700">
                Slippage, %
                <input
                  className="h-11 rounded-lg border border-slate-300 px-3 text-ink outline-none ring-mint/50 transition focus:ring-4"
                  inputMode="decimal"
                  min="0.1"
                  onChange={(event) => setSlippage(event.target.value)}
                  step="0.1"
                  type="number"
                  value={slippage}
                />
              </label>

              <div className="grid gap-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                <StatusLine
                  ok={chainId === mainnet.id}
                  label={chainId === mainnet.id ? 'Mainnet selected' : 'Switch to mainnet'}
                />
                <label className="flex items-start gap-3 rounded-lg border border-slate-200 bg-white p-3">
                  <input
                    checked={useAtomicBatch}
                    className="mt-1 h-4 w-4 rounded border-slate-300"
                    disabled={!canBatch}
                    onChange={(event) => setUseAtomicBatch(event.target.checked)}
                    type="checkbox"
                  />
                  <span className="grid gap-1">
                    <span className="text-sm font-semibold text-ink">
                      Atomic batch
                    </span>
                    <span className="text-xs text-slate-600">
                      {canBatch
                        ? 'May use EIP-7702 delegation in supported wallets.'
                        : 'Unavailable for the connected wallet.'}
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-3 rounded-lg border border-slate-200 bg-white p-3">
                  <input
                    checked={useApprovalBuffer}
                    className="mt-1 h-4 w-4 rounded border-slate-300"
                    onChange={(event) => setUseApprovalBuffer(event.target.checked)}
                    type="checkbox"
                  />
                  <span className="grid gap-1">
                    <span className="text-sm font-semibold text-ink">
                      Approve 4x buffer
                    </span>
                    <span className="text-xs text-slate-600">
                      If allowance is missing, approve four times the swap amount.
                    </span>
                  </span>
                </label>
                <StatusLine
                  ok={rootMatches}
                  label={rootMatches ? 'Merkle root verified' : 'Merkle root pending'}
                />
              </div>

              <div className="rounded-lg bg-ink p-3 text-sm text-white">
                <div className="flex items-start gap-2">
                  {sendStatus === 'loading' ? (
                    <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-mint" />
                  ) : sendStatus === 'error' ? (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber" />
                  ) : sendStatus === 'success' ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-mint" />
                  ) : (
                    <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-mint" />
                  )}
                  <p>{message}</p>
                </div>
              </div>

              <button
                className="inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-ink px-4 font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={
                  !isConnected ||
                  sendStatus === 'loading' ||
                  loadStatus === 'loading' ||
                  !rootMatches ||
                  selectedClaimRewards.length === 0
                }
                onClick={submit}
                type="button"
              >
                {sendStatus === 'loading' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : canUseAtomicBatch ? (
                  <ShieldCheck className="h-4 w-4" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                {canUseAtomicBatch
                  ? `Claim & swap to ${targetSymbol}`
                  : `Claim, then swap to ${targetSymbol}`}
              </button>
            </div>
          </aside>
        </section>
      </div>
    </main>
  )
}

function RewardItem({
  onSelectionChange,
  reward,
  selection,
  targetToken
}: {
  onSelectionChange: (selection: RewardSelection) => void
  reward: RewardRow
  selection: RewardSelection
  targetToken: Address
}) {
  const swapEligible = isSwapEligibleReward(reward, targetToken)
  const action = !selection.claim
    ? 'Skip'
    : selection.swap && swapEligible
      ? 'Claim + swap'
      : 'Claim only'

  return (
    <article className="grid gap-3 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-[1fr_auto] sm:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold text-ink">{reward.symbol}</h3>
          <span className="rounded-md bg-slate-100 px-2 py-1 font-mono text-xs text-slate-600">
            {shortAddress(reward.token)}
          </span>
          <span className="rounded-md bg-mint/20 px-2 py-1 text-xs font-semibold text-slate-700">
            {action}
          </span>
        </div>
        <p className="mt-2 text-sm text-slate-600">
          Claimable:{' '}
          <span className="font-semibold text-ink">
            {formatTokenAmount(reward.claimableAmount, reward.decimals)}{' '}
            {reward.symbol}
          </span>
        </p>
      </div>
      <div className="grid gap-3 sm:w-72">
        <div className="grid grid-cols-2 gap-2">
          <label className="flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-ink">
            <input
              checked={selection.claim}
              className="h-4 w-4 rounded border-slate-300"
              onChange={(event) =>
                onSelectionChange({
                  claim: event.target.checked,
                  swap: event.target.checked ? selection.swap : false
                })
              }
              type="checkbox"
            />
            Claim
          </label>
          <label className="flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-ink has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
            <input
              checked={selection.claim && selection.swap && swapEligible}
              className="h-4 w-4 rounded border-slate-300"
              disabled={!selection.claim || !swapEligible}
              onChange={(event) =>
                onSelectionChange({
                  claim: true,
                  swap: event.target.checked
                })
              }
              type="checkbox"
            />
            Swap
          </label>
        </div>
        <dl className="grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-lg bg-slate-50 p-2">
          <dt className="text-xs text-slate-500">Accrued</dt>
          <dd className="mt-1 font-medium text-ink">
            {formatTokenAmount(reward.accruedAmount, reward.decimals)}
          </dd>
        </div>
        <div className="rounded-lg bg-slate-50 p-2">
          <dt className="text-xs text-slate-500">Claimed</dt>
          <dd className="mt-1 font-medium text-ink">
            {reward.claimedKnown
              ? formatTokenAmount(reward.claimedAmount, reward.decimals)
            : 'Unknown'}
          </dd>
        </div>
      </dl>
      </div>
    </article>
  )
}

function StatusLine({ ok, label }: { ok: boolean; label: string }) {
  return (
    <div className="flex items-center gap-2">
      {ok ? (
        <CheckCircle2 className="h-4 w-4 text-emerald-500" />
      ) : (
        <AlertTriangle className="h-4 w-4 text-amber-500" />
      )}
      <span>{label}</span>
    </div>
  )
}

function selectionKey(token: Address) {
  return token.toLowerCase()
}

function getSelection(
  selections: RewardSelectionMap,
  reward: Pick<RewardRow, 'token' | 'symbol'>
) {
  return selections[selectionKey(reward.token)] ?? defaultSelection(reward, DEFAULT_TARGET)
}

function createDefaultSelections(rewards: RewardRow[], targetToken: Address) {
  return rewards.reduce<RewardSelectionMap>((selections, reward) => {
    selections[selectionKey(reward.token)] = defaultSelection(reward, targetToken)
    return selections
  }, {})
}

function defaultSelection(
  reward: Pick<RewardRow, 'token' | 'symbol'>,
  targetToken: Address
): RewardSelection {
  return {
    claim: true,
    swap: isSwapEligibleReward(reward, targetToken)
  }
}

async function enrichRewards(
  account: Address,
  rewards: Array<Pick<RewardRow, 'token' | 'accruedAmount' | 'proof'>>,
  publicClient: PublicClient
): Promise<RewardRow[]> {
  if (rewards.length === 0) {
    return []
  }

  const contracts = rewards.flatMap((reward) => [
    {
      address: reward.token,
      abi: ERC20_ABI,
      functionName: 'symbol'
    },
    {
      address: reward.token,
      abi: ERC20_ABI,
      functionName: 'decimals'
    },
            {
      address: DISTRIBUTOR_ADDRESS,
      abi: DISTRIBUTOR_ABI,
      functionName: 'claimed',
      args: [reward.token, account]
    }
  ])

  const results = await publicClient.multicall({
    allowFailure: true,
    contracts
  })

  return rewards.map((reward, index) => {
    const symbolResult = results[index * 3]
    const decimalsResult = results[index * 3 + 1]
    const claimedResult = results[index * 3 + 2]
    const claimedKnown = claimedResult?.status === 'success'
    const claimedAmount =
      claimedResult?.status === 'success'
        ? BigInt(String(claimedResult.result))
        : 0n
    const claimableAmount =
      reward.accruedAmount > claimedAmount
        ? reward.accruedAmount - claimedAmount
        : 0n

    return {
      token: reward.token,
      accruedAmount: reward.accruedAmount,
      proof: reward.proof,
      symbol:
        symbolResult?.status === 'success'
          ? String(symbolResult.result)
          : shortAddress(reward.token),
      decimals:
        decimalsResult?.status === 'success' ? Number(decimalsResult.result) : 18,
      claimedAmount,
      claimableAmount,
      claimedKnown
    }
  })
}

function markRewardsClaimed(
  claimedRewards: RewardRow[],
  setRewards: Dispatch<SetStateAction<RewardRow[]>>,
  setRewardSelections: Dispatch<SetStateAction<RewardSelectionMap>>
) {
  const claimedTokens = new Set(
    claimedRewards.map((reward) => selectionKey(reward.token))
  )

  setRewards((currentRewards) =>
    currentRewards.map((reward) =>
      claimedTokens.has(selectionKey(reward.token))
        ? {
            ...reward,
            claimedAmount: reward.accruedAmount,
            claimableAmount: 0n,
            claimedKnown: true
          }
        : reward
    )
  )

  setRewardSelections((currentSelections) => {
    const nextSelections = { ...currentSelections }
    for (const token of claimedTokens) {
      nextSelections[token] = {
        claim: false,
        swap: false
      }
    }
    return nextSelections
  })
}

function isClaimOnlyReward(reward: Pick<RewardRow, 'token' | 'symbol'>) {
  return (
    isSameAddress(reward.token, PENDLE_ADDRESS) ||
    isSameAddress(reward.token, SPENDLE_ADDRESS) ||
    reward.symbol.toLowerCase() === SPENDLE_SYMBOL
  )
}

function isSwapEligibleReward(
  reward: Pick<RewardRow, 'token' | 'symbol'>,
  targetToken: Address
) {
  return !isSameAddress(reward.token, targetToken) && !isClaimOnlyReward(reward)
}

async function buildSwapCalls({
  owner,
  publicClient,
  quotes,
  useApprovalBuffer
}: {
  owner: Address
  publicClient: PublicClient
  quotes: ZeroExQuote[]
  useApprovalBuffer: boolean
}) {
  const calls: TransactionCall[] = []

  for (const quote of quotes) {
    const approvalActions = await getApprovalActions({
      owner,
      publicClient,
      quote,
      useApprovalBuffer
    })

    calls.push(
      ...approvalActions.map((action) => ({
        to: action.token,
        data: encodeFunctionData({
          abi: ERC20_ABI,
          functionName: 'approve',
          args: [action.spender, action.amount]
        })
      })),
      {
        to: quote.to,
        data: quote.data,
        value: BigInt(quote.value ?? '0')
      }
    )
  }

  return calls
}

async function getApprovalActions({
  owner,
  publicClient,
  quote,
  useApprovalBuffer
}: {
  owner: Address
  publicClient: PublicClient
  quote: ZeroExQuote
  useApprovalBuffer: boolean
}) {
  const sellAmount = BigInt(quote.sellAmount)
  const allowance = await publicClient.readContract({
    address: quote.sellTokenAddress,
    abi: ERC20_ABI,
    functionName: 'allowance',
    args: [owner, quote.allowanceTarget]
  })

  if (allowance >= sellAmount) {
    return []
  }

  const approvalAmount = useApprovalBuffer
    ? sellAmount * APPROVAL_BUFFER_MULTIPLIER
    : sellAmount
  const approvals: ApprovalAction[] = []

  if (allowance > 0n) {
    approvals.push({
      token: quote.sellTokenAddress,
      spender: quote.allowanceTarget,
      amount: 0n
    })
  }

  approvals.push({
    token: quote.sellTokenAddress,
    spender: quote.allowanceTarget,
    amount: approvalAmount
  })

  return approvals
}

async function runSequentialFallback({
  address,
  walletClient,
  publicClient,
  claimCall,
  claimedRewards,
  getQuotePlan,
  onClaimConfirmed,
  useApprovalBuffer,
  onStatus
}: {
  address: Address
  walletClient: WalletClient
  publicClient: PublicClient
  claimCall: { to: Address; data: Hex }
  claimedRewards: RewardRow[]
  getQuotePlan: () => Promise<QuotePlan>
  onClaimConfirmed?: (claimedRewards: RewardRow[]) => void
  useApprovalBuffer: boolean
  onStatus?: (message: string) => void
}) {
  onStatus?.('Waiting for claim signature.')
  const claimHash = await walletClient.sendTransaction({
    account: address,
    chain: mainnet,
    to: claimCall.to,
    data: claimCall.data
  })
  onStatus?.('Claim submitted. Waiting for confirmation.')
  await publicClient.waitForTransactionReceipt({ hash: claimHash })
  onClaimConfirmed?.(claimedRewards)

  onStatus?.('Claim confirmed. Fetching fresh 0x quotes.')
  const quotePlan = await getQuotePlan()
  const failures: SwapFailure[] = quotePlan.skipped.map((skipped) => ({
    token: skipped.token,
    stage: 'quote',
    reason: skipped.reason
  }))

  if (quotePlan.quotes.length === 0) {
    const skippedCount = quotePlan.skipped.length
    onStatus?.(
      skippedCount > 0
        ? `Claim completed. No swaps executed; ${skippedCount} quote(s) failed.`
        : 'Claim completed. No reward tokens need swapping.'
    )
    return failures
  }

  for (const quote of quotePlan.quotes) {
    try {
      const approvalActions = await getApprovalActions({
        owner: address,
        publicClient,
        quote,
        useApprovalBuffer
      })

      for (const approvalAction of approvalActions) {
        const label =
          approvalAction.amount === 0n
            ? `Resetting ${shortAddress(approvalAction.token)} allowance.`
            : `Approving ${shortAddress(approvalAction.token)} for 0x swap.`
        onStatus?.(label)
        const approveHash = await walletClient.writeContract({
          account: address,
          chain: mainnet,
          address: approvalAction.token,
          abi: ERC20_ABI,
          functionName: 'approve',
          args: [approvalAction.spender, approvalAction.amount]
        })
        await publicClient.waitForTransactionReceipt({ hash: approveHash })
      }

      onStatus?.(`Swapping ${shortAddress(quote.sellTokenAddress)} to target token.`)
      const swapHash = await walletClient.sendTransaction({
        account: address,
        chain: mainnet,
        to: quote.to,
        data: quote.data,
        value: BigInt(quote.value ?? '0')
      })
      await publicClient.waitForTransactionReceipt({ hash: swapHash })
    } catch (error) {
      failures.push({
        token: quote.sellTokenAddress,
        stage: 'swap',
        reason: getErrorMessage(error)
      })
      onStatus?.(
        `${shortAddress(quote.sellTokenAddress)} failed; continuing with next token.`
      )
    }
  }

  if (failures.length > 0) {
    onStatus?.(
      `Completed with ${failures.length} skipped/failed token(s): ${failures
        .map((failure) => shortAddress(failure.token))
        .join(', ')}.`
    )
  }

  return failures
}
