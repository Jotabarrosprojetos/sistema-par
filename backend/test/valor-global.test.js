const test = require('node:test');
const assert = require('node:assert');
const { valorGlobalParaGravar } = require('../src/utils/valorGlobal');

test('contrato novo maior que zero atualiza o cadastro, sem erro de 100x', () => {
  assert.equal(valorGlobalParaGravar('1.500,50', '900,00'), '1500,50');
  assert.equal(valorGlobalParaGravar('2000', '900,00'), '2000,00');
  assert.equal(valorGlobalParaGravar(1234.5, '900,00'), '1234,50');
});

test('rascunho com contrato apagado, zero ou inválido mantém o valor do cadastro', () => {
  for (const v of ['', '0', '0,00', '0.00', null, undefined, 0, 'abc']) assert.equal(valorGlobalParaGravar(v, '900,00'), '900,00', String(v));
});
