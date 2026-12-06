import { CSS_IMPRESSAO, faixaImpressao, rodapeImpressao } from './impressaoPar.js'
import { textoEmissor } from './emissor.js'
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

const brl = (n) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n)

/** Soma das colunas marcadas com `soma: true` (valor numérico de `valorSoma`, senão `valor`, senão o campo). Coluna sem soma fica null. */
export function somarColunas(cols, linhas) {
  return cols.map((c) => {
    if (!c.soma) return null
    const f = c.valorSoma || c.valor
    return linhas.reduce((t, l) => { const v = Number(f ? f(l) : l[c.chave]); return Number.isFinite(v) ? t + v : t }, 0)
  })
}
/** Texto da soma de uma coluna: `formatarSoma` da coluna, senão reais. */
export const textoDaSoma = (c, n) => (c.formatarSoma ? c.formatarSoma(n) : brl(n))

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
    grupos: agruparLinhas(linhas, getGrupo).map((g) => ({ titulo: g.titulo, linhas: g.linhas.map((l) => cols.map((c) => texto(c, l))), somas: somarColunas(cols, g.linhas), numeros: g.linhas.map((l) => cols.map((c) => { if (!c.soma) return null; const f = c.valorSoma || c.valor; const v = Number(f ? f(l) : l[c.chave]); return Number.isFinite(v) ? v : null })) })),
    totais: somarColunas(cols, linhas),
  }
}

/** Texto que começa com = + - @ virava fórmula no Excel: ganha apóstrofo (mesmo cuidado de Mudanças de data). */
export function neutralizarFormula(v) {
  if (typeof v !== 'string') return v
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
}

const esc = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Tabela HTML (cabeçalho, grupos, linhas e total) de uma exportação preparada. Devolve { html, total } (total = quantidade de linhas). */
function tabelaHtml(preparado, agruparPor) {
  const { cabecalho, colunas, grupos, totais } = preparado
  const temSoma = (somas) => (somas || []).some((v) => v !== null && v !== undefined)
  const primeira = (somas) => (somas || []).findIndex((v) => v !== null && v !== undefined)
  // Linha de soma: o texto ocupa as colunas até a primeira coluna somada; as demais mostram a soma ou ficam vazias.
  const celulasDeSoma = (somas, rotulo, classeRotulo) => {
    const k = primeira(somas)
    const resto = somas.slice(k).map((v, j) => `<td${alinha(colunas[k + j])}>${v === null || v === undefined ? '' : esc(textoDaSoma(colunas[k + j], v))}</td>`).join('')
    return `<td${classeRotulo || ''}${k > 1 ? ` colspan="${k}"` : ''}>${rotulo}</td>${resto}`
  }
  const alinha = (c) => (c.alinhar === 'right' ? ' class="n"' : c.alinhar === 'center' ? ' class="c"' : '')
  const cab = `<tr>${cabecalho.map((h, i) => `<th${alinha(colunas[i])}>${esc(h)}</th>`).join('')}</tr>`
  const corpo = grupos.map((g) => {
    const rotulo = `${esc(agruparPor || '')}: ${esc(g.titulo)} (${g.linhas.length})`
    // Grupo com um item só não tem o que somar; com mais de um, a soma vem na própria linha do grupo.
    const t = !g.titulo ? '' : (g.linhas.length > 1 && temSoma(g.somas) && primeira(g.somas) > 0)
      ? `<tr class="g">${celulasDeSoma(g.somas, rotulo)}</tr>`
      : `<tr class="g"><td colspan="${cabecalho.length}">${rotulo}</td></tr>`
    const ls = g.linhas.map((l) => `<tr>${l.map((v, i) => `<td${alinha(colunas[i])}>${esc(v)}</td>`).join('')}</tr>`).join('')
    return t + ls
  }).join('')
  const total = grupos.reduce((s, g) => s + g.linhas.length, 0)
  const rodapeSoma = total > 1 && temSoma(totais) && primeira(totais) > 0 ? `<tfoot><tr>${celulasDeSoma(totais, 'Total geral')}</tr></tfoot>` : ''
  return { html: `<table><thead>${cab}</thead><tbody>${corpo}</tbody>${rodapeSoma}</table>`, total }
}

