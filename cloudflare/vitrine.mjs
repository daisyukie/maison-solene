// Guarda na memória do Worker, por poucos segundos, as páginas públicas geradas
// na hora. Em pico de visitas, uma geração atende muita gente: menos CPU (o
// plano gratuito prevê 10 ms por acesso) e menos consultas ao banco.
// Quem tem cookie (painel, prévia) sempre recebe a página gerada na hora.
// Cópia de tavola/docs/r2/modelo. Não editar no projeto.
const SEGUNDOS = 30, MAXIMO = 20, guardadas = new Map(), emCurso = new Map();
// Marcas que Instagram e Google põem no link; a página não muda por causa delas.
const RASTROS = ['fbclid', 'igsh', 'igshid', 'gclid'];

export async function vitrine(request, caminhos, gerar) {
  const url = new URL(request.url);
  if (request.method !== 'GET') { if (!/\/(track|contact|track-click)\/?$/.test(url.pathname)) guardadas.clear(); return gerar(request); }
  if (!caminhos.test(url.pathname) || request.headers.has('cookie') || request.headers.has('authorization') || request.headers.has('rsc') || request.headers.has('next-action')) return gerar(request);
  // Robôs de busca e de prévia (WhatsApp, Instagram) recebem outra montagem do Next.
  if (/bot|crawl|spider|slurp|facebook|whatsapp|preview|externalhit|telegram|slack/i.test(request.headers.get('user-agent') ?? '')) return gerar(request);
  for (const r of RASTROS) url.searchParams.delete(r);
  const chave = url.toString(), pronta = guardadas.get(chave);
  if (pronta && pronta.ate > Date.now()) return montar(pronta);
  if (emCurso.has(chave)) return gerar(request);
  emCurso.set(chave, true);
  try {
    // O site monta endereços a partir deste cabeçalho: um valor forjado não pode
    // ficar guardado para os próximos visitantes.
    const limpo = new Request(chave, request); limpo.headers.set('x-forwarded-host', url.host); limpo.headers.delete('forwarded');
    const resposta = await gerar(limpo);
    if (resposta.status !== 200 || resposta.headers.has('set-cookie') || !/^text\/html/.test(resposta.headers.get('content-type') ?? '') || /nonce-/.test(resposta.headers.get('content-security-policy') ?? '')) return resposta;
    const copia = { corpo: await resposta.arrayBuffer(), cabecalhos: [...resposta.headers], ate: Date.now() + SEGUNDOS * 1000 };
    if (guardadas.size >= MAXIMO) guardadas.delete(guardadas.keys().next().value);
    guardadas.set(chave, copia);
    return montar(copia, 'gerada');
  } finally { emCurso.delete(chave); }
}
const montar = (p, origem = 'memoria') => { const h = new Headers(p.cabecalhos); h.set('x-vitrine', origem); return new Response(p.corpo, { headers: h }); };
