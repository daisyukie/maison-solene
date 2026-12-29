// Entrada do Cloudflare Worker: mídia do R2 e freio de tentativas antes do site.
import app from '../.open-next/worker.js'
import { vitrine } from './vitrine.mjs'
import { atenderMidia } from './midia.mjs'
import { limitar } from './limites.mjs'

const LIMITES = [['POST', /^\/api\/auth\/?$/, 'LIMITE_LOGIN']]

// Páginas públicas que ficam 30 segundos na memória. Ver vitrine.mjs.
const PAGINAS = /^\/$/

const worker = {
  async fetch(request, env, ctx) {
    const midia = await atenderMidia(request, env)
    if (midia) return midia
    return (await limitar(request, env, LIMITES)) ?? vitrine(request, PAGINAS, (pedido) => app.fetch(pedido, env, ctx))
  },
}

export default worker
