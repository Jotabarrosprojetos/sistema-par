// "Trazer medições do físico": só acrescenta, vincula as existentes por nome, não cria em projeto antigo. node --test
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/services/fisicoFinanceiroMedicoes');

const ms = (iso) => String(Date.parse(iso + 'T12:00:00Z'));
const tarefa = (id, nome, extra = {}) => ({ id, name: nome, custom_item_id: 1006, due_date: ms('2026-12-20'), ...extra });
const PROJ = { ID_Projeto: 'P1', ID_ClickUp: 'L1' };
const PLANO_NOVO = { ID_Projeto: 'P1', Status: 'Aprovado', Aprovado_Em: '2026-12-03T10:00:00Z' };
const PLANO_VELHO = { ID_Projeto: 'P1', Status: 'Aprovado', Aprovado_Em: '2026-10-03T10:00:00Z' };
function banco({ medicoes = [], planos = [PLANO_NOVO] } = {}) {
  const g = { inseriu: [], atualizou: [] };
  return { g,
    readSheet: async (n) => ({ Projetos_Contratos: [PROJ], Planejamentos: planos, Medicoes: medicoes }[n] || []),
    insertRow: async (n, l) => { g.inseriu.push([n, l]); },
    updateRowById: async (n, campo, valor, l) => { g.atualizou.push([n, campo, valor, l]); } };
}
const planejar = (db, tarefas, extra = {}) => M.planejarTrazerMedicoes({ db, lerTarefas: async () => tarefas, idProjeto: 'P1', ...extra });

test('por padrão NÃO cria medição: tarefa sem linha fica só como pendência de vínculo', async () => {
  const p = await planejar(banco(), [tarefa('a', 'MEDIÇÃO 1')]);
  assert.equal(p.criar.length, 0);
  const db = banco();
  assert.deepEqual(await M.aplicarTrazerMedicoes({ db, plano: p }), { criadas: 0, vinculadas: 0 });
  assert.equal(db.g.inseriu.length, 0);
});

test('com permitirCriar (desligado por padrão): tarefa sem linha vira medição com valor zerado, nome, data e ID da tarefa', async () => {
  const p = await planejar(banco(), [tarefa('a', 'MEDIÇÃO 1')], { permitirCriar: true });
  assert.equal(p.criar.length, 1);
  const m = p.criar[0].medicao;
  assert.equal(m.Etapa, 'MEDIÇÃO 1');
  assert.equal(m.ID_Tarefa_ClickUp, 'a');
  assert.equal(m.Data_Previsao, '2026-12-20');
  assert.equal(m.Valor, '0,00');
  assert.equal(m.Status_Financeiro, 'Pendente');
  assert.equal('OC' in m, false, 'não manda coluna que pode não existir');
});

test('medição que já existe sem ID e tem o mesmo nome (sem acento nem caixa) só recebe o ID: valor, NF e data ficam como estão', async () => {
  const existente = { ID_Medicao: 'm1', ID_Projeto: 'P1', Etapa: 'medicao 1', Valor: '10.000,00', Nr_NF: '55', ID_Tarefa_ClickUp: '' };
  const db = banco({ medicoes: [existente] });
  const p = await planejar(db, [tarefa('a', 'MEDIÇÃO 1')]);
  assert.equal(p.criar.length, 0);
  assert.equal(p.vincular.length, 1);
  const r = await M.aplicarTrazerMedicoes({ db, plano: p });
  assert.deepEqual(r, { criadas: 0, vinculadas: 1 });
  assert.deepEqual(db.g.atualizou[0][3], { ID_Tarefa_ClickUp: 'a' }, 'só o ID é regravado: valor, NF e data nem entram na escrita')
  assert.equal(db.g.inseriu.length, 0);
});

test('tarefa já ligada a uma medição não duplica; rodar de novo não faz nada', async () => {
  const db = banco({ medicoes: [{ ID_Medicao: 'm1', ID_Projeto: 'P1', Etapa: 'x', ID_Tarefa_ClickUp: 'a' }] });
  const p = await planejar(db, [tarefa('a', 'MEDIÇÃO 1')]);
  assert.deepEqual([p.criar.length, p.vincular.length, p.jaLigadas], [0, 0, 1]);
  assert.deepEqual(await M.aplicarTrazerMedicoes({ db, plano: p }), { criadas: 0, vinculadas: 0 });
});

test('duas tarefas com o mesmo nome não disputam a mesma medição: a segunda vira medição nova', async () => {
  const db = banco({ medicoes: [{ ID_Medicao: 'm1', ID_Projeto: 'P1', Etapa: 'Medição', ID_Tarefa_ClickUp: '' }] });
  const p = await planejar(db, [tarefa('a', 'Medição'), tarefa('b', 'Medição')], { permitirCriar: true });
  assert.equal(p.vincular.length, 1);
  assert.equal(p.criar.length, 1);
});

test('projeto anterior à linha de corte: só vincula o que existe, nunca cria medição nova', async () => {
  const db = banco({ planos: [PLANO_VELHO], medicoes: [{ ID_Medicao: 'm1', ID_Projeto: 'P1', Etapa: 'Medição 1', ID_Tarefa_ClickUp: '' }] });
  const p = await planejar(db, [tarefa('a', 'Medição 1'), tarefa('b', 'Medição 2')], { permitirCriar: true });
  assert.equal(p.regraVale, false);
  assert.equal(p.vincular.length, 1);
  assert.equal(p.criar.length, 0);
});

test('subtarefa, tarefa arquivada e outro tipo de tarefa não viram medição', async () => {
  const p = await planejar(banco(), [tarefa('a', 'M', { parent: 'x' }), tarefa('b', 'M', { archived: true }), tarefa('c', 'Terc', { custom_item_id: 1017 })], { permitirCriar: true });
  assert.equal(p.criar.length, 0);
});

test('resumo para a tela traz nomes e datas, sem as linhas inteiras; projeto inexistente ou sem lista não grava', async () => {
  const p = await planejar(banco(), [tarefa('a', 'MEDIÇÃO 1')], { permitirCriar: true });
  const r = M.resumo(p);
  assert.deepEqual(r.criar, [{ id: 'a', nome: 'MEDIÇÃO 1', data: '2026-12-20' }]);
  assert.deepEqual(await M.planejarTrazerMedicoes({ db: banco(), lerTarefas: async () => [], idProjeto: 'X' }), { encontrado: false });
  const semLista = await M.planejarTrazerMedicoes({ db: { readSheet: async (n) => (n === 'Projetos_Contratos' ? [{ ID_Projeto: 'P9', ID_ClickUp: '' }] : []) }, lerTarefas: async () => { throw new Error('não deveria ler'); }, idProjeto: 'P9' });
  assert.equal(semLista.criar.length, 0);
});
