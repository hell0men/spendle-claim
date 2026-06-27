import type { Metadata } from 'next'

import { AppProviders } from './providers'
import './globals.css'

export const metadata: Metadata = {
  title: 'sPENDLE Claim & Swap',
  description: 'Claim sPENDLE rewards and swap them into one token on Ethereum mainnet.'
}

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en">
      <body>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  )
}
