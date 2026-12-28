// O SDK do Vercel Blob usa o undici, que compila WebAssembly em tempo de execução
// e por isso não roda em Cloudflare Workers. O fetch nativo faz o mesmo trabalho.
export const fetch: typeof globalThis.fetch = (input, init) => globalThis.fetch(input, init)
