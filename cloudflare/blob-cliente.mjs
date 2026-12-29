// Mesma função upload() de @vercel/blob/client, enviando para o R2 em partes.
// Cópia de tavola/docs/r2/modelo. Não editar no projeto.
async function ler(resposta) {
  const corpo = await resposta.json().catch(() => null);
  if (!resposta.ok) throw new Error(corpo?.error || 'Não foi possível enviar o arquivo.');
  return corpo;
}
function mandarParte(url, token, pedaco, aoAndar, sinal) {
  return new Promise((ok, falha) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => aoAndar(e.loaded);
    xhr.onload = () => { let c = null; try { c = JSON.parse(xhr.responseText); } catch { /* tratado abaixo */ } if (xhr.status === 200 && c) ok(c); else falha(Object.assign(new Error(c?.error || 'Falha no envio.'), { definitivo: xhr.status >= 400 && xhr.status < 500 })); };
    xhr.onerror = () => falha(new Error('A conexão caiu durante o envio.'));
    xhr.onabort = () => falha(Object.assign(new Error('Envio cancelado.'), { definitivo: true }));
    sinal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(pedaco);
  });
}
export async function enviarComToken(token, arquivo, { contentType, onUploadProgress, abortSignal } = {}) {
  const chamar = (corpo) => fetch('/midia-envio', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(corpo) }).then(ler);
  const { envio, parte } = await chamar({ acao: 'iniciar', tipo: contentType || arquivo.type, tamanho: arquivo.size });
  try {
    const partes = [];
    for (let n = 1, inicio = 0; inicio < arquivo.size; n += 1, inicio += parte) {
      const pedaco = arquivo.slice(inicio, inicio + parte);
      for (let tentativa = 1; ; tentativa += 1) {
        try {
          partes.push(await mandarParte(`/midia-envio?parte=${n}&envio=${encodeURIComponent(envio)}`, token, pedaco, (feito) => onUploadProgress?.({ loaded: inicio + feito, total: arquivo.size, percentage: Math.round(((inicio + feito) / arquivo.size) * 10000) / 100 }), abortSignal));
          break;
        } catch (erro) { if (erro.definitivo || tentativa === 3) throw erro; await new Promise((r) => setTimeout(r, 800 * tentativa)); }
      }
    }
    return await chamar({ acao: 'concluir', envio, partes });
  } catch (erro) { chamar({ acao: 'cancelar', envio }).catch(() => {}); throw erro; }
}
export async function upload(pathname, arquivo, { handleUploadUrl, clientPayload, multipart, contentType, headers, onUploadProgress, abortSignal }) {
  const pedir = (corpo) => fetch(handleUploadUrl, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(corpo), signal: abortSignal }).then(ler);
  const { clientToken } = await pedir({ type: 'blob.generate-client-token', payload: { pathname, clientPayload: clientPayload ?? null, multipart: Boolean(multipart) } });
  const { blob, recibo } = await enviarComToken(clientToken, arquivo, { contentType, onUploadProgress, abortSignal });
  if (recibo) await pedir({ type: 'blob.upload-completed', payload: { recibo } });
  return blob;
}
