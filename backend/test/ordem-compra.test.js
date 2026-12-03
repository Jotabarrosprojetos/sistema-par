const test = require('node:test');
const assert = require('node:assert');
const { resumoDaOC, ordemCompraPermitida } = require('../src/utils/ordemCompra');

const mapa = { '1234': { total: 10000, pago: 2500.5, situacao: 'Aberta', fornecedor: 'Topografia Ltda' } };

test('OC encontrada: total, pago, a pagar, situação e fornecedor', () => {
  assert.deepEqual(resumoDaOC(mapa, ' 1234 '), { encontrada: true, oc: '1234', total: 10000, pago: 2500.5, aPagar: 7499.5, situacao: 'Aberta', fornecedor: 'Topografia Ltda' });
});

test('OC vazia ou que não existe: não encontrada, sem inventar valor', () => {
  assert.deepEqual(resumoDaOC(mapa, ''), { encontrada: false, oc: '' });
  assert.deepEqual(resumoDaOC(mapa, null), { encontrada: false, oc: '' });
  assert.deepEqual(resumoDaOC(mapa, '999'), { encontrada: false, oc: '999' });
  assert.deepEqual(resumoDaOC(undefined, '1234'), { encontrada: false, oc: '1234' });
});

test('pago maior que o total não gera a pagar negativo', () => {
  assert.equal(resumoDaOC({ '1': { total: 100, pago: 130 } }, '1').aPagar, 0);
});

const plano = (id, ocs) => ({ ID_Projeto: id, Dados_JSON: JSON.stringify({ terceirizados: ocs.map((o) => ({ servico: 'x', ordemCompra: o })) }) });

test('PO só consulta OC que já está num plano de projeto do setor dele', () => {
  const planos = [plano('P1', ['1234']), plano('P2', ['999'])];
  const meus = new Set(['P1']);
  assert.equal(ordemCompraPermitida(planos, meus, '1234'), true);
  assert.equal(ordemCompraPermitida(planos, meus, ' 1234 '), true);
  assert.equal(ordemCompraPermitida(planos, meus, '999'), false, 'OC de plano de outro setor');
  assert.equal(ordemCompraPermitida(planos, meus, '5555'), false, 'OC que não está em plano nenhum (varredura)');
  assert.equal(ordemCompraPermitida(planos, meus, ''), false);
});

test('sem restrição de setor (Financeiro, Diretoria etc.) consulta qualquer OC; JSON quebrado não derruba', () => {
  assert.equal(ordemCompraPermitida([], null, '777'), true);
  assert.equal(ordemCompraPermitida([{ ID_Projeto: 'P1', Dados_JSON: '{quebrado' }], new Set(['P1']), '1'), false);
});
