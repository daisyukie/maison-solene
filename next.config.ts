import type { NextConfig } from 'next'

// Com o R2 ligado (tavola/docs/r2), o build do Cloudflare troca o Vercel Blob por ele.
const midiaNoR2: Record<string, string | { browser: string; default: string }> = process.env.MIDIA_R2
  ? {
      '@vercel/blob': './cloudflare/blob.mjs',
      '@vercel/blob/client': { browser: './cloudflare/blob-cliente.mjs', default: './cloudflare/blob.mjs' },
    }
  : {}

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
  turbopack: { resolveAlias: { undici: './src/lib/undici-fetch.ts', ...midiaNoR2 } },
  images: {
    remotePatterns: [{ protocol: 'https', hostname: 'cdn.sanity.io' }],
  },
}

export default nextConfig
