// Carteira aprovada: só projeto ativo, um plano por projeto (decisão do Beto, 06/12/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
const { planosDaCarteira } = require('../src/utils/planosDaCarteira');

const N = { Nome: 'ARQ-26-TESTE' };
const projetos = [
  { ...N, ID_Projeto: 'a', Status: 'Em Andamento' }, { ...N, ID_Projeto: 'b', Status: 'Concluído' }, { ...N, ID_Projeto: 'c', Status: 'Arquivado' },
  { ...N, ID_Projeto: 'd', Status: 'Paralisado' }, { Nome: 'san-25-x', ID_Projeto: 'e', Status: 'Em Andamento - Atrasado' }, { ...N, ID_Projeto: 'a', Status: 'Em Andamento' },
  { ...N, ID_Projeto: 'f', Status: '' }, { ...N, ID_Projeto: '', Status: 'Em Andamento' }, null,
  { Nome: 'ADM-INTERNO', ID_Projeto: 'g', Status: 'Em Andamento' }, { Nome: 'Centro Especializado de Reabilitação', ID_Projeto: 'h', Status: 'Em Andamento' },
];
const planos = [
  { ID: '1', ID_Projeto: 'a', Status: 'Aprovado' }, { ID: '2', ID_Projeto: 'b', Status: 'Aprovado' }, { ID: '3', ID_Projeto: 'c', Status: 'Aprovado' },
  { ID: '4', ID_Projeto: 'd', Status: 'Pendente Aprovação' }, { ID: '5', ID_Projeto: 'e', Status: 'Aprovado' }, { ID: '6', ID_Projeto: 'e', Status: 'Aprovado' },
  { ID: '7', ID_Projeto: 'semProjeto', Status: 'Aprovado' }, { ID: '10', ID_Projeto: 'g', Status: 'Aprovado' }, { ID: '11', ID_Projeto: 'h', Status: 'Aprovado' }, { ID: '8', ID_Projeto: 'f', Status: 'Rascunho' }, { ID: '9', ID_Projeto: 'f', Status: 'Aprovado' },
];

test('conta só plano aprovado de projeto ativo, um por projeto, como a lista do Planejamento Financeiro', () => {
  // fica de fora: g (projeto sem prefixo ARQ, INF ou SAN, que a lista não mostra); b e c (concluído, arquivado), d (pendente), o segundo plano de e, plano sem projeto, e f (o plano do projeto é o primeiro, em rascunho)
  assert.deepStrictEqual(planosDaCarteira(planos, projetos).map((p) => p.ID), ['1', '5', '11']);
});
test('listas vazias ou ausentes não quebram', () => {
  assert.deepStrictEqual(planosDaCarteira(null, null), []);
  assert.deepStrictEqual(planosDaCarteira(planos, []), []);
  assert.deepStrictEqual(planosDaCarteira([], projetos), []);
});

test('auditoria de setor: acusa plano e projeto com setor diferente da sigla do nome, e só olha projeto ativo da lista', () => {
  const { auditoriaDeSetor, setorPeloNome } = require('../src/utils/planosDaCarteira');
  assert.equal(setorPeloNome('inf-2026-3 Ponte'), 'Infraestrutura');
  assert.equal(setorPeloNome('Centro Especializado de Reabilitação'), '');
  const projetos = [
    { ID_Projeto: '1', Nome: 'ARQ-2026-1 Escola', Status: 'Em Andamento', Setor: 'Arquitetura' },
    { ID_Projeto: '2', Nome: 'INF-2026-2 Estrada', Status: 'Em Andamento', Setor: 'Infraestrutura' },
    { ID_Projeto: '3', Nome: 'SAN-2026-3 Rede', Status: 'Em Andamento', Setor: '' },
    { ID_Projeto: '4', Nome: 'ARQ-2025-9 Antigo', Status: 'Concluído', Setor: 'Saneamento' },
    { ID_Projeto: '5', Nome: 'ADM-2026-1 Interno', Status: 'Em Andamento', Setor: 'Arquitetura' },
    { ID_Projeto: '6', Nome: 'CENTRO ESPECIALIZADO DE REABILITAÇÃO', Status: 'Em Andamento', Setor: 'Arquitetura' },
  ];
  const planos = [
    { ID_Projeto: '1', Status: 'Aprovado', Setor: 'arquitetura' },
    { ID_Projeto: '2', Status: 'Aprovado', Setor: 'Saneamento' },
    { ID_Projeto: '6', Status: 'Rascunho', Setor: 'Arquitetura' },
  ];
  const r = auditoriaDeSetor(planos, projetos);
  assert.equal(r.conferidos, 4);
  assert.deepEqual(r.divergencias.map((d) => d.idProjeto), ['2', '3', '6']);
  assert.deepEqual(r.divergencias[0].motivos, ['setor do plano diferente da sigla']);
  assert.equal(r.divergencias[0].planoAprovado, true);
  assert.deepEqual(r.divergencias[1].motivos, ['projeto sem setor gravado']);
  assert.deepEqual(r.divergencias[2].motivos, ['nome sem sigla de setor']);
});
