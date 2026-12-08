// Conferência automática de pagamento da lista da Diretoria (08/12/2026). Função pura, só leitura. node --test
const test = require('node:test');
const assert = require('node:assert');
const { conferirPagamento } = require('../src/utils/conferenciaPagamento');
const R = require('../src/utils/reuniaoDiretoria');

const tit = (id, venc, valor, oc, parte = 'Fulano Engenharia', extra = {}) => R.normalizarTitulo({ id_conta_pag: id, vencimento_pag: venc, valor_pag: valor, nome_fornecedor: parte, id_pedido: oc, liquidado_pag: 'Nao', lixeira: 'Nao', ...extra }, 'pagar');
const contrato = { ID: 'c1', ID_Projeto: 'P1', Servico: 'Topografia', Fornecedor: 'Fulano Engenharia Ltda', OC: '77', Valor_Contratado: '10.000,00', Status: 'Contratado', ID_Tarefa_ClickUp: 'abc123' };
const ctx = (extra = {}) => ({ contratos: [contrato], ordens: { 77: { total: 10000, pago: 4000 } }, vinculos: [{ ID_Terceirizado: 'c1', Situacao: 'ativo', Item_Chave: 't:9', Item_Nome: 'Topografia' }], titulosPagar: [], vinculoLigado: true, ...extra });

test('tudo bate: contrato, fornecedor, saldo, valor, parcela e as duas tarefas', () => {
  const t = tit(1, '2026-12-10', '3000,00', '77');
  const r = conferirPagamento(t, ctx({ titulosPagar: [t] }));
  assert.equal(r.situacao, 'CONFERE');
  assert.ok(r.checks.every((k) => k.ok === true));
});

test('título sem ordem de compra não é terceirização ligada a contrato', () => {
  const r = conferirPagamento(tit(2, '2026-12-10', '100,00', ''), ctx());
  assert.equal(r.situacao, 'SEM_OC');
});

test('ordem de compra sem contrato no Par diverge; contrato cancelado não vale', () => {
  assert.equal(conferirPagamento(tit(3, '2026-12-10', '100,00', '99'), ctx()).situacao, 'DIVERGE');
  const cancelado = ctx({ contratos: [{ ...contrato, Status: 'Cancelado' }] });
  assert.equal(conferirPagamento(tit(3, '2026-12-10', '100,00', '77'), cancelado).situacao, 'DIVERGE');
});

test('título maior que o saldo da ordem de compra diverge', () => {
  const r = conferirPagamento(tit(4, '2026-12-10', '6000,01', '77'), ctx());
  assert.equal(r.situacao, 'DIVERGE');
  assert.equal(r.checks.find((k) => k.nome === 'Saldo da ordem de compra').ok, false);
  assert.equal(conferirPagamento(tit(4, '2026-12-10', '6000,00', '77'), ctx()).checks.find((k) => k.nome === 'Saldo da ordem de compra').ok, true, 'saldo exato cabe');
});

test('fornecedor diferente e valor do contrato diferente da ordem de compra', () => {
  const r = conferirPagamento(tit(5, '2026-12-10', '100,00', '77', 'Outra Empresa SA'), ctx({ ordens: { 77: { total: 12000, pago: 0 } } }));
  assert.equal(r.checks.find((k) => k.nome === 'Fornecedor').ok, false);
  assert.equal(r.checks.find((k) => k.nome === 'Valor do contrato').ok, false);
  assert.equal(r.situacao, 'DIVERGE');
});

test('parcela mais antiga da mesma OC em aberto pede atenção; a paga ou de outra OC não conta', () => {
  const t = tit(6, '2026-12-20', '1000,00', '77');
  const antiga = tit(7, '2026-11-20', '1000,00', '77');
  const paga = tit(8, '2026-10-20', '1000,00', '77', 'Fulano Engenharia', { liquidado_pag: 'Sim' });
  const outra = tit(9, '2026-10-20', '1000,00', '88');
  assert.equal(conferirPagamento(t, ctx({ titulosPagar: [t, antiga] })).situacao, 'ATENCAO');
  assert.equal(conferirPagamento(t, ctx({ titulosPagar: [t, paga, outra] })).situacao, 'CONFERE');
});

test('tarefas do ClickUp: sem comercial diverge; sem item do plano diverge; vínculo desligado pede conferência à mão', () => {
  const t = tit(10, '2026-12-10', '100,00', '77');
  assert.equal(conferirPagamento(t, ctx({ contratos: [{ ...contrato, ID_Tarefa_ClickUp: '' }] })).checks.find((k) => k.nome === 'Tarefa comercial (ClickUp)').ok, false);
  assert.equal(conferirPagamento(t, ctx({ vinculos: [] })).checks.find((k) => k.nome === 'Tarefa física (ClickUp)').ok, false);
  const semLigar = conferirPagamento(t, ctx({ vinculos: [], vinculoLigado: false }));
  assert.equal(semLigar.checks.find((k) => k.nome === 'Tarefa física (ClickUp)').ok, null);
  assert.equal(semLigar.situacao, 'ATENCAO');
});

test('duas ordens de compra iguais em contratos ativos: não escolhe, manda conferir', () => {
  const r = conferirPagamento(tit(11, '2026-12-10', '100,00', '77'), ctx({ contratos: [contrato, { ...contrato, ID: 'c2' }] }));
  assert.equal(r.situacao, 'ATENCAO');
});
