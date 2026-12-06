const test = require('node:test');
const assert = require('node:assert');
const { conciliarOrdensServico, SITUACAO } = require('../src/utils/conciliacaoOrdensServico');

const os = (id, status, extra = {}) => ({ id_ordem: id, status_pedido: status, nome_cliente: 'Cliente ' + id, valor_total_os: '1000.00', lixeira: 'Nao', ...extra });
const tit = (id, pago, extra = {}) => ({ identificacao: 'OS_' + id, liquidado_rec: pago ? 'Sim' : 'Nao', valor_rec: '500.00', ...extra });

test('classifica as quatro situações que o Financeiro precisa ajustar e ignora o que está certo', () => {
  const ordens = [
    os(1, 'Em Aberto'), os(2, 'Em Aberto'), os(3, 'Atendido'), os(4, 'Atendido'), os(5, 'Atendido'), os(6, 'Em Aberto'), os(7, 'Cancelado'), os(8, 'Atendido', { lixeira: 'Sim' }), os(9, 'Em Aberto'),
  ];
  const receitas = [
    tit(1, true), tit(1, true),   // 1: Em Aberto com tudo pago -> quitada em aberto
    tit(2, true), tit(2, false),  // 2: Em Aberto parcial -> normal, fora
    tit(3, true), tit(3, false),  // 3: Atendido parcial -> sem quitar
    /* 4: Atendido sem título */
    tit(5, true),                 // 5: Atendido quitada -> certo, fora
    /* 6: Em Aberto sem título */
    tit(9, false),                // 9: Em Aberto sem nenhum pago -> normal, fora
  ];
  const r = conciliarOrdensServico({ ordens, receitas });
  const por = Object.fromEntries(r.linhas.map((l) => [l.idOrdem, l.situacao]));
  assert.deepEqual(por, { 1: SITUACAO.QUITADA_EM_ABERTO, 3: SITUACAO.ATENDIDO_SEM_QUITAR, 4: SITUACAO.ATENDIDO_SEM_TITULO, 6: SITUACAO.EM_ABERTO_SEM_TITULO });
  assert.equal(r.total, 4);
  assert.match(r.linhas.find((l) => l.idOrdem === '3').motivo, /só 1 de 2/);
});

test('título estornado ou cancelado não conta, e título sem a marca OS_ não liga', () => {
  const ordens = [os(1, 'Em Aberto')];
  const receitas = [tit(1, true), tit(1, true, { situacao: 'Conta estornada.' }), { identificacao: '', liquidado_rec: 'Sim', valor_rec: '10.00' }];
  const r = conciliarOrdensServico({ ordens, receitas });
  assert.equal(r.linhas[0].situacao, SITUACAO.QUITADA_EM_ABERTO);
  assert.equal(r.linhas[0].qtdTitulos, 1);
});
