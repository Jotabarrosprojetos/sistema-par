const test = require('node:test');
const assert = require('node:assert');
const { sugerirPorCentroDeCusto } = require('../src/utils/sugestaoOS');

const t = (centro, doc, extra = {}) => ({ id_centro_custos: centro, n_documento_rec: doc, valor_rec: '100', liquidado_rec: 'Nao', centro_custos_rec: 'ARQ X', ...extra });

test('confirma a O.S. pelo numero do documento dos titulos do centro', () => {
  const r = sugerirPorCentroDeCusto([{ ID: 'a', ID_Centro_Custo_OPP: '10' }], [t('10', '198 - 1'), t('10', '198 - 2', { liquidado_rec: 'Sim' }), t('99', '5 - 1')]);
  assert.deepStrictEqual(r.a.os, ['198']);
  assert.strictEqual(r.a.titulos, 2);
  assert.strictEqual(r.a.valorRecebido, 100);
  assert.strictEqual(r.a.divergeDoRegistrado, false);
});

test('varias O.S. no mesmo centro viram conjunto ordenado, e O.S. registrada igual nao diverge', () => {
  const r = sugerirPorCentroDeCusto([{ ID: 'a', Dados_JSON: '{"idCentroCustoOpp":"10"}', Nr_OS_OPP: '62,43' }], [t('10', '62 - 1'), t('10', '43 - 3')]);
  assert.deepStrictEqual(r.a.os, ['43', '62']);
  assert.strictEqual(r.a.divergeDoRegistrado, false);
});

test('O.S. registrada diferente dos titulos aparece como divergencia', () => {
  const r = sugerirPorCentroDeCusto([{ ID: 'a', ID_Centro_Custo_OPP: '10', Nr_OS_OPP: '50' }], [t('10', '198 - 1')]);
  assert.strictEqual(r.a.divergeDoRegistrado, true);
});

test('nao sugere: sem centro, centro repetido, sem titulo, titulo sem numero de O.S.', () => {
  const r = sugerirPorCentroDeCusto([
    { ID: 'sem' }, { ID: 'r1', ID_Centro_Custo_OPP: '7' }, { ID: 'r2', ID_Centro_Custo_OPP: '7' },
    { ID: 'vazio', ID_Centro_Custo_OPP: '8' }, { ID: 'sdoc', ID_Centro_Custo_OPP: '9' },
  ], [t('7', '1 - 1'), t('9', 'NF 123'), t('9', 'Ordem de Servico 458/2026')]);
  for (const id of ['sem', 'r1', 'r2', 'vazio', 'sdoc']) { assert.ok(r[id].semSugestao, id); assert.strictEqual(r[id].os, undefined); }
});

test('centro com algum titulo fora do padrao "OS - parcela" nao sugere (lista incompleta)', () => {
  const r = sugerirPorCentroDeCusto([{ ID: 'a', ID_Centro_Custo_OPP: '1' }], [t('1', '458/2026'), t('1', '12 - 1')]);
  assert.ok(r.a.semSugestao); assert.strictEqual(r.a.os, undefined);
});

test('centro com titulos de mais de um cliente nao sugere', () => {
  const r = sugerirPorCentroDeCusto([{ ID: 'a', ID_Centro_Custo_OPP: '1' }], [t('1', '5 - 1', { nome_cliente: 'A' }), t('1', '9 - 1', { nome_cliente: 'B' })]);
  assert.ok(r.a.semSugestao);
});

test('O.S. zero nao vale; titulo rateado entra pelo centro_custo[]', () => {
  const zero = sugerirPorCentroDeCusto([{ ID: 'a', ID_Centro_Custo_OPP: '1' }], [t('1', '0 - 1')]);
  assert.ok(zero.a.semSugestao);
  const rat = sugerirPorCentroDeCusto([{ ID: 'a', ID_Centro_Custo_OPP: '1' }], [t('1', '43 - 1'), t('0', '62 - 1', { centro_custo: [{ id_centro_custos: '1' }, { id_centro_custos: '2' }] })]);
  assert.deepStrictEqual(rat.a.os, ['43', '62']);
});

test('Nr_OS_OPP com texto nao gera divergencia falsa', () => {
  const r = sugerirPorCentroDeCusto([{ ID: 'a', ID_Centro_Custo_OPP: '1', Nr_OS_OPP: 'OS 43' }], [t('1', '43 - 1')]);
  assert.strictEqual(r.a.divergeDoRegistrado, false);
});
