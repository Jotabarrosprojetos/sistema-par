// Teste da guarda de telas por perfil. Uso: node --test test/acesso-telas.test.mjs (a partir de frontend/)
import test from 'node:test'
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ACESSO_TELAS, perfilPodeAbrir } from '../src/utils/acessoTelas.js'

const aqui = path.dirname(fileURLToPath(import.meta.url))
const sidebar = fs.readFileSync(path.join(aqui, '..', 'src', 'components', 'Layout', 'Sidebar.jsx'), 'utf8')

test('a lista de acesso é igual à do menu lateral', () => {
  const doMenu = {}
  for (const m of sidebar.matchAll(/\{\s*to:\s*'([^']+)',\s*label:\s*'[^']+'[^}]*?perfis:\s*\[([^\]]*)\]/g)) {
    doMenu[m[1]] = m[2].replace(/'/g, '').split(',').map((x) => x.trim()).sort()
  }
  const daLista = Object.fromEntries(Object.entries(ACESSO_TELAS).map(([k, v]) => [k, [...v].sort()]))
  assert.deepStrictEqual(daLista, doMenu)
})

test('perfis sem permissão não abrem a tela digitando o endereço', () => {
  assert.equal(perfilPodeAbrir('PO', '/auditoria'), false)
  assert.equal(perfilPodeAbrir('Comercial', '/vincular-os'), false)
  assert.equal(perfilPodeAbrir('Comercial', '/aprovacao'), false)
  assert.equal(perfilPodeAbrir('Visualizador', '/planejamento'), false)
  assert.equal(perfilPodeAbrir('Leitura-Financeiro', '/auditoria'), false)
})

test('perfis com permissão abrem, inclusive com id e parâmetros', () => {
  assert.equal(perfilPodeAbrir('Admin', '/auditoria'), true)
  assert.equal(perfilPodeAbrir('PO', '/planejamento/abc-123'), true)
  assert.equal(perfilPodeAbrir('Diretoria', '/vincular-os?x=1'), true)
  assert.equal(perfilPodeAbrir('Leitura-Financeiro', '/mudancas-de-data'), true)
})

test('telas fora da lista ficam abertas a quem está logado', () => {
  for (const p of ['/dashboard', '/projetos', '/alertas', '/checklist']) assert.equal(perfilPodeAbrir('Visualizador', p), true)
})

test('a Diretoria abre todas as telas da lista; o Admin de TI abre só Auditoria e Configurações (matriz de 01/12/2026)', () => {
  for (const c of Object.keys(ACESSO_TELAS)) assert.equal(perfilPodeAbrir('Diretoria', c), true, c)
  for (const c of Object.keys(ACESSO_TELAS)) assert.equal(perfilPodeAbrir('Admin', c), ['/auditoria', '/configuracoes'].includes(c), c)
})

test('Comercial vê o dashboard financeiro e o extrato; o PO não (decisão de 01/12)', () => {
  for (const c of ['/dashboard-financeiro', '/extrato', '/relatorios-gerenciais', '/baseline-real']) {
    assert.equal(perfilPodeAbrir('Comercial', c), true, c)
    assert.equal(perfilPodeAbrir('PO', c), false, c)
  }
  assert.equal(perfilPodeAbrir('Financeiro', '/terceirizados'), true)
  assert.equal(perfilPodeAbrir('Financeiro', '/auditoria'), false)
  assert.equal(perfilPodeAbrir('Financeiro', '/configuracoes'), false)
})

test('Coordenador e Financeiro abrem Vincular OS (decisão de 30/11); Comercial e PO não', () => {
  assert.equal(perfilPodeAbrir('Coordenador', '/vincular-os'), true)
  assert.equal(perfilPodeAbrir('Financeiro', '/vincular-os'), true)
  assert.equal(perfilPodeAbrir('Comercial', '/vincular-os'), false)
  assert.equal(perfilPodeAbrir('PO', '/vincular-os'), false)
})

test('maiúsculas no endereço não escapam da guarda', () => {
  assert.equal(perfilPodeAbrir('PO', '/Auditoria'), false)
  assert.equal(perfilPodeAbrir('Comercial', '/VINCULAR-OS'), false)
  assert.equal(perfilPodeAbrir('Admin', '/Auditoria'), true)
})
