import test from 'node:test'
import assert from 'node:assert'
import { separarParaAprovarTodos } from '../src/utils/aprovarTodos.js'

test('aprovar todos: só o que não tem voto e não é caso especial', () => {
  const itens = [
    { id: 'a' }, { id: 'b', meuVoto: 'Adiado' }, { id: 'c' },
    { id: 'd', excepcional: true }, { id: 'e', avisoTipo: 'REAPARECE_APROVADO' }, { id: 'f', faturaCartao: true }, { id: 'g', avisoTipo: 'OUTRO' },
  ]
  const { aprovaveis, deFora } = separarParaAprovarTodos(itens, { c: { decisao: 'Adiado', motivo: 'x' } })
  assert.deepEqual(aprovaveis.map((i) => i.id), ['a', 'g'])
  assert.deepEqual(deFora.map((i) => i.id), ['d', 'e', 'f'])
})

test('aprovar todos: lista vazia ou sem marcações', () => {
  assert.deepEqual(separarParaAprovarTodos([], {}), { aprovaveis: [], deFora: [] })
  assert.deepEqual(separarParaAprovarTodos(undefined, undefined), { aprovaveis: [], deFora: [] })
})
