// Carteira aprovada: só projeto ativo, um plano por projeto (decisão do Beto, 06/12/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
const { planosDaCarteira } = require('../src/utils/planosDaCarteira');

const projetos = [
  { ID_Projeto: 'a', Status: 'Em Andamento' }, { ID_Projeto: 'b', Status: 'Concluído' }, { ID_Projeto: 'c', Status: 'Arquivado' },
  { ID_Projeto: 'd', Status: 'Paralisado' }, { ID_Projeto: 'e', Status: 'Em Andamento - Atrasado' }, { ID_Projeto: 'a', Status: 'Em Andamento' },
  { ID_Projeto: 'f', Status: '' }, { ID_Projeto: '', Status: 'Em Andamento' }, null,
];
const planos = [
  { ID: '1', ID_Projeto: 'a', Status: 'Aprovado' }, { ID: '2', ID_Projeto: 'b', Status: 'Aprovado' }, { ID: '3', ID_Projeto: 'c', Status: 'Aprovado' },
  { ID: '4', ID_Projeto: 'd', Status: 'Pendente Aprovação' }, { ID: '5', ID_Projeto: 'e', Status: 'Aprovado' }, { ID: '6', ID_Projeto: 'e', Status: 'Aprovado' },
  { ID: '7', ID_Projeto: 'semProjeto', Status: 'Aprovado' }, { ID: '8', ID_Projeto: 'f', Status: 'Rascunho' }, { ID: '9', ID_Projeto: 'f', Status: 'Aprovado' },
];

test('conta só plano aprovado de projeto ativo, um por projeto, como a lista do Planejamento Financeiro', () => {
  // fica de fora: b e c (concluído, arquivado), d (pendente), o segundo plano de e, plano sem projeto, e f (o plano do projeto é o primeiro, em rascunho)
  assert.deepStrictEqual(planosDaCarteira(planos, projetos).map((p) => p.ID), ['1', '5']);
});
test('listas vazias ou ausentes não quebram', () => {
  assert.deepStrictEqual(planosDaCarteira(null, null), []);
  assert.deepStrictEqual(planosDaCarteira(planos, []), []);
  assert.deepStrictEqual(planosDaCarteira([], projetos), []);
});
