import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        // Endereço de testes do Cloudflare: fora do Google.
        source: '/:path*',
        has: [{ type: 'host', value: '.*\\.workers\\.dev' }],
        headers: [{ key: 'X-Robots-Tag', value: 'noindex' }],
      },
    ]
  },
  // Ver src/lib/undici-fetch.ts.
  turbopack: { resolveAlias: { undici: './src/lib/undici-fetch.ts' } },
  images: {
    remotePatterns: [{ protocol: 'https', hostname: 'cdn.sanity.io' }],
  },
}

export default nextConfig
