// Lógica pura do kit de tabelas do Par (ordenar, agrupar, preparar exportação). Sem React, testável com node --test.
// Padrão pedido pelo Beto em 02/12/2026: vale para todas as tabelas do Par.

const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' })

const vazio = (v) => v === null || v === undefined || v === ''

/** Valor usado para ordenar uma coluna: `valorOrdem`, senão `valor`, senão o campo da linha. */
export function valorDaColuna(coluna, linha) {
  const f = coluna.valorOrdem || coluna.valor
  const v = f ? f(linha) : linha[coluna.chave]
  return v === undefined ? null : v
}

function comparar(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return collator.compare(String(a), String(b))
}

/** criterios: [{ chave, dir: 'asc' | 'desc' }], o primeiro é o principal. Não altera a lista recebida. Vazio fica no fim. */
export function ordenarLinhas(linhas, criterios, colunas) {
  if (!criterios || criterios.length === 0) return linhas
  const porChave = Object.fromEntries(colunas.map((c) => [c.chave, c]))
  const ativos = criterios.filter((c) => porChave[c.chave])
  if (ativos.length === 0) return linhas
  return linhas
    .map((l, i) => ({ l, i }))
    .sort((x, y) => {
      for (const c of ativos) {
        const col = porChave[c.chave]
        const vx = valorDaColuna(col, x.l)
        const vy = valorDaColuna(col, y.l)
        if (vazio(vx) && vazio(vy)) continue
        if (vazio(vx)) return 1
        if (vazio(vy)) return -1
        const r = comparar(vx, vy)
        if (r !== 0) return c.dir === 'desc' ? -r : r
      }
      return x.i - y.i
    })
    .map((o) => o.l)
}

/**
 * Clique no título. Sem `acrescentar`: a coluna vira o único critério (alterna asc, desc, sem ordem).
 * Com `acrescentar` (Shift+clique): entra como critério seguinte, ou alterna se já estiver na lista.
 */
export function alternarCriterio(criterios, chave, acrescentar = false) {
  const atual = criterios.find((c) => c.chave === chave)
  const proxima = !atual ? 'asc' : atual.dir === 'asc' ? 'desc' : null
  if (!acrescentar) return proxima ? [{ chave, dir: proxima }] : []
  if (!atual) return [...criterios, { chave, dir: 'asc' }]
  if (proxima) return criterios.map((c) => (c.chave === chave ? { chave, dir: proxima } : c))
  return criterios.filter((c) => c.chave !== chave)
}

/** Agrupa em ordem alfabética de grupo, mantendo a ordem das linhas dentro de cada um. Sem função: um grupo só, sem título. */
export function agruparLinhas(linhas, getGrupo) {
  if (!getGrupo) return [{ titulo: null, linhas }]
  const mapa = new Map()
  for (const l of linhas) {
    const t = String(getGrupo(l) ?? '').trim() || 'Sem informação'
    if (!mapa.has(t)) mapa.set(t, [])
    mapa.get(t).push(l)
  }
  return [...mapa.entries()].sort((a, b) => collator.compare(a[0], b[0])).map(([titulo, ls]) => ({ titulo, linhas: ls }))
}

/**
 * Prepara o que vai para o Excel e o PDF: colunas visíveis na ordem da tela, texto puro (colunas de ação ficam de fora).
 * Devolve { cabecalho, colunas, grupos: [{ titulo, linhas: [[...]] }] }.
 */
export function prepararExportacao({ linhas, colunas, getGrupo }) {
  const cols = colunas.filter((c) => !c.semExportar)
  const texto = (c, l) => {
    const f = c.exportar || c.valor
    const v = f ? f(l) : l[c.chave]
    return v === null || v === undefined ? '' : v
  }
  return {
    cabecalho: cols.map((c) => c.titulo),
    colunas: cols,
    grupos: agruparLinhas(linhas, getGrupo).map((g) => ({ titulo: g.titulo, linhas: g.linhas.map((l) => cols.map((c) => texto(c, l))) })),
  }
}

/** Texto que começa com = + - @ virava fórmula no Excel: ganha apóstrofo (mesmo cuidado de Mudanças de data). */
export function neutralizarFormula(v) {
  if (typeof v !== 'string') return v
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
}

const esc = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** HTML do relatório para imprimir ou salvar em PDF, no padrão da identidade da Jota Barros (faixa índigo, Arial). */
export function htmlRelatorio({ titulo, subtitulo, preparado, agruparPor, emitidoEm }) {
  const { cabecalho, colunas, grupos } = preparado
  const alinha = (c) => (c.alinhar === 'right' ? ' class="n"' : c.alinhar === 'center' ? ' class="c"' : '')
  const cab = `<tr>${cabecalho.map((h, i) => `<th${alinha(colunas[i])}>${esc(h)}</th>`).join('')}</tr>`
  const corpo = grupos.map((g) => {
    const t = g.titulo ? `<tr class="g"><td colspan="${cabecalho.length}">${esc(agruparPor || '')}: ${esc(g.titulo)} (${g.linhas.length})</td></tr>` : ''
    const ls = g.linhas.map((l) => `<tr>${l.map((v, i) => `<td${alinha(colunas[i])}>${esc(v)}</td>`).join('')}</tr>`).join('')
    return t + ls
  }).join('')
  const total = grupos.reduce((s, g) => s + g.linhas.length, 0)
  return `<html><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>
    body{font-family:Arial,Helvetica,sans-serif;font-size:9px;margin:0;color:#0F172A}
    .faixa{background:#2A1C47;height:10px}.corpo{padding:14px 16px}
    h1{font-size:15px;margin:0 0 4px;color:#2A1C47}p{margin:0 0 8px;color:#475569;font-size:9px}
    table{border-collapse:collapse;width:100%}th,td{border:1px solid #CBD5E1;padding:3px 4px;text-align:left}
    th{background:#F1F5F9}td.n,th.n{text-align:right;white-space:nowrap}td.c,th.c{text-align:center}
    tr.g td{background:#E7E3F2;color:#2A1C47;font-weight:700}@page{size:A4 landscape;margin:8mm}
    .rodape{margin-top:8px;color:#64748B;font-size:8px}</style></head><body><div class="faixa"></div><div class="corpo">
    <h1>${esc(titulo)}</h1><p>${esc(subtitulo || '')} · ${total} registros${agruparPor ? ` · agrupado por ${esc(agruparPor.toLowerCase())}` : ''}</p>
    <table><thead>${cab}</thead><tbody>${corpo}</tbody></table>
    <div class="rodape">Jota Barros Projetos · Par · emitido em ${esc(emitidoEm || '')}</div></div>
    <script>window.onload=function(){window.print()}<\/script></body></html>`
}
