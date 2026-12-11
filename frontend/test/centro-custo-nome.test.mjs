import test from 'node:test'
import assert from 'node:assert/strict'
import { nomeNoOppPorId, nomeDivergeDoOpp } from '../src/utils/centroCustoNome.js'

const lista = [{ id: 229270, nome: 'ARQ NOVA MAMORÉ ESCOLA MUN ONORINA DE SOUZA' }, { id: 233689, nome: 'ARQ NOVA MAMORÉ CLUBE DOS SERVIDORES ' }, { id: 5, nome: '' }]

test('acha o nome do OPP pelo ID (número ou texto) e tira espaços das pontas', () => {
  assert.equal(nomeNoOppPorId(lista, '229270'), 'ARQ NOVA MAMORÉ ESCOLA MUN ONORINA DE SOUZA')
  assert.equal(nomeNoOppPorId(lista, 233689), 'ARQ NOVA MAMORÉ CLUBE DOS SERVIDORES')
})

test('ID ausente, desconhecido, nome vazio ou lista inválida: devolve vazio', () => {
  assert.equal(nomeNoOppPorId(lista, ''), '')
  assert.equal(nomeNoOppPorId(lista, null), '')
  assert.equal(nomeNoOppPorId(lista, '999'), '')
  assert.equal(nomeNoOppPorId(lista, 5), '')
  assert.equal(nomeNoOppPorId(null, '229270'), '')
  assert.equal(nomeNoOppPorId({}, '229270'), '')
})

test('diverge só com nome do OPP e diferença real; espaço nas pontas não conta', () => {
  assert.equal(nomeDivergeDoOpp('ARQ-2026-3-NOVA MAMORÉ', 'ARQ NOVA MAMORÉ ESCOLA MUN ONORINA DE SOUZA'), true)
  assert.equal(nomeDivergeDoOpp(' ARQ X ', 'ARQ X'), false)
  assert.equal(nomeDivergeDoOpp('arq x', 'ARQ X'), true)
  assert.equal(nomeDivergeDoOpp('ARQ X', ''), false)
  assert.equal(nomeDivergeDoOpp('ARQ X', null), false)
  assert.equal(nomeDivergeDoOpp(undefined, 'ARQ X'), true)
})
