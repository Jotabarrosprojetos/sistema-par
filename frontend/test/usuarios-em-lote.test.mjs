// Leitura da planilha colada e CSV do primeiro acesso. Uso: node --test test/usuarios-em-lote.test.mjs (a partir de frontend/)
import test from 'node:test'
import assert from 'node:assert'
import { lerLinhasColadas, csvPrimeiroAcesso } from '../src/utils/usuariosEmLote.js'

test('cola do Excel (tabulação) com cabeçalho do jeito da planilha de recomeço: usa o e-mail do login, não o atual', () => {
  const t = ['#', 'Nome', 'Perfil proposto', 'Setor (so POs)', 'E-mail atual no Par', 'E-mail do login (PREENCHER)', 'Pode encaminhar pagamentos?', 'Observacao'].join('\t') + '\n' +
    ['1', 'Cassio Dutra', 'PO', 'Arquitetura', 'arquitetura@x.com', 'cassio@x.com', 'Nao', ''].join('\t') + '\n' +
    ['2', 'Sem email', 'PO', '', 'a@x.com', '', 'Nao', ''].join('\t')
  const r = lerLinhasColadas(t)
  assert.deepEqual(r.linhas, [{ nome: 'Cassio Dutra', email: 'cassio@x.com', perfil: 'PO', setor: 'Arquitetura' }])
  assert.equal(r.ignoradas, 1)
})

test('sem cabeçalho a ordem é nome, e-mail, perfil, setor; aceita ponto e vírgula e vírgula, aspas e linhas em branco', () => {
  assert.deepEqual(lerLinhasColadas('Ana;ana@x.com;PO;Saneamento\n\n"Bia";"bia@x.com";Financeiro;').linhas, [
    { nome: 'Ana', email: 'ana@x.com', perfil: 'PO', setor: 'Saneamento' },
    { nome: 'Bia', email: 'bia@x.com', perfil: 'Financeiro', setor: '' },
  ])
  assert.equal(lerLinhasColadas('Ana,ana@x.com,PO').linhas.length, 1)
  assert.deepEqual(lerLinhasColadas('').linhas, [])
  assert.deepEqual(lerLinhasColadas(undefined).linhas, [])
})

test('cabeçalho em outra ordem e com e-mail simples', () => {
  const r = lerLinhasColadas('Perfil,E-mail,Nome\nPO,a@x.com,Ana')
  assert.deepEqual(r.linhas, [{ nome: 'Ana', email: 'a@x.com', perfil: 'PO', setor: '' }])
})

test('CSV do primeiro acesso: só quem tem senha, ponto e vírgula, BOM, e protege texto que o Excel leria como fórmula', () => {
  const csv = csvPrimeiroAcesso([
    { nome: 'Ana', email: 'ana@x.com', perfil: 'PO', setor: 'Arquitetura', senhaProvisoria: 'Ab3k9Zq#mW2x' },
    { nome: '=HYPERLINK("x")', email: 'b@x.com', perfil: 'PO', setor: '', senhaProvisoria: 'Cd4m8Yr%nV3w' },
    { nome: 'Pulado', email: 'c@x.com', perfil: 'PO', acao: 'pular' },
  ])
  assert.ok(csv.startsWith('﻿Nome;E-mail (login);Perfil;Setor;Senha provisória\r\n'))
  const linhas = csv.trim().split('\r\n')
  assert.equal(linhas.length, 3)
  assert.equal(linhas[1], 'Ana;ana@x.com;PO;Arquitetura;Ab3k9Zq#mW2x')
  assert.ok(linhas[2].startsWith('"\'=HYPERLINK(""x"")";'), linhas[2])
  assert.equal(csv.includes('Pulado'), false)
})
