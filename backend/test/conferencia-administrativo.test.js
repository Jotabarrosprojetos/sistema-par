const test = require('node:test');
const assert = require('node:assert');
const { conferirPagamento } = require('../src/utils/conferenciaPagamento');

test('centro de custo ADMINISTRATIVO não alerta falta de contrato; com ordem de compra pede conferir o centro (10/12/2026)', () => {
  const semOC = conferirPagamento({ id: '1', parte: 'ENERGIA', descricao: 'Conta de luz', oc: '', centros: ['ADMINISTRATIVO'] }, { contratos: [] });
  assert.equal(semOC.situacao, 'ADMINISTRATIVO');
  assert.equal(!!semOC.revisarCentro, false);
  const comOC = conferirPagamento({ id: '2', parte: 'GOOGLE ONE', descricao: 'PLANO GOOGLE AI PLUS 2TB', oc: '1278', centros: ['ADMINISTRATIVO'] }, { contratos: [] });
  assert.equal(comOC.situacao, 'ADMINISTRATIVO');
  assert.equal(comOC.revisarCentro, true);
  assert.match(comOC.resumo, /1278/);
  assert.notEqual(comOC.situacao, 'DIVERGE', 'não acusa "sem contrato" para despesa da empresa');
  // centro de projeto com ordem de compra sem contrato continua divergindo
  const projeto = conferirPagamento({ id: '3', parte: 'FORN', descricao: 'x', oc: '999', centros: ['ESCOLA X'] }, { contratos: [] });
  assert.equal(projeto.situacao, 'DIVERGE');
});
