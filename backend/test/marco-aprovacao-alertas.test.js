// Alerta de medição sem aprovação anterior concluída (regra marco → aprovação → medição). node --test
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/services/marcoAprovacaoAlertas');

const PROJ = { ID_Projeto: 'P1', ID_ClickUp: 'L1', Nome: 'Correios de Chaves', Status: 'Em Andamento' };
const med = (extra = {}) => ({ ID_Medicao: 'm1', ID_Projeto: 'P1', Etapa: 'Medição executivo', ID_Tarefa_ClickUp: 'T-MED', Data_Previsao: '2026-12-11', Status_Financeiro: 'Pendente', ...extra });
const banco = (medicoes) => ({ readSheet: async (n) => (n === 'Medicoes' ? medicoes : []) });
const tarefas = (aprovacaoStatus) => ({
  'T-MED': { id: 'T-MED', custom_item_id: 1006, dependencies: [{ task_id: 'T-MED', depends_on: 'T-APR' }, { task_id: 'OUTRA', depends_on: 'T-MED' }] },
  'T-APR': { id: 'T-APR', name: 'APROVAÇÃO EXTERNA 02', custom_item_id: 1018, status: { status: aprovacaoStatus, type: aprovacaoStatus === 'concluído' ? 'closed' : 'custom' } },
});
const rodar = (medicoes, ts, extra = {}) => M.alertasMedicaoSemAprovacao({ db: banco(medicoes), lerTarefa: async (id) => ts[id], projects: [PROJ], activeIndex: {}, hoje: '2026-12-04', ...extra });

test('medição vencendo em até 7 dias com a aprovação anterior em análise externa: alerta para PO do setor e Financeiro', async () => {
  const r = await rodar([med()], tarefas('análise externa'));
  assert.equal(r.toCreate.length, 1);
  assert.equal(r.toCreate[0].tipo, M.T_MARCO);
  assert.deepEqual(r.toCreate[0].setorDestino, ['PO', 'Financeiro']);
  assert.match(r.toCreate[0].mensagem, /APROVAÇÃO EXTERNA 02/);
  assert.match(r.toCreate[0].mensagem, /11\/12\/2026/);
});

test('aprovação concluída: sem alerta, e o alerta aberto se resolve sozinho', async () => {
  assert.equal((await rodar([med()], tarefas('concluído'))).toCreate.length, 0);
  const r = await rodar([med()], tarefas('concluído'), { activeIndex: { 'MEDICAO_SEM_APROVACAO|P1': { ID: 'a1' } } });
  assert.deepEqual([...r.toResolveIds], ['a1']);
});

test('só a tarefa que a medição espera conta: quem espera pela medição não gera alerta', async () => {
  const ts = tarefas('análise externa');
  ts['T-MED'].dependencies = [{ task_id: 'OUTRA', depends_on: 'T-MED' }];
  assert.equal((await rodar([med()], ts)).toCreate.length, 0);
});

test('medição longe (mais de 7 dias), já com NF ou recebida, ou sem tarefa ligada: nem consulta o ClickUp', async () => {
  let consultas = 0;
  const lerTarefa = async (id) => { consultas += 1; return tarefas('análise externa')[id]; };
  const r = await M.alertasMedicaoSemAprovacao({ db: banco([med({ Data_Previsao: '2026-12-30' }), med({ Nr_NF: '123' }), med({ Data_Recebimento: '2026-12-01' }), med({ Status_Financeiro: 'Recebido' }), med({ ID_Tarefa_ClickUp: '' })]), lerTarefa, projects: [PROJ], activeIndex: {}, hoje: '2026-12-04' });
  assert.equal(r.toCreate.length, 0);
  assert.equal(consultas, 0);
});

test('projeto concluído ou arquivado não é lido; erro do ClickUp numa medição não derruba a rodada', async () => {
  assert.equal((await rodar([med()], tarefas('análise externa'), { projects: [{ ...PROJ, Status: 'Concluído' }] })).toCreate.length, 0);
  const r = await M.alertasMedicaoSemAprovacao({ db: banco([med()]), lerTarefa: async () => { throw new Error('ClickUp fora do ar'); }, projects: [PROJ], activeIndex: {}, hoje: '2026-12-04' });
  assert.equal(r.toCreate.length, 0);
});

test('erro do ClickUp numa medição não resolve o alerta já aberto (nem recria na rodada seguinte)', async () => {
  const ativo = { 'MEDICAO_SEM_APROVACAO|P1': { ID: 'a1' } };
  const r = await M.alertasMedicaoSemAprovacao({ db: banco([med()]), lerTarefa: async () => { throw new Error('ClickUp fora do ar'); }, projects: [PROJ], activeIndex: ativo, hoje: '2026-12-04' });
  assert.equal(r.toResolveIds.size, 0);
  assert.equal(r.toCreate.length, 0);
});

test('limite de 40 medições por rodada: o projeto cortado não resolve o alerta aberto', async () => {
  const muitas = Array.from({ length: 41 }, (_, i) => med({ ID_Medicao: 'm' + i, ID_Projeto: i < 40 ? 'P0' : 'P1', ID_Tarefa_ClickUp: i < 40 ? 'T-NADA' + i : 'T-MED' }));
  const projetos = [{ ...PROJ, ID_Projeto: 'P0' }, PROJ];
  const ts = { ...tarefas('concluído') };
  const r = await M.alertasMedicaoSemAprovacao({ db: banco(muitas), lerTarefa: async (id) => ts[id] || { id, custom_item_id: 1006, dependencies: [] }, projects: projetos, activeIndex: { 'MEDICAO_SEM_APROVACAO|P1': { ID: 'a1' } }, hoje: '2026-12-04' });
  assert.equal(r.toResolveIds.size, 0, 'P1 não foi lido: o alerta continua');
});
