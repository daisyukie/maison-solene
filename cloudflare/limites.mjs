// Freio de tentativas por visitante, antes de o site gastar CPU ou banco.
// Usa o Rate Limiting do próprio Workers, gratuito e sem armazenamento.
// Cópia de tavola/docs/r2/modelo. Não editar no projeto.
/** regras: [método, expressão do caminho, nome do limite no wrangler, cabeçalho exigido?] */
export async function limitar(request, env, regras) {
  const { pathname } = new URL(request.url);
  for (const [metodo, caminho, limite, cabecalho] of regras) {
    if ((metodo !== '*' && request.method !== metodo) || !caminho.test(pathname)) continue;
    if (cabecalho && !request.headers.has(cabecalho)) continue;
    // cf-connecting-ip é escrito pela Cloudflare: o visitante não consegue trocar.
    const resultado = await env[limite]?.limit({ key: `${limite}:${request.headers.get('cf-connecting-ip') ?? 'sem-ip'}` });
    if (resultado && !resultado.success) {
      return Response.json({ error: 'Muitas tentativas. Aguarde um minuto e tente novamente.' }, { status: 429, headers: { 'retry-after': '60', 'cache-control': 'no-store' } });
    }
  }
  return null;
}
