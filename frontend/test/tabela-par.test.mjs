import test from 'node:test'
import assert from 'node:assert/strict'
import { ordenarLinhas, alternarCriterio, agruparLinhas, prepararExportacao, neutralizarFormula, htmlRelatorio } from '../src/utils/tabelaPar.js'

const colunas = [
  { chave: 'nome', titulo: 'Projeto' },
  { chave: 'cliente', titulo: 'Cliente' },
  { chave: 'valor', titulo: 'Valor', alinhar: 'right', valor: (l) => l.valor, exportar: (l) => (l.valor == null ? '' : l.valor.toFixed(2).replace('.', ',')) },
  { chave: 'acoes', titulo: 'Ações', semExportar: true },
]
const L = [
  { nome: 'B', cliente: 'Correios', valor: 10 },
  { nome: 'A', cliente: 'Embasa', valor: 100 },
  { nome: 'C', cliente: 'Correios', valor: null },
  { nome: 'D', cliente: 'Embasa', valor: 2 },
]
const nomes = (ls) => ls.map((l) => l.nome).join('')

test('ordena texto e número (2 antes de 10 antes de 100), vazio sempre no fim', () => {
  assert.equal(nomes(ordenarLinhas(L, [{ chave: 'valor', dir: 'asc' }], colunas)), 'DBAC')
  assert.equal(nomes(ordenarLinhas(L, [{ chave: 'valor', dir: 'desc' }], colunas)), 'ABDC')
  assert.equal(nomes(ordenarLinhas(L, [{ chave: 'nome', dir: 'desc' }], colunas)), 'DCBA')
})
test('hierarquia: cliente, depois valor', () => {
  const r = ordenarLinhas(L, [{ chave: 'cliente', dir: 'asc' }, { chave: 'valor', dir: 'desc' }], colunas)
  assert.equal(nomes(r), 'BCAD')
})
test('não altera a lista original e é estável', () => {
  const copia = [...L]
  ordenarLinhas(L, [{ chave: 'cliente', dir: 'asc' }], colunas)
  assert.deepEqual(L, copia)
  assert.equal(nomes(ordenarLinhas(L, [{ chave: 'cliente', dir: 'asc' }], colunas)), 'BCAD')
})
test('clique alterna asc, desc, sem ordem; Shift acrescenta critério', () => {
  let c = alternarCriterio([], 'nome')
  assert.deepEqual(c, [{ chave: 'nome', dir: 'asc' }])
  c = alternarCriterio(c, 'nome'); assert.deepEqual(c, [{ chave: 'nome', dir: 'desc' }])
  c = alternarCriterio(c, 'nome'); assert.deepEqual(c, [])
  c = alternarCriterio([{ chave: 'cliente', dir: 'asc' }], 'valor', true)
  assert.deepEqual(c, [{ chave: 'cliente', dir: 'asc' }, { chave: 'valor', dir: 'asc' }])
  assert.deepEqual(alternarCriterio([{ chave: 'cliente', dir: 'asc' }], 'valor', false), [{ chave: 'valor', dir: 'asc' }])
})
test('agrupa por cliente em ordem alfabética, mantendo a ordem das linhas; sem informação vira grupo', () => {
  const g = agruparLinhas([...L, { nome: 'E', cliente: '', valor: 1 }], (l) => l.cliente)
  assert.deepEqual(g.map((x) => x.titulo), ['Correios', 'Embasa', 'Sem informação'])
  assert.equal(nomes(g[0].linhas), 'BC')
  assert.equal(agruparLinhas(L, null).length, 1)
})
test('exportação: colunas visíveis, ações de fora, texto de exportar', () => {
  const p = prepararExportacao({ linhas: L, colunas, getGrupo: null })
  assert.deepEqual(p.cabecalho, ['Projeto', 'Cliente', 'Valor'])
  assert.deepEqual(p.grupos[0].linhas[0], ['B', 'Correios', '10,00'])
  assert.deepEqual(p.grupos[0].linhas[2], ['C', 'Correios', ''])
})
test('texto que viraria fórmula no Excel ganha apóstrofo; número fica como está', () => {
  assert.equal(neutralizarFormula('=SOMA(A1)'), "'=SOMA(A1)")
  assert.equal(neutralizarFormula('-cmd'), "'-cmd")
  assert.equal(neutralizarFormula('Normal'), 'Normal')
  assert.equal(neutralizarFormula(-5), -5)
})
test('PDF: faixa índigo, título de grupo e texto escapado', () => {
  const p = prepararExportacao({ linhas: [{ nome: '<b>X</b>', cliente: 'Correios', valor: 1 }], colunas, getGrupo: (l) => l.cliente })
  const h = htmlRelatorio({ titulo: 'Planejamento Físico', subtitulo: 'Todos', preparado: p, agruparPor: 'Cliente', emitidoEm: '02/12/2026' })
  assert.match(h, /#2A1C47/)
  assert.match(h, /Cliente: Correios \(1\)/)
  assert.match(h, /&lt;b&gt;X&lt;\/b&gt;/)
  assert.doesNotMatch(h, /<b>X<\/b>/)
})

// ── Somas por grupo e fonte uniforme (pedido do Beto, 03/12/2026) ──
const colSoma = [
  { chave: 'nome', titulo: 'Projeto' },
  { chave: 'cliente', titulo: 'Cliente' },
  { chave: 'valor', titulo: 'Valor', alinhar: 'right', soma: true, valor: (l) => l.valor },
]
const LS = [
  { nome: 'A', cliente: 'Puiarés', valor: 100 },
  { nome: 'B', cliente: 'Puiarés', valor: 50.5 },
  { nome: 'C', cliente: 'Maria', valor: 20 },
]

test('somas: cada grupo e o total geral somam as colunas marcadas', () => {
  const p = prepararExportacao({ linhas: LS, colunas: colSoma, getGrupo: (l) => l.cliente })
  assert.deepEqual(p.grupos.map((g) => g.somas[2]), [20, 150.5])
  assert.deepEqual(p.totais, [null, null, 170.5])
})

test('PDF: grupo com mais de um item mostra a soma na linha do grupo; grupo de um item só não mostra; total geral no rodapé', () => {
  const p = prepararExportacao({ linhas: LS, colunas: colSoma, getGrupo: (l) => l.cliente })
  const html = htmlRelatorio({ titulo: 'T', subtitulo: '', preparado: p, agruparPor: 'Cliente', emitidoEm: '03/12/2026' })
  assert.match(html, /Cliente: Puiarés \(2\)<\/td><td class="n">R\$\s150,50<\/td>/)
  assert.match(html, /<td colspan="3">Cliente: Maria \(1\)<\/td>/)
  assert.match(html, /<tfoot>.*Total geral<\/td><td class="n">R\$\s170,50<\/td>/)
})

test('PDF sem coluna de soma continua como antes; documento com DOCTYPE e fonte única na tabela', () => {
  const p = prepararExportacao({ linhas: LS, colunas, getGrupo: (l) => l.cliente })
  const html = htmlRelatorio({ titulo: 'T', subtitulo: '', preparado: p, agruparPor: 'Cliente', emitidoEm: 'x' })
  assert.ok(html.startsWith('<!DOCTYPE html>'))
  assert.doesNotMatch(html, /<tfoot>/)
  assert.match(html, /table,th,td\{font-family:Arial,Helvetica,sans-serif;font-size:9px\}/)
})

test('impressão: cores de fundo saem no PDF salvo (print-color-adjust exact)', () => {
  const html = htmlRelatorio({ titulo: 'T', subtitulo: '', preparado: prepararExportacao({ linhas: L, colunas, getGrupo: null }), agruparPor: '', emitidoEm: 'x' })
  assert.match(html, /print-color-adjust:exact/)
})

test('Excel: colunas somadas saem como número (numeros), as demais ficam nulas', () => {
  const p = prepararExportacao({ linhas: LS, colunas: colSoma, getGrupo: (l) => l.cliente })
  const g = p.grupos.find((x) => x.titulo === 'Puiarés')
  assert.deepEqual(g.numeros, [[null, null, 100], [null, null, 50.5]])
})

test('PDF padrão: cartões no topo quando a tela manda, sem cartões quando não manda, e texto escapado', () => {
  const p = prepararExportacao({ linhas: [{ a: 'x' }], colunas: [{ chave: 'a', titulo: 'A', valor: (l) => l.a }] })
  const com = htmlRelatorio({ titulo: 'T', subtitulo: '', preparado: p, agruparPor: '', emitidoEm: 'x', emitidoPor: 'y', cartoes: [{ rotulo: 'Aprovados <b>', valor: 63, sub: 'R$ 1,00', tom: 'ok', onClick: () => {} }, null, { valor: 1 }] })
  assert.ok(com.includes('class="cards"'))
  assert.ok(com.includes('Aprovados &lt;b&gt;') && com.includes('>63<') && com.includes('R$ 1,00'))
  assert.strictEqual(com.split('class="card"').length - 1, 1)
  assert.ok(com.indexOf('class="cards"') < com.indexOf('<table'))
  const sem = htmlRelatorio({ titulo: 'T', subtitulo: '', preparado: p, agruparPor: '', emitidoEm: 'x', emitidoPor: 'y' })
  assert.ok(!sem.includes('class="cards"'))
})
