// Reconstrução do passado das Aprovações e Medições. node --test
const test = require('node:test');
const assert = require('node:assert');
const { extrairHistorico, segundasRecentes, reconstruirPassado } = require('../src/utils/retratoPassado');
const { gravarReconstrucao, MARCA_RECONSTRUCAO } = require('../src/services/retratoService');

const ms = (iso) => String(Date.parse(iso));
const projeto = { ID_Projeto: 'p1', Nome: 'ARQ-2026-1 A', Cliente: 'C1', Setor: 'Arquitetura', Status: 'Em Andamento' };
const tk = (id, tipo, criada, venc, fechada = null, status = 'em andamento') => ({
  id, name: id, custom_item_id: tipo, date_created: ms(criada), due_date: ms(venc), status: { status }, ...(fechada ? { date_closed: ms(fechada), _fechada: true } : {}),
});
const opcoes = { estaFechada: (t) => !!t._fechada, emBacklog: (t) => t.status.status === 'backlog' };

test('segundas recentes: as últimas N segundas antes de hoje, da mais antiga para a mais nova', () => {
  // 05/12/2026 é sábado; a segunda da semana é 30/11
  assert.deepEqual(segundasRecentes('2026-12-05', 3), ['2026-11-16', '2026-11-23', '2026-11-30']);
  // numa segunda, a segunda de hoje não entra (já tem a foto real)
  assert.deepEqual(segundasRecentes('2026-12-07', 2), ['2026-11-23', '2026-11-30']);
});

test('extrairHistorico guarda Aprovação e Medição, abertas e fechadas; ignora outros tipos e tarefa sem prazo ou sem data de fechamento', () => {
  const tasks = [
    tk('a', 1018, '2026-10-01T12:00:00Z', '2026-11-10T12:00:00Z'),
    tk('b', 1006, '2026-10-01T12:00:00Z', '2026-11-10T12:00:00Z', '2026-11-20T12:00:00Z'),
    tk('c', 9999, '2026-10-01T12:00:00Z', '2026-11-10T12:00:00Z'),
    { ...tk('d', 1018, '2026-10-01T12:00:00Z', '2026-11-10T12:00:00Z'), due_date: null },
    { ...tk('e', 1018, '2026-10-01T12:00:00Z', '2026-11-10T12:00:00Z'), _fechada: true }, // fechada sem data nenhuma
    tk('f', 1018, '2026-10-01T12:00:00Z', '2026-11-10T12:00:00Z', null, 'backlog'),
  ];
  const r = extrairHistorico(tasks, projeto, opcoes);
  assert.deepEqual(r.map((x) => x.ID), ['a', 'b', 'f']);
  assert.equal(r[1].Tipo, 'Medição');
  assert.equal(r[2].backlog, true);
  assert.equal(r[0].Vencimento, '2026-11-10');
});

test('estoque de cada segunda: aberta antes e fechada depois conta; criada depois ou fechada antes não conta; tarefa hoje em backlog conta como as outras', () => {
  const tasks = extrairHistorico([
    tk('aberta-atrasada', 1018, '2026-10-01T12:00:00Z', '2026-11-10T12:00:00Z'),                       // sempre aberta, venceu 10/11
    tk('fechou-dia-25', 1018, '2026-10-01T12:00:00Z', '2026-11-10T12:00:00Z', '2026-11-25T12:00:00Z'), // aberta em 16/11 e 23/11; fechada em 30/11
    tk('nasceu-dia-27', 1018, '2026-11-27T12:00:00Z', '2026-12-10T12:00:00Z'),                          // só existe em 30/11
    tk('backlog', 1018, '2026-10-01T12:00:00Z', '2026-11-10T12:00:00Z', null, 'backlog'),
  ], projeto, opcoes);
  const { diaRows, datas } = reconstruirPassado({ hoje: '2026-12-05', semanas: 3, tarefas: tasks, projetos: [projeto] });
  assert.deepEqual(datas, ['2026-11-16', '2026-11-23', '2026-11-30']);
  const v = (d, m) => Number(diaRows.find((x) => x.Data === d && x.Setor === 'Arquitetura' && x.Bloco === 'aprovacao' && x.Medida === m).Valor);
  assert.equal(v('2026-11-16', 'abertas'), 3);
  assert.equal(v('2026-11-16', 'atrasadas'), 3);
  assert.equal(v('2026-11-23', 'abertas'), 3);
  assert.equal(v('2026-11-30', 'abertas'), 3); // aberta-atrasada + backlog + nasceu-dia-27
  assert.equal(v('2026-11-30', 'atrasadas'), 2);
  assert.equal(v('2026-11-30', 'a_vencer_15'), 1);
});

