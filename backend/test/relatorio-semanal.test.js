// Relatório semanal: Aprovações e Medições em atraso ou a vencer em 15 dias, por setor e cliente (05/12/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
const R = require('../src/utils/relatorioSemanal');

const HOJE = '2026-12-05';
const projetos = [
  { ID_Projeto: 'p1', Nome: 'ARQ Ginásio', Cliente: 'Juazeiro', Setor: 'Arquitetura' },
  { ID_Projeto: 'p2', Nome: 'ARQ Praça', Cliente: 'Barro Vermelho', Setor: 'Arquitetura' },
  { ID_Projeto: 'p3', Nome: 'SAN Lajedão', Cliente: 'Embasa', Setor: 'Saneamento' },
];
const marco = (id, p, tipo, venc, extra = {}) => ({ ID: id, ID_Projeto: p, Tipo: tipo, Nome: 'T' + id, Vencimento: venc, Status: 'em andamento', Responsavel: 'Ana', Link_ClickUp: 'u', ...extra });

test('extrairMarcos: só Aprovação (1018) e Medição (1006) abertas e com prazo; data no fuso de Fortaleza', () => {
  const ms = (iso) => Date.parse(iso);
  const tasks = [
    { id: 'a', custom_item_id: 1018, name: 'APROVAÇÃO', due_date: String(ms('2026-12-10T12:00:00Z')), status: { status: 'análise' }, assignees: [{ username: 'Ana' }] },
    { id: 'b', custom_item_id: 1006, name: 'MEDIÇÃO', due_date: String(ms('2026-12-11T01:00:00Z')), status: { status: 'x' }, assignees: [] },
    { id: 'c', custom_item_id: 1017, name: 'Terceirização', due_date: String(ms('2026-12-10T12:00:00Z')) },
    { id: 'd', custom_item_id: 1018, name: 'sem prazo' },
    { id: 'e', custom_item_id: 1006, name: 'fechada', due_date: String(ms('2026-12-10T12:00:00Z')), status: { status: 'concluído' } },
    { id: 'f', name: 'tarefa comum', due_date: String(ms('2026-12-10T12:00:00Z')) },
  ];
  const r = R.extrairMarcos(tasks, { ID_Projeto: 'p1' }, { estaFechada: (t) => t.status && t.status.status === 'concluído' });
  assert.deepEqual(r.map((x) => [x.ID, x.Tipo]), [['a', 'Aprovação'], ['b', 'Medição']]);
  assert.equal(r[0].Vencimento, '2026-12-10');
  assert.equal(r[1].Vencimento, '2026-12-10', '01:00 UTC ainda é dia 10 em Fortaleza (UTC-3)');
  assert.equal(r[0].Responsavel, 'Ana');
});

test('agrupa por setor e cliente; atrasadas e até 15 dias; passou de 15 dias fica de fora', () => {
  const marcos = [
    marco('1', 'p1', 'Aprovação', '2026-12-01'), // atrasada 4 dias
    marco('2', 'p1', 'Aprovação', '2026-12-20'), // 15 dias: entra
    marco('3', 'p1', 'Aprovação', '2026-12-21'), // 16 dias: fora
    marco('4', 'p2', 'Aprovação', '2026-12-08'),
    marco('5', 'p3', 'Aprovação', '2026-12-06'),
    marco('6', 'p1', 'Medição', '2026-12-07'),
  ];
  const rel = R.montarRelatorio({ hoje: HOJE, projetos, marcos, planejamentos: [], alertas: [] });
  assert.deepEqual(rel.aprovacoes.map((s) => s.setor), ['Arquitetura', 'Saneamento']);
  const arq = rel.aprovacoes[0];
  assert.deepEqual(arq.clientes.map((c) => c.cliente), ['Barro Vermelho', 'Juazeiro']);
  const juazeiro = arq.clientes[1].itens;
  assert.deepEqual(juazeiro.map((i) => [i.tarefa, i.dias, i.situacao]), [['T1', -4, 'Atrasada'], ['T2', 15, 'A vencer']]);
  assert.equal(rel.medicoes.length, 1);
  assert.equal(rel.medicoes[0].clientes[0].itens[0].tarefa, 'T6');
});

test('tarefa de projeto fora da visão do usuário não aparece', () => {
  const rel = R.montarRelatorio({ hoje: HOJE, projetos: [projetos[2]], marcos: [marco('1', 'p1', 'Aprovação', '2026-12-01'), marco('5', 'p3', 'Aprovação', '2026-12-06')], planejamentos: [], alertas: [] });
  assert.deepEqual(rel.aprovacoes.map((s) => s.setor), ['Saneamento']);
});

