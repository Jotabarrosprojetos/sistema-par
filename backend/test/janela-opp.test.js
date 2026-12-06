// Janela da sincronização do OPP e conta a pagar a vencer (Beto, 06/12/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
const { mesesAFrente, janelaDeSync, dataIso, contaAPagarAVencer } = require('../src/utils/janelaOpp');

test('meses à frente: padrão 12; aceita 0 a 36; texto, negativo ou grande volta ao padrão', () => {
  assert.equal(mesesAFrente(undefined), 12);
  assert.equal(mesesAFrente(''), 12);
  assert.equal(mesesAFrente('6'), 6);
  assert.equal(mesesAFrente('0'), 0);
  assert.equal(mesesAFrente('36'), 36);
  assert.equal(mesesAFrente('37'), 12);
  assert.equal(mesesAFrente('-1'), 12);
  assert.equal(mesesAFrente('abc'), 12);
  assert.equal(mesesAFrente('1.5'), 12);
});

test('janela: início 12 meses atrás, receitas até hoje, despesas até hoje + meses', () => {
  const j = janelaDeSync(new Date('2026-12-06T15:00:00Z'), 12);
  assert.deepEqual(j, { inicio: '2025-12-06', fimReceitas: '2026-12-06', fimDespesas: '2027-12-06' });
  assert.equal(janelaDeSync(new Date('2026-12-06T15:00:00Z'), 0).fimDespesas, '2026-12-06');
  assert.equal(janelaDeSync(new Date('2026-12-06T15:00:00Z'), undefined).fimDespesas, '2027-12-06');
});

test('dataIso lê AAAA-MM-DD e DD/MM/AAAA; o resto vira vazio', () => {
  assert.equal(dataIso('2026-12-20'), '2026-12-20');
  assert.equal(dataIso('2026-12-20T00:00:00Z'), '2026-12-20');
  assert.equal(dataIso('20/12/2026'), '2026-12-20');
  assert.equal(dataIso(''), '');
  assert.equal(dataIso('amanhã'), '');
});

test('conta a vencer: só despesa em aberto com vencimento depois de hoje', () => {
  const hoje = '2026-12-06';
  assert.equal(contaAPagarAVencer({ Tipo: 'Despesa', Situacao: 'Aberto', Data_Vencimento: '2026-12-20' }, hoje), true);
  assert.equal(contaAPagarAVencer({ Tipo: 'Despesa', Situacao: 'Aberto', Data_Vencimento: '20/01/2027' }, hoje), true);
  assert.equal(contaAPagarAVencer({ Tipo: 'Despesa', Situacao: 'Liquidado', Data_Vencimento: '2026-12-20' }, hoje), false); // paga adiantada
  assert.equal(contaAPagarAVencer({ Tipo: 'Despesa', Situacao: 'Aberto', Data_Vencimento: '2026-12-06' }, hoje), false); // vence hoje
  assert.equal(contaAPagarAVencer({ Tipo: 'Despesa', Situacao: 'Aberto', Data_Vencimento: '2026-11-30' }, hoje), false); // vencida
  assert.equal(contaAPagarAVencer({ Tipo: 'Despesa', Situacao: 'Aberto', Data_Vencimento: '' }, hoje), false);
  assert.equal(contaAPagarAVencer({ Tipo: 'Receita', Situacao: 'Aberto', Data_Vencimento: '2026-12-20' }, hoje), false);
  assert.equal(contaAPagarAVencer(null, hoje), false);
});
