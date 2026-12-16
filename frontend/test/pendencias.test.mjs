// Número dos botões Aprovações e Financeiro do topo (16/12/2026). node --test test/pendencias.test.mjs
import test from 'node:test'
import assert from 'node:assert'
import { contagemDoBotao } from '../src/utils/pendencias.js'

test('o que é a vez da pessoa manda: número vermelho só com o que depende dela', () => {
  const r = contagemDoBotao([{ suaVez: true }, { suaVez: false }, { suaVez: true }], 3)
  assert.deepEqual([r.numero, r.urgente], [2, true])
  assert.match(r.titulo, /2 aguardando você \(3 em andamento\)/)
})

test('nada da pessoa: total em andamento mais avisos, em cinza; vazio: zero', () => {
  assert.deepEqual([contagemDoBotao([{ suaVez: false }], 2).numero, contagemDoBotao([{ suaVez: false }], 2).urgente], [3, false])
  assert.equal(contagemDoBotao([], 0).numero, 0)
  assert.equal(contagemDoBotao(undefined).numero, 0)
})
