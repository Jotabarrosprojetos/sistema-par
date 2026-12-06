// Situação do projeto no Par: concluído do Par, com saldo, sem conferência (Beto, 06/12/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
const { SITUACAO, situacaoNoPar } = require('../src/utils/concluidoDoPar');

const plano = (v = '1000,00', cc = '235') => ({ Valor_Contrato: v, ID_Centro_Custo_OPP: cc, Status: 'Aprovado' });
const conc = { Nome: 'ARQ-1', Status: 'Concluído' };
const sit = (o) => situacaoNoPar({ projeto: conc, plano: plano(), recebido: 1000, lancamentos: [], terceirizados: [], ...o });

test('concluído que recebeu tudo e sem conta a pagar é "concluído do Par"', () => {
  const r = sit({});
  assert.equal(r.situacao, SITUACAO.CONCLUIDO_DO_PAR);
  assert.deepEqual(r.motivos, []);
  assert.equal(r.aReceber, 0);
});

test('tolerância de R$ 1,00: falta 1,00 ainda conta como recebeu tudo; falta 1,01 não', () => {
  assert.equal(sit({ recebido: 999 }).situacao, SITUACAO.CONCLUIDO_DO_PAR);
  const r = sit({ recebido: 998.99 });
  assert.equal(r.situacao, SITUACAO.CONCLUIDO_COM_SALDO);
  assert.match(r.motivos[0], /falta receber/);
});

test('recebeu a mais que o contrato conta como recebeu tudo, sem a receber negativo', () => {
  const r = sit({ recebido: 1200 });
  assert.equal(r.situacao, SITUACAO.CONCLUIDO_DO_PAR);
  assert.equal(r.aReceber, 0);
});

test('conta a pagar em aberto no OPP (inclusive a vencer) segura o projeto; liquidada não', () => {
  const lanc = [{ Tipo: 'Despesa', Situacao: 'Liquidado', Valor: '500,00' }, { Tipo: 'Despesa', Situacao: 'Aberto', Valor: '300,50', Data_Vencimento: '2027-03-01' }, { Tipo: 'Receita', Situacao: 'Aberto', Valor: '900,00' }];
  const r = sit({ lancamentos: lanc });
  assert.equal(r.situacao, SITUACAO.CONCLUIDO_COM_SALDO);
  assert.equal(r.contasEmAberto, 1);
  assert.equal(r.valorEmAberto, 300.5);
  assert.equal(sit({ lancamentos: [lanc[0], lanc[2]] }).situacao, SITUACAO.CONCLUIDO_DO_PAR);
});

test('terceirizado: solicitação aberta segura; com saldo segura; cancelado ou tarefa concluída não', () => {
  const t = (o) => ({ Status: 'Confirmado', Status_ClickUp: 'em andamento', Valor_Contratado: 3600, Valor_Pago: 0, ...o });
  assert.equal(sit({ terceirizados: [t({ Status: 'Solicitado' })] }).situacao, SITUACAO.CONCLUIDO_COM_SALDO);
  assert.equal(sit({ terceirizados: [t()] }).situacao, SITUACAO.CONCLUIDO_COM_SALDO);
  assert.equal(sit({ terceirizados: [t({ Valor_Pago: 3600 })] }).situacao, SITUACAO.CONCLUIDO_DO_PAR);
  assert.equal(sit({ terceirizados: [t({ Status: 'Cancelado' })] }).situacao, SITUACAO.CONCLUIDO_DO_PAR);
  assert.equal(sit({ terceirizados: [t({ Status_ClickUp: 'concluído' })] }).situacao, SITUACAO.CONCLUIDO_DO_PAR);
});

test('sem centro de custo confirmado, sem valor ou sem recebido: concluído sem conferência (fica na carteira)', () => {
  assert.equal(sit({ plano: plano('1000,00', '') }).situacao, SITUACAO.CONCLUIDO_SEM_CONFERENCIA);
  assert.equal(sit({ plano: plano('0') }).situacao, SITUACAO.CONCLUIDO_SEM_CONFERENCIA);
  const r = sit({ recebido: null });
  assert.equal(r.situacao, SITUACAO.CONCLUIDO_SEM_CONFERENCIA);
  assert.match(r.motivos[0], /OPP não respondeu/);
});

test('concluído sem plano aprovado, em execução e arquivado', () => {
  assert.equal(sit({ plano: null }).situacao, SITUACAO.CONCLUIDO_SEM_PLANO);
  assert.equal(situacaoNoPar({ projeto: { Status: 'Em Andamento' }, plano: plano(), recebido: 0, lancamentos: [], terceirizados: [] }).situacao, SITUACAO.EM_EXECUCAO);
  const arq = situacaoNoPar({ projeto: { Status: 'Arquivado' }, plano: plano(), recebido: 100, lancamentos: [], terceirizados: [] });
  assert.equal(arq.situacao, SITUACAO.ARQUIVADO);
  assert.match(arq.motivos[0], /falta receber/); // aviso de saldo (resposta 5)
});

test('despesa cancelada ou estornada não é conta em aberto; "Conta editada." e "Aberto" são', () => {
  const l = (s) => ({ Tipo: 'Despesa', Situacao: s, Valor: '100,00' });
  assert.equal(sit({ lancamentos: [l('Cancelada'), l('Conta estornada.'), l('Cancelado')] }).situacao, SITUACAO.CONCLUIDO_DO_PAR);
  assert.equal(sit({ lancamentos: [l('Conta editada.')] }).situacao, SITUACAO.CONCLUIDO_COM_SALDO);
  assert.equal(sit({ lancamentos: [l('Aberto')] }).situacao, SITUACAO.CONCLUIDO_COM_SALDO);
});

test('tarefa comercial encerrada em qualquer grafia do ClickUp não segura o projeto; valor em texto BR', () => {
  const t = (st) => ({ Status: 'Confirmado', Status_ClickUp: st, Valor_Contratado: '3.600,00', Valor_Pago: '0,00' });
  for (const st of ['closed', 'complete', 'fechado', 'cancelado', 'Concluído']) assert.equal(sit({ terceirizados: [t(st)] }).situacao, SITUACAO.CONCLUIDO_DO_PAR, st);
  assert.equal(sit({ terceirizados: [t('em andamento')] }).situacao, SITUACAO.CONCLUIDO_COM_SALDO);
});
