// Quem emitiu o documento (pedido do Beto, 05/12/2026): todo PDF do Par leva o nome de quem o gerou, para ficar rastreável.
// O nome vem do usuário logado (par_user, guardado pela tela de login). O Excel não leva.
const esc = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function lerUsuario(armazens) {
  for (const a of armazens) {
    try {
      const bruto = a && a.getItem('par_user')
      if (bruto) { const u = JSON.parse(bruto); if (u && u.nome) return u }
    } catch { /* guardado inválido: tenta o próximo */ }
  }
  return null
}

/** Nome do usuário logado; vazio se não houver. `armazens` existe para teste. */
export function nomeEmissor(armazens = [typeof localStorage !== 'undefined' ? localStorage : null, typeof sessionStorage !== 'undefined' ? sessionStorage : null]) {
  const u = lerUsuario(armazens)
  return u ? String(u.nome) : ''
}

/** Texto "Emitido por Fulano". Sem usuário identificado, diz isso em vez de omitir. */
export const textoEmissor = (nome = nomeEmissor()) => `Emitido por ${nome || 'usuário não identificado'}`

/**
 * Coloca o nome de quem emitiu em todas as páginas de um documento HTML que vai para impressão ou PDF (canto inferior direito,
 * posição fixa: repete em cada folha). Serve para os PDFs que montam o próprio HTML.
 */
export function comEmissor(html, nome = nomeEmissor()) {
  const marca = `<div class="emissor-par" style="position:fixed;right:8mm;bottom:3mm;font:8px Arial,Helvetica,sans-serif;color:#66667A;background:#fff;padding:0 3px">${esc(textoEmissor(nome))}</div>`
  const i = html.lastIndexOf('</body>')
  return i === -1 ? html + marca : html.slice(0, i) + marca + html.slice(i)
}
