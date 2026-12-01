// Quem vê os botões de aprovar e rejeitar planejamento. Uso: node --test test/aprovacao-so-diretoria.test.mjs (a partir de frontend/)
import test from 'node:test'
import assert from 'node:assert'
import { perfilDecideAprovacao } from '../src/utils/acessoTelas.js'

test('só o perfil cadastrado Diretoria vê os botões, mesmo que o perfil do token seja Admin', () => {
  assert.equal(perfilDecideAprovacao({ perfil: 'Admin', perfilCadastro: 'Diretoria' }), true)
  for (const p of ['Financeiro', 'Admin', 'PO', 'Coordenador', 'Comercial', 'Leitura-Financeiro']) {
    assert.equal(perfilDecideAprovacao({ perfil: 'Admin', perfilCadastro: p }), false, p)
  }
})

test('sessão antiga sem perfilCadastro cai no perfil do token; sem usuário, não decide', () => {
  assert.equal(perfilDecideAprovacao({ perfil: 'Diretoria' }), true)
  assert.equal(perfilDecideAprovacao({ perfil: 'Admin' }), true) // o servidor ainda confere e barra; entrar de novo corrige
  assert.equal(perfilDecideAprovacao({ perfil: 'PO' }), false)
  assert.equal(perfilDecideAprovacao(null), false)
})

import { perfilPodeReplanejar } from '../src/utils/acessoTelas.js'

test('replanejar plano aprovado: só PO e Diretoria veem o botão (perfil cadastrado manda)', () => {
  assert.equal(perfilPodeReplanejar({ perfil: 'PO', perfilCadastro: 'PO' }), true)
  assert.equal(perfilPodeReplanejar({ perfil: 'Admin', perfilCadastro: 'Diretoria' }), true)
  for (const p of ['Financeiro', 'Admin', 'Coordenador', 'Comercial', 'Leitura-Financeiro']) {
    assert.equal(perfilPodeReplanejar({ perfil: 'Admin', perfilCadastro: p }), false, p)
  }
  assert.equal(perfilPodeReplanejar({ perfil: 'PO' }), true) // sessão antiga
  assert.equal(perfilPodeReplanejar({ perfil: 'Coordenador' }), false)
  assert.equal(perfilPodeReplanejar(null), false)
})
