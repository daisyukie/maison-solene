// Entrega as páginas públicas prontas, sem ligar o Next.
//
// Ligar o Next custa de 90 a 250 ms de CPU a cada instância nova do Worker,
// contra 10 ms do plano gratuito. Aqui a página é montada uma vez, fica no KV e
// é entregue em 1 a 2 ms. Ela é refeita: ao publicar pelo painel, a cada nova
// versão do site e, por garantia, quando passa de VALIDADE.
// Cópia de tavola/docs/r2/modelo. Não editar no projeto.
const VALIDADE = 2 * 3600e3;      // rede de segurança para mudança feita fora deste painel
const MEMORIA = 15e3;             // repetição na mesma instância, sem ler o KV
const LEITURA = 30;               // segundos que cada região reaproveita a leitura do KV (mínimo do KV)
const GUARDA = 7 * 86400;         // o que ninguém visita some sozinho
const MAXIMO = 60, memoria = new Map(), emCurso = new Map();
const NAVEGADOR = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const prefixo = (env) => `${env.VERSAO?.id ?? 'sem-versao'}|`;
const chaveDe = (env, url) => `${prefixo(env)}${url.host}${url.pathname}`;

/** Guarda no KV: uma linha com os dados e, em seguida, o corpo como veio. */
export function empacotar(dados, corpo) {
  const linha = new TextEncoder().encode(JSON.stringify(dados) + '\n'), tudo = new Uint8Array(linha.length + corpo.byteLength);
  tudo.set(linha); tudo.set(new Uint8Array(corpo), linha.length);
  return tudo;
}
export function desempacotar(buffer) {
  const tudo = new Uint8Array(buffer), fim = tudo.indexOf(10);
  if (fim < 0) return null;
  const d = JSON.parse(new TextDecoder().decode(tudo.subarray(0, fim)));
  return { ...d, corpo: tudo.subarray(fim + 1) };
}

function montar(copia, origem, metodo) {
  const h = new Headers(copia.cabecalhos); h.set('x-vitrine', origem);
  let corpo = metodo === 'HEAD' || copia.status !== 200 ? null : copia.corpo;
  if (copia.nonce) {
    // A política de segurança exige um código novo por resposta: o da cópia é trocado aqui.
    const novo = btoa(crypto.randomUUID());
    // Além da política, o cabeçalho Link (pré-carregamento de fontes) repete o código.
    for (const [nome, valor] of copia.cabecalhos) if (valor.includes(copia.nonce)) h.set(nome, valor.replaceAll(copia.nonce, novo));
    if (corpo) corpo = new TextDecoder().decode(corpo).replaceAll(copia.nonce, novo);
  }
  return new Response(corpo, { status: copia.status, headers: h });
}

// O pedido que monta a cópia não leva nada do visitante: nem cookie, nem idioma,
// nem cabeçalho forjado. O que sai serve para qualquer pessoa.
const limpo = (url) => new Request(`${url.origin}${url.pathname}`, { redirect: 'manual', headers: { host: url.host, accept: '*/*', 'user-agent': NAVEGADOR, 'x-forwarded-host': url.host, 'x-forwarded-proto': 'https' } });

function guardavel(resposta) {
  if (![200, 307, 308].includes(resposta.status) || resposta.headers.has('set-cookie')) return false;
  return resposta.status !== 200 || /^(text\/html|application\/json|image\/)/.test(resposta.headers.get('content-type') ?? '');
}

async function refazer(env, url, gerar, guardarSempre) {
  // O site avisa por aqui quando o banco falhou e ele mostrou textos de reserva:
  // isso não pode ficar guardado no lugar do conteúdo verdadeiro.
  const antes = globalThis.CONTEUDO_PROVISORIO, chave = chaveDe(env, url), resposta = await gerar(limpo(url));
  if (!guardavel(resposta)) return { resposta };
  const copia = { status: resposta.status, cabecalhos: [...resposta.headers], em: Date.now(), corpo: new Uint8Array(await resposta.arrayBuffer()) };
  const nonce = /'nonce-([A-Za-z0-9+/=_-]{16,})'/.exec(resposta.headers.get('content-security-policy') ?? '')?.[1];
  if (nonce) copia.nonce = nonce;
  if (globalThis.CONTEUDO_PROVISORIO !== antes) return { copia };
  memorizar(chave, copia);
  // O plano gratuito dá 1.000 gravações por dia: em rajada, uma por minuto basta.
  if (env.VITRINE && (guardarSempre || await vez(env, chave))) {
    const { corpo, ...dados } = copia;
    copia.gravacao = env.VITRINE.put(chave, empacotar(dados, corpo), { expirationTtl: GUARDA }).catch(() => {});
  }
  return { copia };
}
async function vez(env, chave) {
  try { return !env.LIMITE_VITRINE || (await env.LIMITE_VITRINE.limit({ key: chave })).success; } catch { return true; }
}
function memorizar(chave, copia) {
  if (memoria.size >= MAXIMO) memoria.delete(memoria.keys().next().value);
  memoria.set(chave, { copia, ate: Date.now() + MEMORIA });
}

