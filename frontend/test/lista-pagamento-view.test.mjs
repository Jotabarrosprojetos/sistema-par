import test from 'node:test'
import assert from 'node:assert'
import { FILTROS_VAZIOS, temFiltro, filtrarItens, ordenarItens, proximaOrdem, valoresDistintos, votosPorAprovador, linhasExport, CABECALHO_EXPORT } from '../src/utils/listaPagamentoView.js'

const itens = [
  { id: 1, fornecedor: 'Ágil Engenharia', descricao: 'Medição 3', vencimento: '2026-12-15', valorCentavos: 500000, diasAtraso: 0, situacao: 'Pendente', categoria: 'Terceiros', centroCusto: 'Obra A', cliente: 'Prefeitura X', setor: 'Infra', votos: [] },
  { id: 2, fornecedor: 'Beta Ltda', descricao: 'Aluguel', vencimento: '2026-12-01', valorCentavos: 120050, diasAtraso: 9, situacao: 'Aprovado', categoria: 'Administrativo', centroCusto: 'ADMINISTRATIVO', cliente: '', setor: '', meuVoto: 'Aprovado', votos: [{ porId: 'u1', decisao: 'Aprovado' }] },
  { id: 3, fornecedor: 'Cia Zeta', descricao: 'NF 77', vencimento: '2026-12-10', valorCentavos: 90000, diasAtraso: 0, situacao: 'Adiado', categoria: 'Terceiros', centroCusto: 'Obra B', cliente: 'Estado Y', setor: 'Saneamento', votos: [{ porId: 'u2', decisao: 'Adiado', motivo: 'sem caixa' }] },
]

test('sem filtro devolve a mesma lista', () => {
  assert.equal(temFiltro(FILTROS_VAZIOS), false)
  assert.strictEqual(filtrarItens(itens, FILTROS_VAZIOS), itens)
})

test('busca de texto ignora acento e caixa e olha o valor', () => {
  assert.deepEqual(filtrarItens(itens, { ...FILTROS_VAZIOS, texto: 'agil' }).map((i) => i.id), [1])
  assert.deepEqual(filtrarItens(itens, { ...FILTROS_VAZIOS, texto: 'nf 77' }).map((i) => i.id), [3])
  assert.deepEqual(filtrarItens(itens, { ...FILTROS_VAZIOS, texto: '1200.50' }).map((i) => i.id), [2])
})

test('filtros por situação, categoria e atraso se somam', () => {
  assert.deepEqual(filtrarItens(itens, { ...FILTROS_VAZIOS, situacao: 'Adiado' }).map((i) => i.id), [3])
  assert.deepEqual(filtrarItens(itens, { ...FILTROS_VAZIOS, categoria: 'Terceiros' }).map((i) => i.id), [1, 3])
  assert.deepEqual(filtrarItens(itens, { ...FILTROS_VAZIOS, categoria: 'Terceiros', setor: 'Infra' }).map((i) => i.id), [1])
  assert.deepEqual(filtrarItens(itens, { ...FILTROS_VAZIOS, soAtrasados: true }).map((i) => i.id), [2])
})

test('"sem meu voto" considera o voto salvo e o marcado na tela', () => {
  const f = { ...FILTROS_VAZIOS, situacao: 'semMeuVoto' }
  assert.deepEqual(filtrarItens(itens, f).map((i) => i.id), [1, 3])
  assert.deepEqual(filtrarItens(itens, f, { 3: { decisao: 'Aprovado' } }).map((i) => i.id), [1])
})

test('ordenação por valor, vencimento e fornecedor sem mexer no original', () => {
  assert.deepEqual(ordenarItens(itens, 'valor', 'desc').map((i) => i.id), [1, 2, 3])
  assert.deepEqual(ordenarItens(itens, 'valor', 'asc').map((i) => i.id), [3, 2, 1])
  assert.deepEqual(ordenarItens(itens, 'vencimento', 'asc').map((i) => i.id), [2, 3, 1])
  assert.deepEqual(ordenarItens(itens, 'fornecedor', 'desc').map((i) => i.id), [3, 2, 1])
  assert.deepEqual(itens.map((i) => i.id), [1, 2, 3])
  assert.strictEqual(ordenarItens(itens, '', 'asc'), itens)
})

