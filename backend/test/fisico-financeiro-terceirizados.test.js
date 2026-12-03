// Terceirizações do físico x terceirizados planejados no plano financeiro (idTarefa dentro do Dados_JSON). node --test
const test = require('node:test');
const assert = require('node:assert');
const T = require('../src/services/fisicoFinanceiroTerceirizados');

const PROJ = { ID_Projeto: 'P1', ID_ClickUp: 'L1', Setor: 'Arquitetura' };
const plano = (terc, extra = {}) => ({ ID_Projeto: 'P1', Status: 'Aprovado', Aprovado_Em: '2026-12-03T10:00:00Z', Dados_JSON: JSON.stringify({ terceirizados: terc }), ...extra });
const fis = (id, extra = {}) => ({ id, name: 'Terc ' + id, custom_item_id: 1017, ...extra });
const banco = (planos) => ({ readSheet: async (n) => ({ Projetos_Contratos: [PROJ], Planejamentos: planos }[n] || []) });
const rodar = (planos, tarefas, extra = {}) => T.verificarTerceirizadosDoProjeto({ idProjeto: 'P1', db: banco(planos), lerTarefas: async () => tarefas, ...extra });

test('tudo ligado: consistente; subtarefa (pendência) não conta como terceirização', async () => {
  const r = await rodar([plano([{ servico: 'A', idTarefa: 'f1' }])], [fis('f1'), fis('p1', { parent: 'f1' })]);
  assert.equal(r.inconsistente, false);
  assert.equal(r.alertar, false);
});

test('terceirização nova no físico, sem item no plano: inconsistente e alerta', async () => {
  const r = await rodar([plano([{ servico: 'A', idTarefa: 'f1' }])], [fis('f1'), fis('f2')]);
  assert.equal(r.inconsistente, true);
  assert.deepEqual(r.novas.map((t) => t.id), ['f2']);
  assert.equal(r.alertar, true);
});

test('terceirização excluída no físico: o item planejado fica sem tarefa', async () => {
  const r = await rodar([plano([{ servico: 'A', idTarefa: 'f1' }, { servico: 'B', idTarefa: 'sumiu' }])], [fis('f1')]);
  assert.equal(r.inconsistente, true);
  assert.deepEqual(r.excluidas.map((l) => l.nome), ['B']);
});

test('item do plano sem idTarefa (plano antigo ou digitado à mão) não gera falso alerta: vai para "sem vínculo"', async () => {
  const r = await rodar([plano([{ servico: 'A' }])], []);
  assert.equal(r.inconsistente, false);
  assert.deepEqual(r.semVinculo.map((l) => l.nome), ['A']);
});

test('mudar fornecedor, custo ou valor de referência do item não muda nada', async () => {
  const r = await rodar([plano([{ servico: 'A', idTarefa: 'f1', fornecedor: 'Outro', custo: '999', valorRef: '1' }])], [fis('f1')]);
  assert.equal(r.inconsistente, false);
});

test('vale o plano aprovado mais recente; plano em aprovação não conta', async () => {
  const antigo = plano([{ servico: 'A', idTarefa: 'f1' }], { Aprovado_Em: '2026-12-03T10:00:00Z' });
  const novo = plano([{ servico: 'A', idTarefa: 'f1' }, { servico: 'B', idTarefa: 'f2' }], { Aprovado_Em: '2026-12-09T10:00:00Z' });
  const emAprovacao = plano([], { Status: 'Pendente Aprovação', Criado_Em: '2026-12-12' });
  const r = await rodar([antigo, novo, emAprovacao], [fis('f1'), fis('f2')]);
  assert.equal(r.inconsistente, false);
});

test('plano anterior à linha de corte: só informação, sem alerta e sem ler o ClickUp quando pedido', async () => {
  let leu = false;
  const antigo = [plano([], { Aprovado_Em: '2026-11-01T10:00:00Z' })];
  const r = await T.verificarTerceirizadosDoProjeto({ idProjeto: 'P1', soSeRegraVale: true, db: banco(antigo), lerTarefas: async () => { leu = true; return []; } });
  assert.equal(r.alertar, false);
  assert.equal(leu, false);
  const info = await rodar(antigo, [fis('f1')]);
  assert.equal(info.inconsistente, true, 'a comparação continua aparecendo para a auditoria');
  assert.equal(info.alertar, false);
});

