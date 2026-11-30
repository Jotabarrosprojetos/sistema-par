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
  assert.match(ex, /lancamentoDoCentroDeCusto/);
  const opp = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'opp.js'), 'utf8');
  assert.doesNotMatch(opp, /parseFloat\(t\.custo/);
  const br = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'baseline-real.js'), 'utf8');
  assert.match(br, /const co = 7\.5/);
  assert.match(br, /\|\| 16\.33, 16\.33/);
});
