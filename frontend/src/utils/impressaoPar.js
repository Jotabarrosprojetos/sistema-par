// Peças das impressões em janela do navegador (tabelas "PDF" das telas), na identidade da Jota Barros: faixa índigo com título e a logo
// em quadro branco, tabela com cabeçalho índigo e linhas em lilás névoa, rodapé com filete prata. Mesmas cores do módulo de PDF do servidor
// (backend/src/utils/pdfIdentidade.js). A logo é public/logo-jb.png (471 x 483 px: vale até cerca de 4 cm de altura).
const esc = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export const CSS_IMPRESSAO = `
  body{font-family:Arial,Helvetica,sans-serif;font-size:9px;margin:0;color:#1E1B2B}
  table,th,td{font-family:Arial,Helvetica,sans-serif;font-size:9px}
  *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .faixa{background:#2A1C47;color:#fff;padding:10px 16px;display:flex;align-items:center;justify-content:space-between;border-bottom:3px solid #BFBFBF}
  .faixa h1{font-size:16px;margin:0;color:#fff}.faixa p{margin:3px 0 0;color:#DCD7EA;font-size:9px}
  .faixa .logo{background:#fff;border-radius:5px;padding:3px;display:flex}.faixa .logo img{height:38px;width:auto}
  .corpo{padding:12px 16px}
  table{border-collapse:collapse;width:100%}th,td{border:1px solid #BFBFBF;padding:3px 4px;text-align:left}
  th{background:#2A1C47;color:#fff}tbody tr:nth-child(even) td{background:#F1EFF6}
  td.n,th.n{text-align:right;white-space:nowrap}td.c,th.c{text-align:center}
  tr.g td{background:#DCD7EA!important;color:#2A1C47;font-weight:700}
  tfoot{display:table-row-group}
  tfoot td{font-weight:700;background:#DCD7EA;color:#2A1C47}
  .rodape{margin-top:10px;padding-top:5px;border-top:1px solid #BFBFBF;color:#66667A;font-size:8px}
  .rodape b{color:#2A1C47}
  @page{size:A4 landscape;margin:8mm}`

/** Faixa do topo: título e subtítulo à esquerda, logo à direita. */
export function faixaImpressao(titulo, subtitulo = '') {
  const origem = typeof window !== 'undefined' && window.location ? window.location.origin : ''
  return `<div class="faixa"><div><h1>${esc(titulo)}</h1>${subtitulo ? `<p>${esc(subtitulo)}</p>` : ''}</div><div class="logo"><img src="${origem}/logo-jb.png" alt="Jota Barros"></div></div>`
}

/** Rodapé do documento impresso. */
export function rodapeImpressao(documento, emitidoEm, emitidoPor = '') {
  return `<div class="rodape"><b>JOTA BARROS PROJETOS E ASSESSORIA</b> · ${esc(documento)} · emitido em ${esc(emitidoEm || '')}${emitidoPor ? ` · ${esc(emitidoPor)}` : ''}</div>`
}