test('empate na ordenação mantém a ordem original', () => {
  const x = [{ id: 'a', situacao: 'Pendente' }, { id: 'b', situacao: 'Pendente' }, { id: 'c', situacao: 'Aprovado' }]
  assert.deepEqual(ordenarItens(x, 'situacao', 'asc').map((i) => i.id), ['c', 'a', 'b'])
  assert.deepEqual(ordenarItens(x, 'situacao', 'desc').map((i) => i.id), ['a', 'b', 'c'])
})

test('clicar no título alterna crescente, decrescente e nenhuma', () => {
  const a = proximaOrdem(null, 'valor')
  assert.deepEqual(a, { chave: 'valor', dir: 'asc' })
  const b = proximaOrdem(a, 'valor')
  assert.deepEqual(b, { chave: 'valor', dir: 'desc' })
  assert.equal(proximaOrdem(b, 'valor'), null)
  assert.deepEqual(proximaOrdem(b, 'vencimento'), { chave: 'vencimento', dir: 'asc' })
})

test('valores distintos para os seletores', () => {
  assert.deepEqual(valoresDistintos(itens, 'categoria'), ['Administrativo', 'Terceiros'])
  assert.deepEqual(valoresDistintos(itens, 'cliente'), ['Estado Y', 'Prefeitura X'])
})

test('votos por aprovador mostram quem ainda não votou', () => {
  const ap = [{ id: 'u1', nome: 'Beto' }, { id: 'u2', nome: 'Cláudio' }]
  assert.deepEqual(votosPorAprovador(itens[1], ap), ['Beto: Aprovado', 'Cláudio: Aguardando aprovação'])
  assert.deepEqual(votosPorAprovador(itens[2], ap), ['Beto: Aguardando aprovação', 'Cláudio: Adiado - sem caixa'])
})

test('linhas de exportação: valor numérico, data BR e bloco', () => {
  const linhas = linhasExport([{ nome: 'Encaminhados', itens: [itens[1]] }, { nome: 'Não encaminhados', itens: [itens[0]] }], [{ id: 'u1', nome: 'Beto' }])
  assert.equal(linhas.length, 2)
  assert.equal(linhas[0].length, CABECALHO_EXPORT.length)
  assert.equal(linhas[0][0], 'Encaminhados')
  assert.equal(linhas[0][1], '01/12/2026')
  assert.equal(linhas[0][9], 1200.5)
  assert.equal(linhas[0][10], 'Aprovado')
  assert.equal(linhas[1][9], 5000)
})

test('busca por valor aceita vírgula e milhar', () => {
  assert.deepEqual(filtrarItens(itens, { ...FILTROS_VAZIOS, texto: '1.200,50' }).map((i) => i.id), [2])
  assert.deepEqual(filtrarItens(itens, { ...FILTROS_VAZIOS, texto: '900,00' }).map((i) => i.id), [3])
})

test('exportação leva os avisos', () => {
  const l = linhasExport([{ nome: 'X', itens: [{ ...itens[0], aviso: 'Já aprovado antes', divergencia: true, faturaCartao: true }] }])
  assert.equal(l[0][13], 'Já aprovado antes; Divergência entre os aprovadores; Fatura do cartão')
})

test('somaDoBloco: soma todos os itens do bloco e conta quantos são', async () => {
  const { somaDoBloco } = await import('../src/utils/listaPagamentoView.js')
  assert.deepStrictEqual(somaDoBloco(itens), { qtd: 3, centavos: 710050 })
  assert.deepStrictEqual(somaDoBloco([]), { qtd: 0, centavos: 0 })
  assert.deepStrictEqual(somaDoBloco(undefined), { qtd: 0, centavos: 0 })
  assert.deepStrictEqual(somaDoBloco([{ valorCentavos: '575000' }, { valorCentavos: null }]), { qtd: 2, centavos: 575000 })
})
