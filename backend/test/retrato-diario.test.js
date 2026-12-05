// Retrato diário do relatório da semana. node --test
const test = require('node:test');
const assert = require('node:assert');
const { montarRetrato, statusEmBacklog } = require('../src/utils/retratoDiario');
const { gravarRetratoDiario } = require('../src/services/retratoService');

const HOJE = '2026-12-07';
const projetos = [
  { ID_Projeto: 'p1', Nome: 'ARQ-2026-1 A', Cliente: 'C1', Setor: 'Arquitetura', Status: 'Em Andamento' },
  { ID_Projeto: 'p2', Nome: 'SAN-30 B', Cliente: 'C2', Setor: 'Saneamento', Status: 'Em Andamento' },
  { ID_Projeto: 'p3', Nome: 'ARQ-2025-9 velho', Cliente: 'C3', Setor: 'Arquitetura', Status: 'Concluído' },
  { ID_Projeto: 'p9', Nome: 'PROPOSTAS DE LICITAÇÃO', Cliente: '', Setor: 'Arquitetura', Status: 'Em Andamento' },
  { ID_Projeto: 'p4', Nome: 'INF-2026-1 sem setor', Cliente: 'C4', Setor: '', Status: 'Em Andamento' },
];
const m = (id, proj, tipo, venc, status = 'em andamento') => ({ ID: id, ID_Projeto: proj, Tipo: tipo, Nome: id, Vencimento: venc, Status: status, Responsavel: 'Fulano', Atualizado_Em: '2026-12-07T08:00:00.000Z' });
const marcos = [
  m('a1', 'p1', 'Aprovação', '2026-12-01'),            // atrasada
  m('a2', 'p1', 'Aprovação', '2026-12-10'),            // a vencer
  m('a3', 'p1', 'Aprovação', '2027-02-01'),            // aberta, fora dos 15 dias
  m('a4', 'p1', 'Aprovação', '2026-11-01', 'backlog'), // backlog: não entra nos percentuais
  m('m1', 'p1', 'Medição', '2026-12-05'),              // atrasada
  m('s1', 'p2', 'Aprovação', '2026-12-20'),            // 13 dias: a vencer
  m('x3', 'p3', 'Medição', '2026-12-10'),              // projeto concluído: fora
  m('x9', 'p9', 'Aprovação', '2026-12-10'),            // não é projeto do Par: fora
];
const alertas = [
  { ID: 'l1', Tipo_Alerta: 'SEM_FASE', ID_Projeto: 'p1', Status: 'ativo', Link_ClickUp: 'https://app.clickup.com/t/1' },
  { ID: 'l2', Tipo_Alerta: 'SEM_TEMPO_ESTIMADO', ID_Projeto: 'p1', Status: 'ativo', Link_ClickUp: 'https://app.clickup.com/t/1' }, // mesma tarefa
  { ID: 'l3', Tipo_Alerta: 'SEM_FASE', ID_Projeto: 'p1', Status: 'ativo', Link_ClickUp: 'https://app.clickup.com/t/2' },
  { ID: 'l4', Tipo_Alerta: 'SEM_FASE', ID_Projeto: 'p2', Status: 'resolvido', Link_ClickUp: 'https://app.clickup.com/t/3' }, // resolvido: não conta
  { ID: 'l5', Tipo_Alerta: 'FATURA_VENCIDA', ID_Projeto: 'p1', Status: 'ativo', Link_ClickUp: '' }, // não é higiene
];
const plans = [{ Status: 'Pendente Aprovação', ID_Projeto: 'p1', Setor: 'Arquitetura', Nome_Projeto: 'ARQ-2026-1 A' }, { Status: 'Rejeitado', ID_Projeto: 'p2', Setor: 'Saneamento', Nome_Projeto: 'SAN-30 B' }];
const tarefasAbertas = { p1: { abertas: 40, semBacklog: 30 }, p2: { abertas: 10, semBacklog: 10 } };
const valor = (rows, setor, bloco, medida) => { const r = rows.find((x) => x.Setor === setor && x.Bloco === bloco && x.Medida === medida); return r ? Number(r.Valor) : undefined; };