test('Dados_JSON quebrado ou sem terceirizados não derruba a conferência', async () => {
  const quebrado = [{ ...plano([]), Dados_JSON: '{nao e json' }];
  const r = await rodar(quebrado, [fis('f1')]);
  assert.deepEqual(r.novas.map((t) => t.id), ['f1']);
});

test('tarefasDoFisico lista só terceirização de verdade (sem subtarefa) para o PO escolher', async () => {
  const r = await T.tarefasDoFisico({ idProjeto: 'P1', tipo: 1017, db: banco([]), lerTarefas: async () => [fis('f1', { due_date: String(Date.parse('2026-12-10T12:00:00Z')) }), fis('p1', { parent: 'f1' }), { id: 'm', name: 'M', custom_item_id: 1006 }] });
  assert.deepEqual(r.tarefas.map((t) => [t.id, t.data]), [['f1', '2026-12-10']]);
  assert.equal((await T.tarefasDoFisico({ idProjeto: 'X', tipo: 1017, db: banco([]), lerTarefas: async () => [] })).encontrado, false);
});

// ── Medições do cronograma do plano x tarefas de Medição do físico (mesma regra, tipo 1006) ──
const med = (id, extra = {}) => ({ id, name: 'Medição ' + id, custom_item_id: 1006, due_date: String(Date.parse('2026-12-20T12:00:00Z')), ...extra });
const planoMed = (itens, extra = {}) => plano([], { Dados_JSON: JSON.stringify({ medicoes: itens, terceirizados: [] }), ...extra });
const rodarMed = (planos, tarefas) => T.verificarMedicoesDoPlano({ idProjeto: 'P1', db: banco(planos), lerTarefas: async () => tarefas });

test('medições: etapa do cronograma ligada à tarefa de Medição bate; terceirização não conta como medição', async () => {
  const r = await rodarMed([planoMed([{ etapa: 'M1', idTarefa: 'm1', dataPrevisao: '2026-12-20' }])], [med('m1'), fis('t1')]);
  assert.equal(r.inconsistente, false);
  assert.equal(r.alertar, false);
});

test('medições: tarefa de Medição nova sem etapa no plano alerta; etapa cuja tarefa sumiu fica inconsistente', async () => {
  const nova = await rodarMed([planoMed([{ etapa: 'M1', idTarefa: 'm1' }])], [med('m1'), med('m2')]);
  assert.deepEqual(nova.novas.map((t) => t.id), ['m2']);
  assert.equal(nova.alertar, true);
  const sumiu = await rodarMed([planoMed([{ etapa: 'M1', idTarefa: 'm1' }, { etapa: 'M9', idTarefa: 'x' }])], [med('m1')]);
  assert.deepEqual(sumiu.excluidas.map((l) => l.nome), ['M9']);
});

test('medições: só a data mudou é normal (vai para a lista de mudança de data) e etapa sem idTarefa não gera falso alerta', async () => {
  const r = await rodarMed([planoMed([{ etapa: 'M1', idTarefa: 'm1', dataPrevisao: '2026-12-10' }, { etapa: 'Antiga' }])], [med('m1')]);
  assert.equal(r.inconsistente, false);
  assert.equal(r.dataMudou.length, 1);
  assert.deepEqual(r.semVinculo.map((l) => l.nome), ['Antiga']);
});

test('tarefasDoFisico no tipo Medição lista só medição', async () => {
  const r = await T.tarefasDoFisico({ idProjeto: 'P1', tipo: 1006, db: banco([]), lerTarefas: async () => [med('m1'), fis('t1'), med('m2', { parent: 'm1' })] });
  assert.deepEqual(r.tarefas.map((t) => t.id), ['m1']);
});
