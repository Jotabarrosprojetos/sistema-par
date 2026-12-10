const test = require('node:test');
const assert = require('node:assert');
const { ehDocumentoOPP, comDocumentoOPP } = require('../src/utils/documentoOPP');

test('documento do OPP: base igual à O.S. ou OC da linha, parcela de 1 a 2 dígitos', () => {
  assert.equal(ehDocumentoOPP({ Nr_NF: '78 - 1', Nr_OS_OPP: '78' }), true);
  assert.equal(ehDocumentoOPP({ Nr_NF: '176-1', Nr_OS_OPP: '0176' }), true);
  assert.equal(ehDocumentoOPP({ Nr_NF: '78 - 1', OC: '78' }), true);
  assert.equal(ehDocumentoOPP({ Nr_NF: '503 - 1', Nr_OS_OPP: '90' }), false);
  assert.equal(ehDocumentoOPP({ Nr_NF: '62 - 1' }), false);
  assert.equal(ehDocumentoOPP({ Nr_NF: '2026-150', Nr_OS_OPP: '2026' }), false);
  assert.equal(ehDocumentoOPP({ Nr_NF: '503', Nr_OS_OPP: '503' }), false);
  assert.equal(ehDocumentoOPP({ Nr_NF: '' }), false);
  assert.equal(ehDocumentoOPP(null), false);
});

test('comDocumentoOPP separa Doc_OPP de Nota_Fiscal e mantém Nr_NF', () => {
  const a = comDocumentoOPP({ Nr_NF: '78 - 1', Nr_OS_OPP: '78', Valor: 1 });
  assert.equal(a.Doc_OPP, '78 - 1'); assert.equal(a.Nota_Fiscal, ''); assert.equal(a.Nr_NF, '78 - 1'); assert.equal(a.Valor, 1);
  const b = comDocumentoOPP({ Nr_NF: '503' });
  assert.equal(b.Doc_OPP, ''); assert.equal(b.Nota_Fiscal, '503');
  const c = comDocumentoOPP({});
  assert.equal(c.Doc_OPP, ''); assert.equal(c.Nota_Fiscal, '');
});