test('contagem por setor: backlog fica fora dos percentuais, projeto concluído e lista que não é projeto não entram', () => {
  const { diaRows, marcoRows } = montarRetrato({ hoje: HOJE, projetos, marcos, planejamentos: plans, alertas, tarefasAbertas });
  assert.equal(valor(diaRows, 'Arquitetura', 'aprovacao', 'abertas'), 3);
  assert.equal(valor(diaRows, 'Arquitetura', 'aprovacao', 'atrasadas'), 1);
  assert.equal(valor(diaRows, 'Arquitetura', 'aprovacao', 'a_vencer_15'), 1);
  assert.equal(valor(diaRows, 'Arquitetura', 'aprovacao', 'backlog'), 1);
  assert.equal(valor(diaRows, 'Arquitetura', 'medicao', 'atrasadas'), 1);
  assert.equal(valor(diaRows, 'Saneamento', 'aprovacao', 'a_vencer_15'), 1);
  assert.ok(!marcoRows.some((r) => ['x3', 'x9'].includes(r.ID_Tarefa)));
  assert.equal(marcoRows.find((r) => r.ID_Tarefa === 'a4').Backlog, '1');
  assert.equal(marcoRows.find((r) => r.ID_Tarefa === 'a1').Atrasada, '1');
  assert.equal(marcoRows.find((r) => r.ID_Tarefa === 'a1').Dias, '-6');
});

test('zero também é dado: setor sem nada atrasado grava os zeros; projeto sem setor vira "Sem setor"', () => {
  const { diaRows } = montarRetrato({ hoje: HOJE, projetos, marcos, planejamentos: plans, alertas, tarefasAbertas });
  assert.equal(valor(diaRows, 'Sem setor', 'aprovacao', 'atrasadas'), 0);
  assert.equal(valor(diaRows, 'Saneamento', 'medicao', 'abertas'), 0);
  assert.equal(valor(diaRows, 'Saneamento', 'aprovacao', 'atrasadas'), 0);
});

test('planejamentos e cadastro: tarefa com duas pendências conta uma vez; resolvido e alerta que não é higiene ficam de fora', () => {
  const { diaRows } = montarRetrato({ hoje: HOJE, projetos, marcos, planejamentos: plans, alertas, tarefasAbertas });
  assert.equal(valor(diaRows, 'Arquitetura', 'planejamento', 'pendentes'), 1);
  assert.equal(valor(diaRows, 'Saneamento', 'planejamento', 'rejeitados'), 1);
  assert.equal(valor(diaRows, 'Arquitetura', 'cadastro', 'pendencias'), 3);
  assert.equal(valor(diaRows, 'Arquitetura', 'cadastro', 'tarefas_com_pendencia'), 2);
  assert.equal(valor(diaRows, 'Arquitetura', 'cadastro', 'projetos_com_pendencia'), 1);
  assert.equal(valor(diaRows, 'Arquitetura', 'cadastro', 'projetos_ativos'), 1);
  assert.equal(valor(diaRows, 'Arquitetura', 'cadastro_tipo', 'SEM_FASE'), 2);
  assert.equal(valor(diaRows, 'Saneamento', 'cadastro', 'pendencias'), 0);
  assert.equal(valor(diaRows, 'Arquitetura', 'tarefas', 'abertas'), 40);
  assert.equal(valor(diaRows, 'Arquitetura', 'tarefas', 'abertas_sem_backlog'), 30);
});

test('as linhas têm as mesmas chaves (o insert usa as colunas da primeira) e IDs únicos; nada de nome de pessoa', () => {
  const { diaRows, marcoRows } = montarRetrato({ hoje: HOJE, projetos, marcos, planejamentos: plans, alertas, tarefasAbertas });
  for (const rows of [diaRows, marcoRows]) {
    const chaves = JSON.stringify(Object.keys(rows[0]));
    assert.ok(rows.every((r) => JSON.stringify(Object.keys(r)) === chaves));
    assert.equal(new Set(rows.map((r) => r.ID)).size, rows.length);
  }
  assert.ok(!JSON.stringify(marcoRows).includes('Fulano'), 'responsável não vai para o retrato');
});

test('statusEmBacklog segue a regra do sincronizador', () => {
  assert.ok(statusEmBacklog('Backlog') && statusEmBacklog(' a planejar '));
  assert.ok(!statusEmBacklog('em andamento') && !statusEmBacklog(''));
});

