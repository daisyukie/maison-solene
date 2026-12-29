// Mídia no Cloudflare R2: entrega em /midia/<arquivo> e recebimento em
// /midia-envio. O bucket não tem endereço público; tudo passa por aqui.
// Cópia de tavola/docs/r2/modelo (ver docs/r2/README.md). Não editar no projeto.
const MB = 1024 * 1024;
export const PARTE = 10 * MB; // o plano gratuito aceita até 100 MB por requisição
const TIPO_SEGURO = /^(image\/(jpeg|png|webp|gif|avif|svg\+xml|x-icon)|video\/(mp4|webm|quicktime|x-m4v|x-matroska)|font\/woff2?)$/;
const texto = new TextEncoder();
const json = (corpo, status = 200) => Response.json(corpo, { status, headers: { 'cache-control': 'no-store' } });

export class ErroMidia extends Error {
  constructor(mensagem, status = 400) { super(mensagem); this.status = status; }
}

const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

function chaveHmac(env) {
  if (!env?.MIDIA_SEGREDO) throw new ErroMidia('Armazenamento de mídia ainda não ativado.', 503);
  return crypto.subtle.importKey('raw', texto.encode(env.MIDIA_SEGREDO), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
export async function assinar(env, dados) {
  const corpo = b64(texto.encode(JSON.stringify(dados)));
  return `${corpo}.${b64(new Uint8Array(await crypto.subtle.sign('HMAC', await chaveHmac(env), texto.encode(corpo))))}`;
}
export async function conferir(env, token, uso) {
  const [corpo, marca] = String(token ?? '').split('.');
  let dados = null;
  try {
    if (await crypto.subtle.verify('HMAC', await chaveHmac(env), deB64(marca), texto.encode(corpo))) dados = JSON.parse(new TextDecoder().decode(deB64(corpo)));
  } catch (erro) { if (erro instanceof ErroMidia) throw erro; }
  if (!dados || dados.uso !== uso || !(dados.ate > Date.now())) throw new ErroMidia('Autorização de envio inválida ou vencida.', 401);
  return dados;
}

export function balde(env) {
  if (!env?.MIDIA) throw new ErroMidia('Armazenamento de mídia ainda não ativado.', 503);
  return env.MIDIA;
}
export function validarChave(chave) {
  if (typeof chave !== 'string' || !chave || chave.length > 500 || chave.startsWith('/') || /(^|\/)\.{1,2}(\/|$)|[\u0000-\u001f\\]/.test(chave)) throw new ErroMidia('Nome de arquivo inválido.');
  return chave;
}
export function enderecoDe(env, chave) {
  return `${env?.MIDIA_ENDERECO || '/midia'}/${chave.split('/').map(encodeURIComponent).join('/')}`;
}
export const tipoAceito = (tipo, aceitos) => TIPO_SEGURO.test(tipo) && (!aceitos?.length || aceitos.some((a) => a === tipo || (a.endsWith('/*') && tipo.startsWith(a.slice(0, -1)))));

/** Pede licença ao guarda central antes de gravar (tavola/docs/r2/guarda). Sem resposta dele, não grava. */
export async function reservar(env, chave, tamanho) {
  balde(env);
  if (env.MIDIA_ORIGEM) throw new ErroMidia('O envio de arquivos por este endereço será liberado na virada do site. Até lá, use o painel atual.', 423);
  if (!env.GUARDA) throw new ErroMidia('Armazenamento de mídia ainda não ativado.', 503);
  let r;
  try { r = await env.GUARDA.autorizar(env.MIDIA_PROJETO, chave, tamanho); } catch (erro) { console.error('guarda', erro); throw new ErroMidia('Não foi possível conferir o espaço disponível. Tente de novo em instantes.', 503); }
  if (!r?.ok) throw new ErroMidia(r?.motivo ?? 'Envio não autorizado.', r?.status ?? 503);
}
/** Devolve o espaço de um envio que não vingou. Se falhar, a reserva vence sozinha em 7 dias. */
export const liberar = (env, chave) => env.GUARDA?.liberar(env.MIDIA_PROJETO, chave).catch(() => {});

/** O conteúdo precisa ser do tipo declarado: a extensão e o navegador podem mentir. */
export function conteudoConfere(bytes, tipo) {
  const ascii = String.fromCharCode(...bytes.slice(0, 64));
  const hex = [...bytes.slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (tipo === 'image/jpeg') return hex.startsWith('ffd8ff');
  if (tipo === 'image/png') return hex === '89504e47';
  if (tipo === 'image/gif') return ascii.startsWith('GIF8');
  if (tipo === 'image/webp') return ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP';
  if (tipo === 'image/avif') return ascii.slice(4, 8) === 'ftyp';
  if (tipo === 'image/svg+xml') return /^[\s\ufeff\u00ef\u00bb\u00bf]*</.test(ascii);
  if (tipo === 'image/x-icon') return hex === '00000100';
  if (/^video\/(mp4|quicktime|x-m4v)$/.test(tipo)) return ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(ascii.slice(4, 8));
  if (/^video\/(webm|x-matroska)$/.test(tipo)) return hex === '1a45dfa3';
  if (tipo.startsWith('font/')) return ascii.startsWith('wOF');
  return false;
}

function lerFaixa(cabecalho) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(cabecalho ?? '');
  if (!m || (!m[1] && !m[2])) return undefined; // várias faixas ou formato estranho: arquivo inteiro
  if (!m[1]) return { suffix: Number(m[2]) };
  if (m[2] && Number(m[2]) < Number(m[1])) return undefined;
  return m[2] ? { offset: Number(m[1]), length: Number(m[2]) - Number(m[1]) + 1 } : { offset: Number(m[1]) };
}

async function entregar(request, env, chave) {
  const bucket = balde(env);
  const faixa = request.method === 'GET' ? lerFaixa(request.headers.get('range')) : undefined;
  // If-Range com versão diferente pede o arquivo inteiro. Data não serve: a cópia tem outra data.
  const seFaixa = request.headers.get('if-range');
  let objeto;
  try {
    const parcial = faixa && (!seFaixa || (await bucket.head(chave))?.httpEtag === seFaixa);
    objeto = request.method === 'HEAD' ? await bucket.head(chave) : await bucket.get(chave, parcial ? { range: faixa } : {});
  } catch (erro) {
    const inteiro = faixa ? await bucket.head(chave) : null;
    if (inteiro) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${inteiro.size}` } });
    throw erro;
  }
  if (!objeto) return new Response('Arquivo não encontrado', { status: 404, headers: { 'cache-control': 'no-store' } });
  const h = new Headers();
  const tipo = objeto.httpMetadata?.contentType || 'application/octet-stream';
  h.set('content-type', TIPO_SEGURO.test(tipo) ? tipo : 'application/octet-stream');
  if (!TIPO_SEGURO.test(tipo)) h.set('content-disposition', 'attachment');
  h.set('etag', objeto.httpEtag);
  h.set('accept-ranges', 'bytes');
  // Cada envio ganha nome novo, então o navegador pode guardar por um ano.
  h.set('cache-control', 'public, max-age=31536000, immutable');
  h.set('x-content-type-options', 'nosniff');
  h.set('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox"); // SVG não executa script
  if (request.headers.get('if-none-match')?.split(',').some((e) => e.trim().replace(/^W\//, '') === objeto.httpEtag)) {
    await objeto.body?.cancel(); return new Response(null, { status: 304, headers: h });
  }
  if (request.method === 'HEAD') { h.set('content-length', String(objeto.size)); return new Response(null, { headers: h }); }
  if (faixa && objeto.range && (!seFaixa || seFaixa === objeto.httpEtag)) {
    const inicio = objeto.range.suffix !== undefined ? Math.max(0, objeto.size - objeto.range.suffix) : objeto.range.offset ?? 0;
    const tamanho = objeto.range.suffix !== undefined ? objeto.size - inicio : Math.min(objeto.range.length ?? Infinity, objeto.size - inicio);
    if (tamanho <= 0) { await objeto.body?.cancel(); return new Response(null, { status: 416, headers: { 'content-range': `bytes */${objeto.size}` } }); }
    h.set('content-range', `bytes ${inicio}-${inicio + tamanho - 1}/${objeto.size}`);
    h.set('content-length', String(tamanho));
    return new Response(objeto.body, { status: 206, headers: h });
  }
  h.set('content-length', String(objeto.size));
  return new Response(objeto.body, { headers: h });
}

async function receber(request, env, url) {
  const bucket = balde(env);
  const t = await conferir(env, request.headers.get('authorization')?.replace(/^Bearer /, ''), 'envio');
  if (request.method === 'PUT') {
    const parte = Number(url.searchParams.get('parte'));
    const tamanho = Number(request.headers.get('content-length') ?? NaN);
    if (!Number.isInteger(parte) || parte < 1 || parte > Math.ceil(t.max / PARTE) || tamanho > PARTE) throw new ErroMidia('Parte inválida.');
    const corpo = await request.arrayBuffer();
    if (!corpo.byteLength || corpo.byteLength > PARTE) throw new ErroMidia('Parte inválida.');
    const enviada = await bucket.resumeMultipartUpload(t.chave, url.searchParams.get('envio')).uploadPart(parte, corpo);
    return json({ partNumber: enviada.partNumber, etag: enviada.etag });
  }
  if (request.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);
  const pedido = await request.json().catch(() => null);
  if (pedido?.acao === 'iniciar') {
    const tipo = String(pedido.tipo ?? '').toLowerCase().split(';')[0], tamanho = Number(pedido.tamanho);
    if (!tipoAceito(tipo, t.tipos)) throw new ErroMidia('Esse formato não é aceito.', 415);
    if (!(tamanho > 0) || tamanho > t.max) throw new ErroMidia(`Arquivo maior que o limite de ${Math.floor(t.max / MB)} MB.`, 413);
    if (await bucket.head(t.chave)) throw new ErroMidia('Já existe um arquivo com esse nome.', 409);
    await reservar(env, t.chave, tamanho);
    const envio = await bucket.createMultipartUpload(t.chave, { httpMetadata: { contentType: tipo } });
    return json({ envio: envio.uploadId, parte: PARTE });
  }
  if (pedido?.acao === 'cancelar') { await bucket.resumeMultipartUpload(t.chave, pedido.envio).abort(); await liberar(env, t.chave); return json({ ok: true }); }
  if (pedido?.acao !== 'concluir' || !Array.isArray(pedido.partes)) throw new ErroMidia('Pedido inválido.');
  const objeto = await bucket.resumeMultipartUpload(t.chave, pedido.envio).complete(pedido.partes.map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) })));
  const inicio = await bucket.get(t.chave, { range: { offset: 0, length: 64 } });
  const tipo = inicio.httpMetadata?.contentType ?? '';
  if (objeto.size > t.max || !conteudoConfere(new Uint8Array(await inicio.arrayBuffer()), tipo)) {
    await bucket.delete(t.chave); // só o arquivo recusado, que acabou de chegar
    await liberar(env, t.chave);
    throw new ErroMidia('O conteúdo do arquivo não corresponde ao formato.', 415);
  }
  const blob = { url: enderecoDe(env, t.chave), downloadUrl: enderecoDe(env, t.chave), pathname: t.chave, contentType: tipo, size: objeto.size };
  return json({ blob, recibo: t.avisar ? await assinar(env, { uso: 'recibo', ate: Date.now() + 5 * 60_000, blob, dados: t.dados ?? null }) : null });
}

/** Devolve null quando o endereço não é de mídia; nesse caso quem responde é o site. */
export async function atenderMidia(request, env) {
  globalThis.MIDIA_ENV = env; // usado por blob.mjs, que roda dentro do site
  const url = new URL(request.url);
  const envio = url.pathname === '/midia-envio';
  if (!envio && !url.pathname.startsWith('/midia/')) return null;
  try {
    if (envio) return await receber(request, env, url);
    if (!['GET', 'HEAD'].includes(request.method)) return json({ error: 'Método não permitido.' }, 405);
    let chave; try { chave = decodeURIComponent(url.pathname.slice(7)); } catch { throw new ErroMidia('Nome de arquivo inválido.'); }
    return await entregar(request, env, validarChave(chave));
  } catch (erro) {
    if (!(erro instanceof ErroMidia)) console.error('midia', erro);
    return json({ error: erro instanceof ErroMidia ? erro.message : 'Falha no armazenamento de mídia.' }, erro instanceof ErroMidia ? erro.status : 500);
  }
}

const BLOB = /https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\//g;
/** Troca o endereço do Vercel Blob pelo do R2 em texto ou objeto lido do banco. Só age com o R2 ativo. */
export function traduzirMidia(valor) {
  // MIDIA_ENDERECO só existe depois da ativação do R2 (ver docs/r2/README.md).
  const endereco = globalThis.MIDIA_ENV?.MIDIA_ENDERECO || (typeof process === 'undefined' ? '' : process.env.MIDIA_ENDERECO);
  if (!endereco || valor == null) return valor;
  const base = `${endereco}/`;
  return typeof valor === 'string' ? valor.replace(BLOB, base) : JSON.parse(JSON.stringify(valor).replace(BLOB, base));
}
/**
 * O inverso, para gravar. Até a virada o site da Vercel lê o mesmo banco e não conhece /midia/,
 * então o endereço original volta. MIDIA_ORIGEM só existe nesse período.
 */
export function guardarMidia(valor) {
  const origem = globalThis.MIDIA_ENV?.MIDIA_ORIGEM;
  if (!origem || valor == null) return valor;
  const voltar = (t) => t.replace(/(?<![\w./-])\/midia\//g, `${origem}/`);
  return typeof valor === 'string' ? voltar(valor) : JSON.parse(voltar(JSON.stringify(valor)));
}
