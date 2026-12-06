const test = require('node:test');
const assert = require('node:assert');
const { conciliarCarteira, SITUACAO } = require('../src/utils/conciliacaoCarteira');

const projetos = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ ID_Projeto: id, Nome: 'ARQ-' + id, Setor: 'Arquitetura', Status: 'Em Andamento', Valor_Global: '' }));
const planos = [
  { ID_Projeto: 'a', Valor_Contrato: '1000,00', ID_Centro_Custo_OPP: '1' },   // recebeu 600 + 400 aberto: concilia
  { ID_Projeto: 'b', Valor_Contrato: '1000,00', ID_Centro_Custo_OPP: '2' },   // recebeu 300, aberto 200: faltam 500
  { ID_Projeto: 'c', Valor_Contrato: '1000,00', ID_Centro_Custo_OPP: '3' },   // recebeu 800 + 400 aberto: passa 200
  { ID_Projeto: 'd', Valor_Contrato: '1000,00', ID_Centro_Custo_OPP: '' },    // sem centro de custo
  { ID_Projeto: 'e', Valor_Contrato: '', ID_Centro_Custo_OPP: '5' },          // sem valor
  { ID_Projeto: 'f', Valor_Contrato: '500,00', ID_Centro_Custo_OPP: '6' },    // nenhum título
];
const rec = (cc, valor, liquidado, venc) => ({ id_centro_custos: cc, valor_rec: valor, valor_pago: liquidado ? valor : '', liquidado_rec: liquidado ? 'Sim' : 'Nao', vencimento_rec: venc || '2027-01-10', data_pagamento: '2026-11-01' });
const receitas = [rec('1', '600.00', true), rec('1', '400.00', false), rec('2', '300.00', true), rec('2', '200.00', false, '2026-11-01'),
  rec('3', '800.00', true), rec('3', '400.00', false)];

test('cada projeto cai na situação certa, com motivo e alerta de vencido', () => {
  const r = conciliarCarteira({ planos, projetos, receitas, hoje: '2026-12-06' });
  const por = Object.fromEntries(r.linhas.map((l) => [l.idProjeto, l]));
  assert.equal(por.a.situacao, SITUACAO.CONCILIADO);
  assert.equal(por.b.situacao, SITUACAO.FALTA_LANCAR);
  assert.equal(por.b.aLancar, 500);
  assert.ok(por.b.alertas.some((x) => /vencido/i.test(x)));
  assert.equal(por.c.situacao, SITUACAO.ACIMA);
  assert.equal(por.c.aLancar, -200);
  assert.equal(por.d.situacao, SITUACAO.SEM_CC);
  assert.equal(por.d.recebido, null);
  assert.equal(por.e.situacao, SITUACAO.SEM_VALOR);
  assert.equal(por.f.situacao, SITUACAO.FALTA_LANCAR);
  assert.ok(por.f.alertas.some((x) => /Nenhum título/.test(x)));
  assert.match(por.b.motivo, /faltam R\$ 500,00 sem título lançado no OPP/);
});

test('os totais fecham e o contrato sem conferência fica à parte', () => {
  const r = conciliarCarteira({ planos, projetos, receitas, hoje: '2026-12-06' });
  const t = r.totais;
  assert.equal(t.contrato, 4500);
  assert.equal(t.contratoConferido, 3500); // a, b, c, f
  assert.equal(t.recebido, 1700);
  assert.equal(t.emAberto, 1000);
  assert.equal(t.faltaLancar, 1000); // b 500 + f 500
  assert.equal(t.excesso, 200);
  assert.equal(t.semConferencia.projetos, 2); // d e e
  assert.equal(t.semConferencia.valor, 1000);
  assert.equal(t.fecha, true);
  assert.equal(r.naoBatem, 5);
});

test('diferença dentro de R$ 1,00 concilia e não vira anomalia', () => {
  const r = conciliarCarteira({ planos: [{ ID_Projeto: 'a', Valor_Contrato: '1000,00', ID_Centro_Custo_OPP: '1' }], projetos, receitas: [rec('1', '600.00', true), rec('1', '399.50', false)], hoje: '2026-12-06' });
  assert.equal(r.linhas[0].situacao, SITUACAO.CONCILIADO);
  assert.equal(r.totais.fecha, true);
});

test('alerta quando o centro de custo está em dois planos e quando o pago difere do lançado', () => {
  const dois = [{ ID_Projeto: 'a', Valor_Contrato: '1000,00', ID_Centro_Custo_OPP: '1' }, { ID_Projeto: 'b', Valor_Contrato: '500,00', ID_Centro_Custo_OPP: '1' }];
  const r1 = conciliarCarteira({ planos: dois, projetos, receitas: [rec('1', '600.00', true)], hoje: '2026-12-06' });
  assert.ok(r1.linhas.every((l) => l.alertas.some((x) => /mais de um plano/.test(x))));
  const retido = { id_centro_custos: '1', valor_rec: '1000.00', valor_pago: '950.00', liquidado_rec: 'Sim', vencimento_rec: '2026-11-01', data_pagamento: '2026-11-05' };
  const r2 = conciliarCarteira({ planos: [dois[0]], projetos, receitas: [retido], hoje: '2026-12-06' });
  assert.ok(r2.linhas[0].alertas.some((x) => /valor diferente do lançado/.test(x)));
  assert.equal(r2.linhas[0].aLancar, 50);
});
