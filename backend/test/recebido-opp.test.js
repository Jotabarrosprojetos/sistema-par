// Mudança B (05/12/2026): recebido do OPP por título, valor pago e etapa ligada ao título que a cobriu. node --test
const test = require('node:test');
const assert = require('node:assert');
const { valorPagoDe, titulosPorCentroCusto, pagosEmOrdem, tituloQueCobre, resumoDosTitulos } = require('../src/utils/recebidoOPP');

const rec = (o) => ({ id_conta_rec: 1, id_centro_custos: 10, n_documento_rec: '78 - 1', valor_rec: '100.00', valor_pago: '100.00', liquidado_rec: 'Sim', data_pagamento: '2026-05-20', vencimento_rec: '2026-05-20', ...o });

test('valor pago: usa o pago, não o de face (pagamento parcial)', () => {
  assert.equal(valorPagoDe(rec({ valor_rec: '77785.12', valor_pago: '36000.00' })), 36000);
  assert.equal(valorPagoDe(rec({ valor_pago: '0', valor_baixa: '50.00' })), 50);
  assert.equal(valorPagoDe(rec({ valor_pago: '', valor_baixa: '', valor_rec: '80.00' })), 80);
});

test('títulos por centro de custo: em aberto não conta como pago e o rateado entra com a fatia', () => {
  const m = titulosPorCentroCusto([
    rec({ id_conta_rec: 1 }),
    rec({ id_conta_rec: 2, liquidado_rec: 'Nao', valor_pago: '0', data_pagamento: null }),
    rec({ id_conta_rec: 3, id_centro_custos: 0, centro_custo: [{ id_centro_custos: 10, valor: '30' }, { id_centro_custos: 11, valor: '70' }] }),
    rec({ id_conta_rec: 4, id_centro_custos: 0 }),
  ]);
  assert.equal(m['10'].length, 3);
  assert.equal(m['10'].find((t) => t.idConta === '2').pago, 0);
  assert.equal(m['10'].find((t) => t.idConta === '3').pago, 30);
  assert.equal(m['11'][0].face, 70);
  assert.ok(!m['0']);
});

test('a etapa é ligada ao título em que o acumulado pago a cobre, do pagamento mais antigo ao mais novo', () => {
  const m = titulosPorCentroCusto([
    rec({ id_conta_rec: 2, n_documento_rec: '78 - 2', valor_pago: '40', data_pagamento: '2026-07-05' }),
    rec({ id_conta_rec: 1, n_documento_rec: '78 - 1', valor_pago: '60', data_pagamento: '2026-05-20' }),
    rec({ id_conta_rec: 9, n_documento_rec: '113 - 1', valor_pago: '1', data_pagamento: '2026-05-14' }),
  ]);
  const pagos = pagosEmOrdem(m['10']);
  assert.deepEqual(pagos.map((t) => t.doc), ['113 - 1', '78 - 1', '78 - 2']);
  assert.equal(tituloQueCobre(pagos, 50).doc, '78 - 1');
  assert.equal(tituloQueCobre(pagos, 61).doc, '78 - 1');
  assert.equal(tituloQueCobre(pagos, 70).doc, '78 - 2');
  assert.equal(tituloQueCobre(pagos, 102), null, 'o pago ainda não cobre');
});

test('resumo do projeto: pago, a vencer e vencido', () => {
  const m = titulosPorCentroCusto([
    rec({ id_conta_rec: 1, valor_pago: '60' }),
    rec({ id_conta_rec: 2, liquidado_rec: 'Nao', valor_rec: '25', vencimento_rec: '2026-11-01' }),
    rec({ id_conta_rec: 3, liquidado_rec: 'Nao', valor_rec: '15', vencimento_rec: '2026-12-20' }),
  ]);
  const r = resumoDosTitulos(m['10'], '2026-12-05');
  assert.equal(r.totalPago, 60); assert.equal(r.totalAberto, 40); assert.equal(r.totalVencido, 25);
  assert.deepEqual(r.titulos.map((t) => t.situacao).sort(), ['A vencer', 'Pago', 'Vencido']);
  assert.equal(resumoDosTitulos(undefined, '2026-12-05').totalPago, 0);
});