test('só as medidas reconstruíveis saem (nada de zero falso em cadastro, planejamento ou tarefas) e tudo vem marcado como reconstruído', () => {
  const tasks = extrairHistorico([tk('x', 1018, '2026-10-01T12:00:00Z', '2026-11-10T12:00:00Z')], projeto, opcoes);
  const { diaRows, marcoRows } = reconstruirPassado({ hoje: '2026-12-05', semanas: 2, tarefas: tasks, projetos: [projeto] });
  assert.ok(diaRows.every((r) => ['aprovacao', 'medicao'].includes(r.Bloco)));
  assert.ok(diaRows.every((r) => r.Origem === 'reconstruido') && marcoRows.every((r) => r.Origem === 'reconstruido'));
});

test('dia que já tem foto verdadeira não é reconstruído', () => {
  const tasks = extrairHistorico([tk('x', 1018, '2026-10-01T12:00:00Z', '2026-11-10T12:00:00Z')], projeto, opcoes);
  const { datas } = reconstruirPassado({ hoje: '2026-12-05', semanas: 3, tarefas: tasks, projetos: [projeto], datasComFotoReal: new Set(['2026-11-23']) });
  assert.deepEqual(datas, ['2026-11-16', '2026-11-30']);
});

function bancoFalso(controleInicial = []) {
  const g = { Retrato_Marco: [], Retrato_Dia: [], Retrato_Controle: [...controleInicial] };
  return { g, async readSheet(t) { return g[t] || (t === 'Projetos_Contratos' ? [projeto] : []); }, async insertManyRows(t, r) { g[t].push(...r); }, async insertRow(t, r) { g[t].push(r); } };
}
const tarefas = extrairHistorico([tk('x', 1018, '2026-10-01T12:00:00Z', '2026-11-10T12:00:00Z')], projeto, opcoes);
const AGORA = new Date('2026-12-05T22:00:00Z');

test('a reconstrução roda uma vez só: grava, marca e na segunda vez não faz nada', async () => {
  const db = bancoFalso();
  const a = await gravarReconstrucao({ db, tarefas, agora: AGORA });
  assert.equal(a.gravado, true);
  assert.ok(db.g.Retrato_Controle.some((c) => c.Data === MARCA_RECONSTRUCAO));
  const total = db.g.Retrato_Dia.length;
  const b = await gravarReconstrucao({ db, tarefas, agora: AGORA });
  assert.equal(b.gravado, false);
  assert.equal(b.motivo, 'ja_existe');
  assert.equal(db.g.Retrato_Dia.length, total);
});

test('com lista do ClickUp que falhou, ou sem tarefas, não reconstrói nem marca', async () => {
  const db = bancoFalso();
  assert.equal((await gravarReconstrucao({ db, tarefas, completa: false, agora: AGORA })).motivo, 'sincronizacao_incompleta');
  assert.equal((await gravarReconstrucao({ db, tarefas: [], agora: AGORA })).motivo, 'sem_tarefas');
  assert.equal(db.g.Retrato_Controle.length, 0);
});

test('foto verdadeira já gravada no dia protege esse dia', async () => {
  const db = bancoFalso([{ Data: '2026-11-30' }]);
  const r = await gravarReconstrucao({ db, tarefas, agora: AGORA, semanas: 2 });
  assert.ok(!r.datas.includes('2026-11-30'));
});
