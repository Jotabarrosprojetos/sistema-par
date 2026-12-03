import test from 'node:test'
import assert from 'node:assert'
import { ligarPorNome, ordenarTarefas } from '../src/utils/ligarAoFisico.js'

const T = [{ id: 'a', nome: 'Medição 01 - Estudo' }, { id: 'b', nome: 'MEDIÇÃO 02' }, { id: 'c', nome: 'Medição 03' }]

test('liga pelo nome sem acento, maiúscula ou espaço e devolve só as tarefas que sobraram', () => {
  const r = ligarPorNome([{ etapa: 'medicao 01 -  estudo' }, { etapa: 'Medição 02', idTarefa: 'b' }], T, 'etapa')
  assert.equal(r.itens[0].idTarefa, 'a')
  assert.equal(r.ligados, 1)
  assert.deepEqual(r.livres.map(t => t.id), ['c'])
})

test('nome repetido no plano ou na lista não liga (ambíguo) e não mexe em item já ligado', () => {
  const dup = ligarPorNome([{ etapa: 'Medição 03' }, { etapa: 'medição 03' }], T, 'etapa')
  assert.equal(dup.ligados, 0)
  const dupT = ligarPorNome([{ etapa: 'X' }], [{ id: '1', nome: 'x' }, { id: '2', nome: 'X' }], 'etapa')
  assert.equal(dupT.ligados, 0)
  assert.equal(ligarPorNome([{ etapa: 'Medição 03', idTarefa: 'zz' }], T, 'etapa').itens[0].idTarefa, 'zz')
})

test('ordena por data e, na falta, pelo nome com números em ordem', () => {
  const o = ordenarTarefas([{ id: '3', nome: 'M10' }, { id: '1', nome: 'M2' }, { id: '2', nome: 'M1', data: '2026-01-01' }])
  assert.deepEqual(o.map(t => t.id), ['2', '1', '3'])
})
