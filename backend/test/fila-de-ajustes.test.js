const test = require('node:test');
const assert = require('node:assert');
const { montarFila, ACAO } = require('../src/utils/filaDeAjustes');
const { conciliarOrdensServico } = require('../src/utils/conciliacaoOrdensServico');

test('junta projetos e O.S. numa fila só, com ação e lugar, e separa a cobrança do vencido', () => {
  const linhas = [
    { idProjeto: 'a', nome: 'ARQ-1', setor: 'Arquitetura', situacao: 'Falta lançar no OPP', valorContrato: 1000, recebido: 100, emAberto: 400, aLancar: 500, vencido: 50 },
    { idProjeto: 'b', nome: 'INF-2', setor: 'Infraestrutura', situacao: 'Sem centro de custo confirmado', valorContrato: 900, vencido: null },
    { idProjeto: 'c', nome: 'SAN-3', setor: 'Saneamento', situacao: 'Conciliado', valorContrato: 10, vencido: 0 },
    { idProjeto: 'd', nome: 'ARQ-4', setor: 'Arquitetura', situacao: 'Lançado acima do contrato', valorContrato: 100, aLancar: -30, vencido: 0 },
  ];
  const ordensServico = { linhas: [{ idOrdem: '7', cliente: 'Prefeitura X', referencia: '', situacao: 'Quitada e ainda Em Aberto', statusNoOPP: 'Em Aberto', valorOrdem: 800, qtdTitulos: 2, qtdPagos: 2 }] };
  const f = montarFila({ linhas, ordensServico });
  assert.equal(f.total, 5); // o conciliado não entra; o projeto A gera lançar + cobrar
  assert.deepEqual(f.itens.map((x) => x.acao), [ACAO.COBRAR, ACAO.LANCAR, ACAO.ATENDER, ACAO.CONFERIR, ACAO.CORRIGIR_PAR]);
  assert.equal(f.itens.find((x) => x.chave === 'Pb').onde, 'Par');
  assert.match(f.itens.find((x) => x.chave === 'O7').oQueFazer, /Atendido/);
});

test('O.S. de cartão de crédito não entra na lista de ajustes', () => {
  const r = conciliarOrdensServico({ ordens: [{ id_ordem: '1', status_pedido: 'Em Aberto', nome_cliente: 'CARTÃO DE CÉDITO - ITAU', valor_total_os: '10', lixeira: 'Nao' }], receitas: [] });
  assert.equal(r.total, 0);
});
