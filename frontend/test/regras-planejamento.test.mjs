import test from 'node:test'
import assert from 'node:assert/strict'
import { regrasDoPlano } from '../src/utils/regrasPlanejamento.js'

test('regras por data de criação do plano (espelho do servidor)', () => {
  assert.equal(regrasDoPlano('2026-12-09T20:00:00Z').versao, 'v1')
  assert.deepEqual(regrasDoPlano('2026-12-10'), { versao: 'v2', margemMinima: 23, tetoCustoProducao: 36, despesasGeraisNoCustoDireto: false, tetoDespesasGerais: 2 })
  assert.equal(regrasDoPlano('2027-01-01').margemMinima, 25)
  assert.equal(regrasDoPlano('2026-11-20T10:00:00Z', '2027-02-01').margemMinima, 23, 'replanejado em 2027 mantém a regra do plano inicial')
  assert.equal(regrasDoPlano('', '2027-02-01').versao, 'v3')
})
