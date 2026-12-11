const test = require('node:test');
const assert = require('node:assert');
const { conferirPagamento } = require('../src/utils/conferenciaPagamento');

// Regra de 11/12/2026 (Beto): só as categorias 2.1.x ligam a contrato; comissão, software e demais despesas do centro de um projeto não exigem contrato.
const base = { id: '1', parte: 'FORN', descricao: 'x', oc: '1273', centros: ['FORTIM REFORMA E.E.'] };

test('comissão (3.1.8) em centro de projeto, sem contrato: despesa do centro, não "não bate"', () => {
  const r = conferirPagamento({ ...base, categoria: '3.1.8. Comissões e Bonificações' }, { contratos: [] });
  assert.equal(r.situacao, 'DESPESA_CENTRO');
  assert.match(r.resumo, /3\.1\.8/);
  assert.deepEqual(r.checks, []);
});

test('software (3.2.4) em centro de projeto também é despesa do centro', () => {
  assert.equal(conferirPagamento({ ...base, oc: '1278', categoria: '3.2.4. Software e Licenças' }, { contratos: [] }).situacao, 'DESPESA_CENTRO');
});

test('terceirização 2.1.1, 2.1.2, 2.1.3 e 2.1.4 sem contrato continuam "não bate"', () => {
  for (const cat of ['2.1.1. Serviços de Engenharia Especializada', '2.1.2. Serviços de Geologia (Subcontratados)', '2.1.3. Serviços de Topografia (Subcontratados)', '2.1.4. Outros Serviços Técnicos Diretos de Projeto']) {
    assert.equal(conferirPagamento({ ...base, oc: '377', categoria: cat }, { contratos: [] }).situacao, 'DIVERGE', cat);
  }
});

test('sem categoria no título: sem contrato continua "não bate" (não dá para afirmar que é despesa do centro)', () => {
  assert.equal(conferirPagamento({ ...base, categoria: '' }, { contratos: [] }).situacao, 'DIVERGE');
  assert.equal(conferirPagamento({ ...base }, { contratos: [] }).situacao, 'DIVERGE');
});

test('com contrato para a ordem, confere como sempre, mesmo em categoria fora da 2.1.x (pega terceirizado lançado em categoria errada)', () => {
  const r = conferirPagamento({ ...base, oc: '500', parte: 'MONTE PROJETOS', categoria: '3.2.8. Serviços Terceirizados Gerais', valor: 10000, aberto: 10000 }, { contratos: [{ OC: '500', Fornecedor: 'MONTE PROJETOS', Status: 'Confirmado', Valor_Contratado: '1000' }] });
  assert.notEqual(r.situacao, 'DESPESA_CENTRO');
  assert.ok(r.checks.length > 0);
});

test('centro ADMINISTRATIVO continua com a regra própria, antes da regra da categoria', () => {
  assert.equal(conferirPagamento({ ...base, centros: ['ADMINISTRATIVO'], categoria: '3.2.4. Software e Licenças' }, { contratos: [] }).situacao, 'ADMINISTRATIVO');
});

test('categoria que diz "terceirizados" ou "subcontratado" no nome, sem contrato, continua "não bate" (3.2.8 lançada no centro de projeto)', () => {
  assert.equal(conferirPagamento({ ...base, oc: '600', categoria: '3.2.8. Serviços Terceirizados Gerais' }, { contratos: [] }).situacao, 'DIVERGE');
  assert.equal(conferirPagamento({ ...base, oc: '601', categoria: '4.1.1. Obras Subcontratadas' }, { contratos: [] }).situacao, 'DIVERGE');
});

test('contrato cancelado não conta: comissão com OC de contrato cancelado vira despesa do centro; terceirização 2.1 continua "não bate"', () => {
  const cancelado = [{ OC: '700', Fornecedor: 'X', Status: 'Cancelado' }];
  assert.equal(conferirPagamento({ ...base, oc: '700', categoria: '3.1.8. Comissões e Bonificações' }, { contratos: cancelado }).situacao, 'DESPESA_CENTRO');
  assert.equal(conferirPagamento({ ...base, oc: '700', categoria: '2.1.1. Serviços de Engenharia Especializada' }, { contratos: cancelado }).situacao, 'DIVERGE');
});

test('categoria "2.1" sem o ponto final também é terceirização', () => {
  assert.equal(conferirPagamento({ ...base, oc: '800', categoria: '2.1 Serviços diretos' }, { contratos: [] }).situacao, 'DIVERGE');
});
