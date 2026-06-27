'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ConnectKitProvider, getDefaultConfig } from 'connectkit'
import { useState } from 'react'
import { WagmiProvider, createConfig, http } from 'wagmi'
import { mainnet } from 'wagmi/chains'

const walletConnectProjectId =
  process.env.NEXT_PUBLIC_WC_PROJECT_ID ?? '00000000000000000000000000000000'

const rpcUrl = process.env.NEXT_PUBLIC_RPC_URL

const config = createConfig(
  getDefaultConfig({
    appName: 'sPENDLE Claim & Swap',
    chains: [mainnet],
    transports: {
      [mainnet.id]: http(rpcUrl)
    },
    walletConnectProjectId
  })
)

export function WalletProviders({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient())

  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <ConnectKitProvider
          mode="light"
          customTheme={{
            '--ck-font-family':
              'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
            '--ck-border-radius': '8px',
            '--ck-primary-button-border-radius': '8px'
          }}
        >
          {children}
        </ConnectKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  )
}
