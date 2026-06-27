'use client'

import dynamic from 'next/dynamic'

const SpendleClaimApp = dynamic(
  () => import('./spendle-claim-app').then((mod) => mod.SpendleClaimApp),
  {
    ssr: false,
    loading: () => (
      <main className="min-h-screen bg-paper px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto h-40 w-full max-w-6xl animate-pulse rounded-lg border border-line bg-white" />
      </main>
    )
  }
)

export function SpendleClaimShell() {
  return <SpendleClaimApp />
}