test('o OPP manda valor em formato BR ou com ponto decimal: os dois entram certos', () => {
  assert.equal(valorPagoDe(rec({ valor_pago: '106.000,00' })), 106000);
  assert.equal(valorPagoDe(rec({ valor_pago: '201199,69' })), 201199.69);
  assert.equal(valorPagoDe(rec({ valor_pago: '201199.69' })), 201199.69);
  assert.equal(valorPagoDe(rec({ valor_pago: '5.000,00' })), 5000);
  const m = titulosPorCentroCusto([rec({ id_conta_rec: 5, centro_custo: [{ id_centro_custos: 10, valor: '1.500,50' }], id_centro_custos: 0 })]);
  assert.equal(m['10'][0].pago, 1500.5);
});

test('ordem da cobertura: data em DD/MM/AAAA, data vazia por último e id numérico', () => {
  const m = titulosPorCentroCusto([
    rec({ id_conta_rec: 10, n_documento_rec: 'c', data_pagamento: '2026-05-20' }),
    rec({ id_conta_rec: 9, n_documento_rec: 'b', data_pagamento: '2026-05-20' }),
    rec({ id_conta_rec: 3, n_documento_rec: 'a', data_pagamento: '15/04/2026' }),
    rec({ id_conta_rec: 1, n_documento_rec: 'z', data_pagamento: '' }),
  ]);
  assert.deepEqual(pagosEmOrdem(m['10']).map((t) => t.doc), ['a', 'b', 'c', 'z']);
});

test('total pago por projeto: só aprovado com centro de custo; o pago real, sem o em aberto', () => {
  const { totalPagoPorProjeto } = require('../src/utils/recebidoOPP');
  const rs = [rec({ id_conta_rec: 1, valor_pago: '55.00', valor_rec: '60.00' }), rec({ id_conta_rec: 2, valor_pago: '40.00' }), rec({ id_conta_rec: 3, liquidado_rec: 'Nao', valor_pago: '0', valor_rec: '99' }), rec({ id_conta_rec: 4, id_centro_custos: 11, valor_pago: '7' })];
  const t = totalPagoPorProjeto(rs, [
    { ID_Projeto: 'a', Status: 'Aprovado', ID_Centro_Custo_OPP: '10' },
    { ID_Projeto: 'b', Status: 'Rascunho', ID_Centro_Custo_OPP: '11' },
    { ID_Projeto: 'c', Status: 'Aprovado', ID_Centro_Custo_OPP: '' },
    { ID_Projeto: 'd', Status: 'Aprovado', ID_Centro_Custo_OPP: '99' },
  ]);
  assert.deepEqual(t, { a: 95, d: 0 });
});

test('título estornado ou cancelado no OPP não conta como receita (situacao com o texto do OPP)', () => {
  const rs = [
    { id_centro_custos: '9', liquidado_rec: 'Sim', valor_pago: '100.00', valor_rec: '100.00', situacao: 'Conta liquidada.' },
    { id_centro_custos: '9', liquidado_rec: 'Sim', valor_pago: '70.00', valor_rec: '70.00', situacao: 'Conta estornada.' },
    { id_centro_custos: '9', liquidado_rec: 'Nao', valor_rec: '50.00', situacao: 'Conta cancelada.' },
  ];
  const { titulosPorCentroCusto, resumoDosTitulos } = require('../src/utils/recebidoOPP');
  const r = resumoDosTitulos(titulosPorCentroCusto(rs)['9'], '2026-12-06');
  assert.equal(r.totalPago, 100);
  assert.equal(r.totalAberto, 0);
});
