// Mesmas funções de @vercel/blob e @vercel/blob/client (lado do servidor) sobre
// o R2. Só o build do Cloudflare troca a biblioteca por este arquivo.
// Cópia de tavola/docs/r2/modelo. Não editar no projeto.
import { ErroMidia, assinar, balde, conferir, conteudoConfere, enderecoDe, liberar, reservar, tipoAceito, validarChave } from './midia.mjs';

const env = () => globalThis.MIDIA_ENV;
const comSufixo = (nome) => nome.replace(/(\.[^./]+)?$/, (ext) => `-${crypto.randomUUID().replaceAll('-', '').slice(0, 20)}${ext}`);

export async function put(pathname, corpo, opcoes = {}) {
  const bucket = balde(env());
  const chave = validarChave(opcoes.addRandomSuffix ? comSufixo(pathname) : pathname);
  const tipo = (opcoes.contentType || corpo?.type || '').toLowerCase().split(';')[0];
  const bytes = new Uint8Array(await new Response(corpo).arrayBuffer());
  if (!tipoAceito(tipo) || !conteudoConfere(bytes, tipo)) throw new ErroMidia('Esse formato não é aceito.', 415);
  await reservar(env(), chave, bytes.byteLength);
  const gravado = await bucket.put(chave, bytes, { httpMetadata: { contentType: tipo }, ...(opcoes.allowOverwrite ? {} : { onlyIf: { etagDoesNotMatch: '*' } }) });
  if (!gravado) await liberar(env(), chave);
  if (!gravado) throw new ErroMidia('Já existe um arquivo com esse nome.', 409);
  return { url: enderecoDe(env(), chave), downloadUrl: enderecoDe(env(), chave), pathname: chave, contentType: tipo };
}

export async function list({ prefix, cursor, limit } = {}) {
  const pagina = await balde(env()).list({ prefix, cursor, limit: Math.min(limit ?? 1000, 1000) });
  return {
    blobs: pagina.objects.map((o) => ({ url: enderecoDe(env(), o.key), downloadUrl: enderecoDe(env(), o.key), pathname: o.key, size: o.size, uploadedAt: new Date(o.uploaded) })),
    hasMore: pagina.truncated,
    cursor: pagina.truncated ? pagina.cursor : undefined,
  };
}

export async function generateClientTokenFromReadWriteToken({ pathname, allowedContentTypes, maximumSizeInBytes, validUntil, addRandomSuffix, tokenPayload, avisar }) {
  balde(env());
  const chave = validarChave(addRandomSuffix ? comSufixo(pathname) : pathname);
  return assinar(env(), { uso: 'envio', chave, tipos: allowedContentTypes ?? [], max: Math.min(maximumSizeInBytes ?? 100 * 1024 * 1024, 300 * 1024 * 1024), ate: Math.max(validUntil ?? 0, Date.now() + 30 * 60_000), dados: tokenPayload ?? null, avisar: Boolean(avisar) });
}

export async function handleUpload({ body, onBeforeGenerateToken, onUploadCompleted }) {
  if (body?.type === 'blob.generate-client-token') {
    const { pathname, clientPayload, multipart } = body.payload;
    const regras = await onBeforeGenerateToken(pathname, clientPayload ?? null, Boolean(multipart));
    const clientToken = await generateClientTokenFromReadWriteToken({ ...regras, pathname, tokenPayload: regras.tokenPayload ?? clientPayload, avisar: Boolean(onUploadCompleted) });
    return { type: 'blob.generate-client-token', clientToken };
  }
  if (body?.type === 'blob.upload-completed') {
    const recibo = await conferir(env(), body.payload?.recibo, 'recibo');
    await onUploadCompleted?.({ blob: recibo.blob, tokenPayload: recibo.dados });
    return { type: 'blob.upload-completed', response: 'ok' };
  }
  throw new ErroMidia('Pedido de envio inválido.');
}

// Os componentes do painel também são montados no servidor e procuram upload() aqui.
export { upload } from './blob-cliente.mjs';
