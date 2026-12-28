import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Ver src/lib/undici-fetch.ts.
  turbopack: { resolveAlias: { undici: './src/lib/undici-fetch.ts' } },
  images: {
    remotePatterns: [{ protocol: 'https', hostname: 'cdn.sanity.io' }],
  },
}

export default nextConfig
