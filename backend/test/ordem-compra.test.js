const test = require('node:test');
const assert = require('node:assert');
const { resumoDaOC } = require('../src/utils/ordemCompra');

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
