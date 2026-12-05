// Exportação do relatório da semana e nome de quem emitiu. node --test test/*.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { prepararSecoes, AGRUPAMENTOS } from '../src/utils/relatorioSemanalExport.js'
import { htmlRelatorioSecoes, htmlRelatorio, prepararExportacao } from '../src/utils/tabelaPar.js'
import { nomeEmissor, textoEmissor, comEmissor } from '../src/utils/emissor.js'

const COL = [{ chave: 'setor', titulo: 'Setor' }, { chave: 'cliente', titulo: 'Cliente' }, { chave: 'tarefa', titulo: 'Tarefa' }]
const secoes = [
  { chave: 'aprovacoes', titulo: 'Aprovações', colunas: COL, agrupavel: true, linhas: [
    { setor: 'Arquitetura', cliente: 'Codevasf', tarefa: 'A1' }, { setor: 'Arquitetura', cliente: 'Correios', tarefa: 'A2' }, { setor: 'Saneamento', cliente: 'Embasa', tarefa: 'A3' }] },
  { chave: 'medicoes', titulo: 'Medições', colunas: COL, agrupavel: true, linhas: [] },
  { chave: 'cadastro', titulo: 'Cadastro incompleto', colunas: COL, linhas: [{ setor: 'X', cliente: 'Y', tarefa: 'Z' }] },
]

test('só os grupos marcados entram, na ordem da tela', () => {
  const r = prepararSecoes(secoes, ['cadastro', 'aprovacoes'], 'Setor e cliente')
  assert.deepEqual(r.map((s) => s.chave), ['aprovacoes', 'cadastro'])
})

test('Completo = todos os grupos; agrupamento "Setor e cliente" separa por setor e cliente', () => {
  const r = prepararSecoes(secoes, secoes.map((s) => s.chave), 'Setor e cliente')
  assert.equal(r.length, 3)
  assert.deepEqual(r[0].preparado.grupos.map((g) => g.titulo), ['Arquitetura · Codevasf', 'Arquitetura · Correios', 'Saneamento · Embasa'])
  assert.equal(r[0].agruparPor, 'Setor e cliente')
})

test('grupo que não é agrupável (cadastro) não é agrupado; "Não agrupar" desliga o agrupamento', () => {
  const r = prepararSecoes(secoes, ['aprovacoes', 'cadastro'], 'Setor e cliente')
  assert.equal(r[1].agruparPor, '')
  assert.equal(r[1].preparado.grupos[0].titulo, null)
  const n = prepararSecoes(secoes, ['aprovacoes'], '')
  assert.equal(n[0].preparado.grupos[0].titulo, null)
})

test('grupo sem linhas continua na lista e o PDF diz "Nada a informar"', () => {
  const r = prepararSecoes(secoes, ['aprovacoes', 'medicoes'], 'Setor')
  assert.equal(r[1].preparado.grupos.reduce((n, g) => n + g.linhas.length, 0), 0)
  const html = htmlRelatorioSecoes({ titulo: 'Relatório da semana', subtitulo: 'Referência 05/12/2026', secoes: r, emitidoEm: '05/12/2026 às 10:00', emitidoPor: 'Emitido por Beto' })
  assert.ok(html.includes('Medições'))
  assert.ok(html.includes('Nada a informar.'))
  assert.ok(html.includes('Emitido por Beto'))
  assert.equal((html.match(/<table>/g) || []).length, 1, 'só o grupo com linhas ganha tabela')
})

test('o PDF de tabela única também leva o nome de quem emitiu', () => {
  const p = prepararExportacao({ linhas: [{ a: 1 }], colunas: [{ chave: 'a', titulo: 'A' }], getGrupo: null })
  const html = htmlRelatorio({ titulo: 'T', subtitulo: '', preparado: p, agruparPor: '', emitidoEm: 'x', emitidoPor: 'Emitido por Fulano' })
  assert.ok(html.includes('Emitido por Fulano'))
})

test('texto vindo do ClickUp não vira HTML no PDF', () => {
  const r = prepararSecoes([{ chave: 'a', titulo: 'A', colunas: COL, linhas: [{ setor: '<img src=x>', cliente: 'c', tarefa: '<script>1</script>' }] }], ['a'], '')
  const html = htmlRelatorioSecoes({ titulo: 'T', secoes: r, emitidoEm: 'x', emitidoPor: 'Emitido por <b>x</b>' })
  assert.ok(!html.includes('<img src=x>'))
  assert.ok(!html.includes('<script>1</script>'))
  assert.ok(!html.includes('<b>x</b>'))
})

const guardado = (obj) => ({ getItem: (k) => (k in obj ? obj[k] : null) })

test('nome do emissor: vem do usuário logado, em qualquer dos dois armazenamentos; sem usuário, diz que não identificou', () => {
  assert.equal(nomeEmissor([guardado({ par_user: JSON.stringify({ nome: 'Beto' }) })]), 'Beto')
  assert.equal(nomeEmissor([guardado({}), guardado({ par_user: JSON.stringify({ nome: 'Roberta' }) })]), 'Roberta')
  assert.equal(nomeEmissor([guardado({ par_user: 'quebrado{' })]), '')
  assert.equal(textoEmissor(''), 'Emitido por usuário não identificado')
  assert.equal(textoEmissor('Beto'), 'Emitido por Beto')
})

test('comEmissor coloca o nome antes do fim do documento, escapado, e funciona sem </body>', () => {
  const h = comEmissor('<html><body><p>x</p></body></html>', 'Beto <script>')
  assert.ok(h.indexOf('Emitido por Beto &lt;script&gt;') < h.indexOf('</body>'))
  assert.ok(comEmissor('<p>solto</p>', 'Ana').includes('Emitido por Ana'))
})

test('os três agrupamentos existem e não duplicam rótulo', () => {
  assert.deepEqual(AGRUPAMENTOS.map((a) => a.rotulo), ['Setor e cliente', 'Setor', 'Cliente'])
})

test('o PDF abre com os cartões de indicadores na horizontal, antes das seções; sem cartões não sai a faixa', () => {
  const r = prepararSecoes(secoes, ['aprovacoes'], 'Setor')
  const cartoes = [{ rotulo: 'Aprovações atrasadas', valor: 24, sub: '35 a vencer', tom: 'critico' }, { rotulo: 'Cadastro <b>', valor: 0, tom: 'ok' }]
  const html = htmlRelatorioSecoes({ titulo: 'T', secoes: r, cartoes, emitidoEm: 'x', emitidoPor: 'Emitido por Beto' })
  assert.ok(html.includes('class="cards"'))
  assert.ok(html.indexOf('class="cards"') < html.indexOf('class="sec"'))
  assert.ok(html.includes('Aprovações atrasadas') && html.includes('35 a vencer') && html.includes('#A4262C'))
  assert.ok(!html.includes('Cadastro <b>'), 'texto do cartão é escapado')
  assert.ok(!htmlRelatorioSecoes({ titulo: 'T', secoes: r, emitidoEm: 'x' }).includes('class="cards"'))
})