function bancoFalso(tabelas) {
  const gravados = { Retrato_Marco: [], Retrato_Dia: [], Retrato_Controle: [] };
  return {
    gravados,
    async readSheet(t) { return t === 'Retrato_Controle' ? gravados.Retrato_Controle : (tabelas[t] || []); },
    async insertManyRows(t, rows) { if (tabelas.falharEm === t) throw new Error('banco fora'); gravados[t].push(...rows); },
    async insertRow(t, row) { gravados[t].push(row); },
  };
}
const AGORA = new Date('2026-12-07T09:30:00.000Z'); // 06:30 em Fortaleza, segunda de manhã
const tabelasOk = { Projetos_Contratos: projetos, Tarefas_Marco: marcos, Planejamentos: plans, Alertas: alertas };

test('grava uma vez por dia: a segunda chamada no mesmo dia não regrava', async () => {
  const db = bancoFalso(tabelasOk);
  const a = await gravarRetratoDiario({ db, tarefasAbertas, agora: AGORA });
  assert.equal(a.gravado, true);
  assert.equal(a.data, HOJE);
  assert.equal(db.gravados.Retrato_Controle.length, 1);
  const total = db.gravados.Retrato_Dia.length;
  const b = await gravarRetratoDiario({ db, tarefasAbertas, agora: new Date('2026-12-07T20:00:00.000Z') });
  assert.equal(b.gravado, false);
  assert.equal(b.motivo, 'ja_existe');
  assert.equal(db.gravados.Retrato_Dia.length, total);
});

test('sincronização velha (marcos de mais de 2 dias) não grava foto', async () => {
  const velhos = marcos.map((x) => ({ ...x, Atualizado_Em: '2026-12-01T08:00:00.000Z' }));
  const db = bancoFalso({ ...tabelasOk, Tarefas_Marco: velhos });
  const r = await gravarRetratoDiario({ db, tarefasAbertas, agora: AGORA });
  assert.equal(r.gravado, false);
  assert.equal(r.motivo, 'sincronizacao_velha');
  assert.equal(db.gravados.Retrato_Controle.length, 0);
});

test('falha no meio da gravação não marca o dia como feito (a próxima sincronização tenta de novo)', async () => {
  const db = bancoFalso({ ...tabelasOk, falharEm: 'Retrato_Dia' });
  await assert.rejects(() => gravarRetratoDiario({ db, tarefasAbertas, agora: AGORA }), /banco fora/);
  assert.equal(db.gravados.Retrato_Controle.length, 0);
});

test('o dia vira pela data de Fortaleza, não pela de Greenwich', async () => {
  const db = bancoFalso(tabelasOk);
  const r = await gravarRetratoDiario({ db, tarefasAbertas, agora: new Date('2026-12-08T02:30:00.000Z') }); // ainda 07/12 às 23:30 em Fortaleza
  assert.equal(r.data, '2026-12-07');
});

test('sincronização incompleta (lista do ClickUp falhou) não grava foto nem marca o dia', async () => {
  const db = bancoFalso(tabelasOk);
  const r = await gravarRetratoDiario({ db, tarefasAbertas, completa: false, agora: AGORA });
  assert.equal(r.gravado, false);
  assert.equal(r.motivo, 'sincronizacao_incompleta');
  assert.equal(db.gravados.Retrato_Controle.length, 0);
  assert.equal(db.gravados.Retrato_Dia.length, 0);
});

test('tarefa em backlog nunca sai marcada como atrasada (não se soma backlog por engano)', () => {
  const { marcoRows } = montarRetrato({ hoje: HOJE, projetos, marcos, planejamentos: plans, alertas, tarefasAbertas });
  const bl = marcoRows.find((r) => r.ID_Tarefa === 'a4');
  assert.equal(bl.Backlog, '1');
  assert.equal(bl.Atrasada, '0');
  assert.equal(bl.Dias, '-36', 'o prazo continua guardado para recalcular se o Beto decidir diferente');
});

