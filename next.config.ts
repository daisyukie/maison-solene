import type { NextConfig } from 'next'

// Só o build do Cloudflare (cf:build) troca o Vercel Blob pelo R2. Ver cloudflare/blob.mjs.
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
