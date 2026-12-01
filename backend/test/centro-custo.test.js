// Ligação de lançamentos ao centro de custo (30/11/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { lancamentoDoCentroDeCusto } = require('../src/utils/centroCusto');

test('lançamento sem centro de custo não pertence a nenhum projeto', () => {
  for (const vazio of ['', '   ', null, undefined]) assert.equal(lancamentoDoCentroDeCusto(vazio, 'ARQ-2026-1 Praça'), false);
});

test('projeto sem centro de custo não recebe lançamento nenhum', () => {
  assert.equal(lancamentoDoCentroDeCusto('ARQ-2026-1 Praça', ''), false);
});

test('igual ou contido continua casando', () => {
  assert.equal(lancamentoDoCentroDeCusto('ARQ-2026-1 Praça Alcides', 'ARQ-2026-1'), true);
  assert.equal(lancamentoDoCentroDeCusto('arq-2026-1', 'ARQ-2026-1'), true);
  assert.equal(lancamentoDoCentroDeCusto('ARQ-2026-1', 'ARQ-2026-1 Praça Alcides'), true);
});

test('nome curto demais não casa por estar contido', () => {
  assert.equal(lancamentoDoCentroDeCusto('ARQ', 'ARQ-2026-1 Praça'), false);
});

test('a rota do extrato usa essa regra e o orçamento de terceirizados usa o módulo de dinheiro', () => {
  const ex = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'extrato.js'), 'utf8');
  assert.match(ex, /lancamentosDoProjeto/);
  const opp = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'opp.js'), 'utf8');
  assert.doesNotMatch(opp, /parseFloat\(t\.custo/);
  const br = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'baseline-real.js'), 'utf8');
  assert.match(br, /const co = 7\.5/);
  assert.match(br, /\|\| 16\.33, 16\.33/);
});

test('lançamentos do projeto: com ID no plano e a cópia já preenchida, liga só pelo ID', () => {
  const { lancamentosDoProjeto } = require('../src/utils/centroCusto');
  const fin = [
    { ID_OPP: '1', Profissional: 'ARQ-2026-1 Praça', ID_Centro_Custo_OPP: '237' },
    { ID_OPP: '2', Profissional: 'ARQ-2026-1 Praça Nova', ID_Centro_Custo_OPP: '999' }, // nome parecido, ID diferente
    { ID_OPP: '3', Profissional: '', ID_Centro_Custo_OPP: '' }, // tesouraria
  ];
  const r = lancamentosDoProjeto(fin, { idCentroCusto: '237', nomeCentroCusto: 'ARQ-2026-1 Praça' });
  assert.equal(r.via, 'id');
  assert.deepStrictEqual(r.linhas.map((l) => l.ID_OPP), ['1']);
});

test('lançamentos do projeto: cópia ainda sem IDs ou plano sem ID cai para o nome, sem pegar tesouraria', () => {
  const { lancamentosDoProjeto } = require('../src/utils/centroCusto');
  const semIds = [
    { ID_OPP: '1', Profissional: 'ARQ-2026-1 Praça' },
    { ID_OPP: '3', Profissional: '' },
  ];
  const a = lancamentosDoProjeto(semIds, { idCentroCusto: '237', nomeCentroCusto: 'ARQ-2026-1 Praça' });
  assert.equal(a.via, 'nome');
  assert.deepStrictEqual(a.linhas.map((l) => l.ID_OPP), ['1']);
  const comIds = [{ ID_OPP: '1', Profissional: 'ARQ-2026-1 Praça', ID_Centro_Custo_OPP: '237' }];
  const b = lancamentosDoProjeto(comIds, { idCentroCusto: '', nomeCentroCusto: 'ARQ-2026-1 Praça' });
  assert.equal(b.via, 'nome');
  assert.equal(lancamentosDoProjeto(semIds, { idCentroCusto: '', nomeCentroCusto: '' }).linhas.length, 0);
});

test('o sync grava o ID do centro de custo e a coluna é criada no banco', () => {
  const fs = require('fs'); const path = require('path');
  const sync = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'oppService.js'), 'utf8');
  assert.equal((sync.match(/ID_Centro_Custo_OPP:/g) || []).length >= 2, true);
  const pg = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'postgresService.js'), 'utf8');
  assert.match(pg, /ALTER TABLE "Financeiro_OPP" ADD COLUMN IF NOT EXISTS "ID_Centro_Custo_OPP" TEXT/);
});

test('por tipo: se só as receitas têm ID, as despesas continuam ligadas pelo nome em vez de sumir', () => {
  const { lancamentosDoProjeto } = require('../src/utils/centroCusto');
  const fin = [
    { ID_OPP: 'r1', Tipo: 'Receita', Profissional: 'ARQ-1 Praça', ID_Centro_Custo_OPP: '237' },
    { ID_OPP: 'r2', Tipo: 'Receita', Profissional: 'ARQ-1 Praça Nova', ID_Centro_Custo_OPP: '999' },
    { ID_OPP: 'd1', Tipo: 'Despesa', Profissional: 'ARQ-1 Praça', ID_Centro_Custo_OPP: '' },
    { ID_OPP: 'd2', Tipo: 'Despesa', Profissional: '', ID_Centro_Custo_OPP: '' },
  ];
  const r = lancamentosDoProjeto(fin, { idCentroCusto: '237', nomeCentroCusto: 'ARQ-1 Praça' });
  assert.deepStrictEqual(r.linhas.map((l) => l.ID_OPP).sort(), ['d1', 'r1']);
});

test('lançamento sem ID só entra se o nome for igual ao do plano, nunca por "contém"', () => {
  const { lancamentosDoProjeto } = require('../src/utils/centroCusto');
  const fin = [
    { ID_OPP: 'a', Tipo: 'Receita', Profissional: 'ARQ-1 Praça', ID_Centro_Custo_OPP: '237' },
    { ID_OPP: 'b', Tipo: 'Receita', Profissional: 'ARQ-1 Praça', ID_Centro_Custo_OPP: '' }, // sem ID, nome igual: entra
    { ID_OPP: 'c', Tipo: 'Receita', Profissional: 'ARQ-1 Praça Nova', ID_Centro_Custo_OPP: '' }, // sem ID, nome parecido: fora
    { ID_OPP: 'd', Tipo: 'Receita', Profissional: '', ID_Centro_Custo_OPP: '' }, // tesouraria: fora
  ];
  const r = lancamentosDoProjeto(fin, { idCentroCusto: '237', nomeCentroCusto: 'ARQ-1 Praça' });
  assert.deepStrictEqual(r.linhas.map((l) => l.ID_OPP).sort(), ['a', 'b']);
});

test('o sync repõe a cópia sem a coluna nova se a migração ainda não rodou', () => {
  const fs = require('fs'); const path = require('path');
  const sync = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'oppService.js'), 'utf8');
  assert.match(sync, /Coluna ID_Centro_Custo_OPP ausente/);
  assert.match(sync, /insertManyRows\('Financeiro_OPP', rowsUnicos\.map/);
});
