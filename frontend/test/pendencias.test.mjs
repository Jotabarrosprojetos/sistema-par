// Número dos botões Aprovações e Financeiro do topo (16/12/2026). node --test test/pendencias.test.mjs
import test from 'node:test'
import assert from 'node:assert'
import { contagemDoBotao, avisoDeEncaminhada } from '../src/utils/pendencias.js'

test('o que é a vez da pessoa manda: número vermelho só com o que depende dela', () => {
  const r = contagemDoBotao([{ suaVez: true }, { suaVez: false }, { suaVez: true }], 3)
  assert.deepEqual([r.numero, r.urgente], [2, true])
  assert.match(r.titulo, /2 aguardando você \(6 no total\)/)
})

test('nada da pessoa: total em andamento mais avisos, em cinza; vazio: zero', () => {
  assert.deepEqual([contagemDoBotao([{ suaVez: false }], 2).numero, contagemDoBotao([{ suaVez: false }], 2).urgente], [3, false])
  assert.equal(contagemDoBotao([], 0).numero, 0)
  assert.equal(contagemDoBotao(undefined).numero, 0)
})

test('Financeiro: lista ou excepcional encaminhada conta como a vez de quem paga', () => {
  assert.equal(avisoDeEncaminhada({ Tipo_Alerta: 'PAGAMENTOS_ENCAMINHADA' }), true)
  assert.equal(avisoDeEncaminhada({ Tipo_Alerta: 'AUTORIZACAO_ENCAMINHADA' }), true)
  assert.equal(avisoDeEncaminhada({ Tipo_Alerta: 'AUTORIZACAO_DECIDIDA_INFO' }), false)
  const r = contagemDoBotao([], 1, 2)
  assert.deepEqual([r.numero, r.urgente], [2, true])
})
