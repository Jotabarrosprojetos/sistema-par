import test from 'node:test'
import assert from 'node:assert/strict'
import { regrasDoPlano } from '../src/utils/regrasPlanejamento.js'

// Linha de corte mudada pelo Beto em 14/12/2026 para 05/01/2027.
test('regras por data de criação do plano (espelho do servidor)', () => {
  assert.equal(regrasDoPlano('2026-12-20T20:00:00Z').versao, 'v1')
  assert.deepEqual(regrasDoPlano('2027-01-05'), { versao: 'v3', margemMinima: 25, tetoCustoProducao: 36, despesasGeraisNoCustoDireto: false, tetoDespesasGerais: 2 })
  assert.equal(regrasDoPlano('2026-11-20T10:00:00Z', '2027-02-01').margemMinima, 23, 'replanejado depois do corte mantém a regra do plano inicial')
  assert.equal(regrasDoPlano('', '2027-02-01').versao, 'v3')
})

test('corte pelo dia de Fortaleza e data ilegível = plano antigo', () => {
  assert.equal(regrasDoPlano('2027-01-05T02:59:00Z').versao, 'v1')
  assert.equal(regrasDoPlano('2027-01-05T03:00:00Z').versao, 'v3')
  assert.equal(regrasDoPlano('09/12/2026').versao, 'v1')
})