/**
 * regras.paginas  caminhos públicos iguais para todo visitante (sem depender de ?busca)
 * regras.sessao   nomes de cookie de quem entrou no painel: esses recebem tudo na hora
 * regras.chave    cabeçalho que o painel manda no lugar do cookie, se houver
 * regras.publicar rotas que mudam o conteúdo público
 * regras.validade rede de segurança própria, em ms, para painel que grava direto no banco
 * regras.refazer  endereços refeitos logo após publicar; os demais são apagados
 */
export async function vitrine(request, env, ctx, regras, gerar) {
  const url = new URL(request.url), h = request.headers, metodo = request.method;
  if (metodo !== 'GET' && metodo !== 'HEAD') {
    const resposta = await gerar(request);
    if (regras.publicar?.test(url.pathname) && resposta.status < 400) ctx.waitUntil(publicado(env, url, regras, gerar));
    return resposta;
  }
  const comSessao = h.has('authorization') || (regras.chave && h.has(regras.chave)) || (h.has('cookie') && regras.sessao.test(h.get('cookie')));
  if (!regras.paginas.test(url.pathname) || comSessao || h.has('rsc') || h.has('next-action') || h.has('x-middleware-prefetch') || h.has('range')) return gerar(request);

  const chave = chaveDe(env, url), local = memoria.get(chave);
  if (local && local.ate > Date.now()) return montar(local.copia, 'memoria', metodo);
  let copia = null;
  try { const b = await env.VITRINE?.get(chave, { type: 'arrayBuffer', cacheTtl: LEITURA }); copia = b && desempacotar(b); } catch { /* KV fora ou cota esgotada: monta na hora */ }
  if (copia) {
    memorizar(chave, copia);
    const vencida = Date.now() - copia.em > (regras.validade ?? VALIDADE);
    // Visita nenhuma espera a renovação: recebe a cópia atual e a nova fica para a próxima.
    if (vencida) ctx.waitUntil(vez(env, `renova|${chave}`).then((sim) => sim && refazer(env, url, gerar, true).then((r) => r.copia?.gravacao)).catch(() => {}));
    return montar(copia, vencida ? 'renovando' : 'guardada', metodo);
  }
  // Várias visitas juntas na mesma instância esperam uma única montagem. Cada uma
  // olha a memória por conta própria: o Workers não deixa um pedido esperar outro.
  if (emCurso.has(chave)) {
    for (let i = 0; i < 60 && emCurso.has(chave); i++) await new Promise((ok) => setTimeout(ok, 50));
    const pronta = memoria.get(chave);
    return pronta ? montar(pronta.copia, 'memoria', metodo) : gerar(request);
  }
  emCurso.set(chave, true);
  try {
    const { copia: nova, resposta } = await refazer(env, url, gerar);
    if (!nova) return resposta;
    if (nova.gravacao) ctx.waitUntil(nova.gravacao);
    return montar(nova, 'gerada', metodo);
  } finally { emCurso.delete(chave); }
}

async function publicado(env, url, regras, gerar) {
  memoria.clear();
  const refeitas = new Set();
  for (const caminho of regras.refazer ?? []) {
    const alvo = new URL(caminho, url.origin);
    try { const r = await refazer(env, alvo, gerar, true); await r.copia?.gravacao; if (r.copia) refeitas.add(chaveDe(env, alvo)); } catch { /* cai na limpeza abaixo */ }
  }
  if (!env.VITRINE) return;
  const { keys } = await env.VITRINE.list({ prefix: prefixo(env) });
  await Promise.all(keys.filter((k) => !refeitas.has(k.name)).map((k) => env.VITRINE.delete(k.name)));
}