/** HTML do relatório para imprimir ou salvar em PDF, no padrão da identidade da Jota Barros (faixa índigo, Arial). */
// Cartões de indicadores no topo do PDF, na horizontal, como na tela (pedido do Beto, 05 e 06/12/2026). tom: critico | atencao | ok.
const CSS_CARTOES = '.cards{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 10px}.card{flex:1;min-width:90px;border:1px solid #BFBFBF;border-radius:6px;padding:6px 8px;background:#F1EFF6}.card .r{font-size:7.5px;font-weight:700;color:#66667A;text-transform:uppercase}.card .v{font-size:16px;font-weight:800;line-height:1.2}.card .s{font-size:8px;color:#66667A}'
export function faixaDeCartoes(cartoes) {
  const lista = (cartoes || []).filter((c) => c && c.rotulo)
  if (!lista.length) return ''
  const cor = { critico: '#A4262C', atencao: '#8A5A00', ok: '#2F7D4F' }
  return `<div class="cards">${lista.map((c) => `<div class="card"><div class="r">${esc(c.rotulo)}</div><div class="v" style="color:${cor[c.tom] || '#1E1B2B'}">${esc(c.valor)}</div>${c.sub ? `<div class="s">${esc(c.sub)}</div>` : ''}</div>`).join('')}</div>`
}

export function htmlRelatorio({ titulo, subtitulo, preparado, agruparPor, emitidoEm, carimbo = '', emitidoPor = textoEmissor(), cartoes = [] }) {
  const { html: tabela, total } = tabelaHtml(preparado, agruparPor)
  const sub = `${subtitulo || ''} · ${total} registros${agruparPor ? ` · agrupado por ${String(agruparPor).toLowerCase()}` : ''}`
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(titulo)}${carimbo ? ` ${esc(carimbo)}` : ''}</title><style>${CSS_IMPRESSAO}${CSS_CARTOES}</style></head><body>${faixaImpressao(titulo, sub)}<div class="corpo">
    ${faixaDeCartoes(cartoes)}${tabela}
    ${rodapeImpressao(titulo, emitidoEm, emitidoPor)}</div>
    <script>window.onload=function(){window.print()}<\/script></body></html>`
}

/**
 * Um PDF com várias seções (relatório da semana). secoes: [{ titulo, preparado, agruparPor }]. Seção sem linhas entra como
 * "Nada a informar" (decisão do Beto, 05/12/2026): quem lê vê que o grupo foi conferido e está limpo.
 */
export function htmlRelatorioSecoes({ titulo, subtitulo, secoes, cartoes = [], emitidoEm, carimbo = '', emitidoPor = textoEmissor() }) {
  const blocos = secoes.map((s) => {
    const { html, total } = tabelaHtml(s.preparado, s.agruparPor)
    const info = total ? `${total} registro(s)${s.agruparPor ? ` · agrupado por ${String(s.agruparPor).toLowerCase()}` : ''}` : ''
    return `<h2 class="sec">${esc(s.titulo)}${info ? ` <span>${esc(info)}</span>` : ''}</h2>${total ? html : '<p class="nada">Nada a informar.</p>'}`
  }).join('')
  // Cartões de indicadores no topo, na horizontal, como na tela (pedido do Beto, 05/12/2026). tom: critico | atencao | ok.
  const cor = { critico: '#A4262C', atencao: '#8A5A00', ok: '#2F7D4F' }
  const faixaCartoes = cartoes.length ? `<div class="cards">${cartoes.map((c) => `<div class="card"><div class="r">${esc(c.rotulo)}</div><div class="v" style="color:${cor[c.tom] || '#1E1B2B'}">${esc(c.valor)}</div>${c.sub ? `<div class="s">${esc(c.sub)}</div>` : ''}</div>`).join('')}</div>` : ''
  const css = `${CSS_IMPRESSAO}.cards{display:flex;gap:8px;margin:0 0 10px}.card{flex:1;border:1px solid #BFBFBF;border-radius:6px;padding:6px 8px;background:#F1EFF6}.card .r{font-size:7.5px;font-weight:700;color:#66667A;text-transform:uppercase}.card .v{font-size:20px;font-weight:800;line-height:1.2}.card .s{font-size:8px;color:#66667A}h2.sec{font-size:12px;color:#2A1C47;margin:14px 0 5px;border-bottom:2px solid #DCD7EA;padding-bottom:3px;page-break-after:avoid}h2.sec span{font-size:9px;color:#66667A;font-weight:400}p.nada{margin:4px 0 8px;color:#66667A;font-size:10px}`
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(titulo)}${carimbo ? ` ${esc(carimbo)}` : ''}</title><style>${css}</style></head><body>${faixaImpressao(titulo, subtitulo || '')}<div class="corpo">
    ${faixaCartoes}${blocos}
    ${rodapeImpressao(titulo, emitidoEm, emitidoPor)}</div>
    <script>window.onload=function(){window.print()}<\/script></body></html>`
}