test('projeto de teste não entra no retrato', () => {
  const comTeste = [...projetos, { ID_Projeto: 'p8', Nome: 'ARQ-TESTE NOTIFICACAO', Cliente: 'X', Setor: 'Arquitetura', Status: 'Em Andamento' }];
  const { marcoRows } = montarRetrato({ hoje: HOJE, projetos: comTeste, marcos: [...marcos, m('t8', 'p8', 'Medição', '2026-10-30')], planejamentos: plans, alertas, tarefasAbertas });
  assert.ok(!marcoRows.some((r) => r.ID_Tarefa === 't8'));
});

const { indicadoresDe, META } = require('../src/utils/retratoDiario');

test('cadastro e execução são blocos separados: tarefa atrasada/não iniciada vai para execução', () => {
  const al = [
    { ID: 'e1', Tipo_Alerta: 'TAREFA_ATRASADA', ID_Projeto: 'p1', Status: 'ativo', Link_ClickUp: 'https://app.clickup.com/t/9' },
    { ID: 'e2', Tipo_Alerta: 'TAREFA_NAO_INICIADA', ID_Projeto: 'p1', Status: 'ativo', Link_ClickUp: 'https://app.clickup.com/t/9' },
    { ID: 'e3', Tipo_Alerta: 'DAILY_SCRUM_PENDENTE', ID_Projeto: 'p1', Status: 'ativo', Link_ClickUp: 'https://app.clickup.com/t/10' },
    { ID: 'c1', Tipo_Alerta: 'SEM_FASE', ID_Projeto: 'p1', Status: 'ativo', Link_ClickUp: 'https://app.clickup.com/t/1' },
  ];
  const { diaRows } = montarRetrato({ hoje: HOJE, projetos, marcos, planejamentos: plans, alertas: al, tarefasAbertas });
  assert.equal(valor(diaRows, 'Arquitetura', 'cadastro', 'pendencias'), 1);
  assert.equal(valor(diaRows, 'Arquitetura', 'execucao', 'pendencias'), 3);
  assert.equal(valor(diaRows, 'Arquitetura', 'execucao', 'tarefas_com_pendencia'), 2);
  assert.equal(valor(diaRows, 'Arquitetura', 'execucao_tipo', 'TAREFA_ATRASADA'), 1);
  assert.equal(valor(diaRows, 'Arquitetura', 'cadastro_tipo', 'TAREFA_ATRASADA'), undefined);
});

test('indicadores em percentual do total do setor: 1 atrasada de 3 abertas, e o cadastro sobre as tarefas abertas', () => {
  const { diaRows } = montarRetrato({ hoje: HOJE, projetos, marcos, planejamentos: plans, alertas, tarefasAbertas });
  const i = indicadoresDe(diaRows);
  assert.equal(i.porSetor.Arquitetura.aprovacao.abertas, 3);
  assert.equal(i.porSetor.Arquitetura.aprovacao.atrasadas, 1);
  assert.equal(i.porSetor.Arquitetura.aprovacao.pct, 33.3);
  assert.equal(i.porSetor.Arquitetura.cadastro.tarefasComPendencia, 2);
  assert.equal(i.porSetor.Arquitetura.cadastro.pct, 6.7); // 2 de 30 tarefas sem backlog
  assert.equal(i.total.aprovacao.abertas, 4); // 3 de Arquitetura + 1 de Saneamento
  assert.equal(i.total.planejamento.parados, 2);
  assert.deepEqual(i.meta, META);
  assert.equal(META.atrasadas_pct_max, 5);
});

test('sem total para dividir o percentual fica nulo (não vira zero nem NaN)', () => {
  const { diaRows } = montarRetrato({ hoje: HOJE, projetos, marcos, planejamentos: plans, alertas });
  const i = indicadoresDe(diaRows, {});
  assert.equal(i.porSetor.Arquitetura.cadastro.pct, null);
  assert.equal(i.porSetor.Saneamento.medicao.pct, null, 'Saneamento não tem medição aberta');
});

test('o total de tarefas da última foto serve de denominador', () => {
  const { diaRows } = montarRetrato({ hoje: HOJE, projetos, marcos, planejamentos: plans, alertas });
  const i = indicadoresDe(diaRows, { Arquitetura: 40, Saneamento: 10 });
  assert.equal(i.porSetor.Arquitetura.cadastro.pct, 5);
  assert.equal(i.total.cadastro.tarefasAbertas, 50);
});