test('persistentes: alerta ativo limpado, a partir da 2ª semana (7 dias ou mais depois da 1ª limpeza)', () => {
  const reg = (em) => JSON.stringify([{ id: 'u1', nome: 'Cássio', em }]);
  const alertas = [
    { ID_Projeto: 'p1', Status: 'ativo', Tipo_Alerta: 'SEM_FASE', Mensagem: 'm1', Visto_Registro: reg('2026-11-26T12:00:00Z') }, // 9 dias: 2ª semana
    { ID_Projeto: 'p1', Status: 'ativo', Tipo_Alerta: 'SEM_FASE', Mensagem: 'm2', Visto_Registro: reg('2026-12-02T12:00:00Z') }, // 3 dias: 1ª semana
    { ID_Projeto: 'p1', Status: 'Resolvido', Tipo_Alerta: 'SEM_FASE', Mensagem: 'm3', Visto_Registro: reg('2026-11-01T12:00:00Z') }, // resolvido: sai
    { ID_Projeto: 'p1', Status: 'ativo', Tipo_Alerta: 'SEM_FASE', Mensagem: 'm4', Visto_Registro: reg('2026-11-14T12:00:00Z') }, // 21 dias: 4ª semana
    { ID_Projeto: 'p1', Status: 'ativo', Tipo_Alerta: 'SEM_FASE', Mensagem: 'm5', Visto_Registro: '' },
  ];
  const rel = R.montarRelatorio({ hoje: HOJE, projetos, marcos: [], planejamentos: [], alertas });
  assert.deepEqual(rel.persistentes.map((p) => [p.mensagem, p.semanas]), [['m4', 4], ['m1', 2]]);
  assert.equal(rel.persistentes[0].limpadoPor, 'Cássio');
});

test('cadastro: conta só higiene de cadastro ativa por projeto; planejamentos pendentes e rejeitados', () => {
  const alertas = [
    { ID_Projeto: 'p1', Status: 'ativo', Tipo_Alerta: 'SEM_FASE' }, { ID_Projeto: 'p1', Status: 'ativo', Tipo_Alerta: 'SEM_FASE' },
    { ID_Projeto: 'p1', Status: 'ativo', Tipo_Alerta: 'SEM_RESPONSAVEL' }, { ID_Projeto: 'p1', Status: 'ativo', Tipo_Alerta: 'MARGEM_ABAIXO_MINIMO' },
  ];
  const plans = [
    { ID_Projeto: 'p1', Status: 'Pendente Aprovação', Nome_Projeto: 'ARQ Ginásio', Setor: 'Arquitetura', Cliente: 'Juazeiro' },
    { ID_Projeto: 'p2', Status: 'Rejeitado', Nome_Projeto: 'ARQ Praça', Setor: 'Arquitetura', Cliente: 'Barro Vermelho' },
    { ID_Projeto: 'p3', Status: 'Aprovado', Nome_Projeto: 'SAN', Setor: 'Saneamento' },
  ];
  const rel = R.montarRelatorio({ hoje: HOJE, projetos, marcos: [], planejamentos: plans, alertas });
  assert.equal(rel.cadastro.length, 1);
  assert.equal(rel.cadastro[0].total, 3);
  assert.deepEqual(rel.cadastro[0].porTipo, { SEM_FASE: 2, SEM_RESPONSAVEL: 1 });
  assert.equal(rel.planejamentos.pendentes.length, 1);
  assert.equal(rel.planejamentos.rejeitados.length, 1);
});

test('persistentes: perfil que não é Diretoria só vê o que é destinado a ele', () => {
  const reg = JSON.stringify([{ id: 'u1', nome: 'X', em: '2026-11-10T12:00:00Z' }]);
  const alertas = [
    { ID_Projeto: 'p1', Status: 'ativo', Tipo_Alerta: 'SEM_FASE', Mensagem: 'doPO', Setor_Destino: 'PO', Visto_Registro: reg },
    { ID_Projeto: 'p1', Status: 'ativo', Tipo_Alerta: 'PRAZO_ALTERADO', Mensagem: 'doFinanceiro', Setor_Destino: 'Financeiro', Visto_Registro: reg },
  ];
  const como = (perfil) => R.montarRelatorio({ hoje: HOJE, projetos, marcos: [], planejamentos: [], alertas, perfil }).persistentes.map((p) => p.mensagem);
  assert.deepEqual(como('PO'), ['doPO']);
  assert.deepEqual(como('Diretoria').sort(), ['doFinanceiro', 'doPO']);
});

test('ehProjetoDeTeste: pega ARQ-TESTE, não pega nome que só contém as letras', () => {
  const { ehProjetoDeTeste } = require('../src/utils/relatorioSemanal');
  assert.ok(ehProjetoDeTeste({ Nome: 'ARQ-TESTE NOTIFICACAO' }));
  assert.ok(ehProjetoDeTeste({ Nome: 'SAN-99 teste' }));
  assert.ok(!ehProjetoDeTeste({ Nome: 'ARQ-2026-1 TESTEMUNHO DO RIO' }));
  assert.ok(!ehProjetoDeTeste({ Nome: 'ARQ-2026-2 AGÊNCIA DE CORREIOS DE MARABÁ' }));
  assert.ok(!ehProjetoDeTeste({}));
});
