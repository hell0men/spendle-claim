import type { Config } from 'tailwindcss'

const config: Config = {
  content: [
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './lib/**/*.{js,ts,jsx,tsx,mdx}'
  ],
  theme: {
    extend: {
      colors: {
        ink: '#0f172a',
        paper: '#f8fafc',
        line: '#d8dee9',
        mint: '#5eead4',
        berry: '#c084fc',
        amber: '#fbbf24'
      },
      boxShadow: {
        soft: '0 24px 80px rgba(15, 23, 42, 0.10)'
      }
    }
  },
  plugins: []
}

export default config
