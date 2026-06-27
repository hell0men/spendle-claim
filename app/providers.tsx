'use client'

import dynamic from 'next/dynamic'

const WalletProviders = dynamic(
  () => import('./wallet-providers').then((mod) => mod.WalletProviders),
  {
    ssr: false,
    loading: () => (
      <div className="min-h-screen bg-paper" aria-label="Loading wallet provider" />
    )
  }
)

export function AppProviders({ children }: { children: React.ReactNode }) {
  return <WalletProviders>{children}</WalletProviders>
}
