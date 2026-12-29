// Entrada do Cloudflare Worker: mídia do R2 e freio de tentativas antes do site.
import app from '../.open-next/worker.js'
import { vitrine } from './vitrine.mjs'
import { atenderMidia } from './midia.mjs'
import { limitar } from './limites.mjs'

const LIMITES = [['POST', /^\/api\/auth\/?$/, 'LIMITE_LOGIN']]

// Páginas públicas entregues prontas, sem ligar o Next. Ver vitrine.mjs.
const REGRAS = {
  paginas: /^\/(api\/content)?$/,
  sessao: /admin_session|__prerender/,
  publicar: /^\/api\/content\/?$/,
  refazer: ['/', '/api/content'],
}

const worker = {
  async fetch(request, env, ctx) {
    const midia = await atenderMidia(request, env)
    if (midia) return midia
    return (await limitar(request, env, LIMITES)) ?? vitrine(request, env, ctx, REGRAS, (pedido) => app.fetch(pedido, env, ctx))
  },
}

export default worker
