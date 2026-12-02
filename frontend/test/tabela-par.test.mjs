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
