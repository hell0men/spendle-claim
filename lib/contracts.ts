import { parseAbi } from 'viem'

export const ETHEREUM_CHAIN_ID = 1

export const DISTRIBUTOR_ADDRESS =
  '0x3942F7B55094250644cFfDa7160226Caa349A38E' as const

export const PENDLE_ADDRESS =
  '0x808507121B80c02388fAd14726482e061B8da827' as const

export const SPENDLE_ADDRESS =
  '0x999999999991E178D52Cd95AFd4b00d066664144' as const

export const DISTRIBUTOR_ABI = parseAbi([
  'function claim(address receiver, address[] tokens, uint256[] totalAccrueds, bytes32[][] proofs) returns (uint256[] amountOuts)',
  'function merkleRoot() view returns (bytes32)',
  'function claimed(address token, address user) view returns (uint256)'
])

export const ERC20_ABI = parseAbi([
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)'
])
