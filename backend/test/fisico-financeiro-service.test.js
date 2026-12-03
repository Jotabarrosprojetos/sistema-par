// Serviço que junta Medicoes + tarefas do ClickUp e aplica as regras do físico x financeiro. node --test
const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/services/fisicoFinanceiroService');

const ms = (iso) => String(Date.parse(iso + 'T12:00:00Z'));
const tarefa = (id, tipo, extra = {}) => ({ id, name: 'T' + id, custom_item_id: tipo, due_date: ms('2026-12-10'), ...extra });
const banco = (tabelas) => ({ readSheet: async (n) => tabelas[n] || [] });
const PROJ = { ID_Projeto: 'P1', ID_ClickUp: 'L1', Setor: 'Arquitetura' };
const PLANO_NOVO = [{ ID_Projeto: 'P1', Status: 'Aprovado', Criado_Em: '2026-12-03T10:00:00Z' }];

test('tarefaSimples converte o formato do ClickUp (data em milissegundos, tipo numérico, tarefa-mãe)', () => {
  const t = S.tarefaSimples({ id: 'a', name: 'X', custom_item_id: 1006, due_date: ms('2026-12-11'), parent: 'm', archived: false, status: { status: 'backlog' } });
  assert.deepEqual(t, { id: 'a', nome: 'X', data: '2026-12-11', tipo: 1006, pai: 'm', arquivada: false, ligadas: [], status: 'backlog' });
  assert.equal(S.tarefaSimples({ id: 'b' }).tipo, null);
  // tarefa ligada vale nos dois sentidos: devolve o id do OUTRO lado
  assert.deepEqual(S.tarefaSimples({ id: 'a', linked_tasks: [{ task_id: 'a', link_id: 'z' }, { task_id: 'y', link_id: 'a' }] }).ligadas, ['z', 'y']);
});

test('medição com NF, recebimento ou status que não seja Pendente tem movimento', () => {
  assert.equal(S.medicaoTemMovimento({ Status_Financeiro: 'Pendente' }), false);
  assert.equal(S.medicaoTemMovimento({ Status_Financeiro: '' }), false);
  assert.equal(S.medicaoTemMovimento({ Status_Financeiro: 'Faturado' }), true);
  assert.equal(S.medicaoTemMovimento({ Status_Financeiro: 'Pendente', Nr_NF: '123' }), true);
  assert.equal(S.medicaoTemMovimento({ Status_Financeiro: 'Pendente', Data_Recebimento: '2026-12-01' }), true);
});

test('projeto que bate com o ClickUp: consistente; subtarefa e outros tipos não contam', async () => {
  const r = await S.verificarMedicoesDoProjeto({
    idProjeto: 'P1',
    db: banco({ Projetos_Contratos: [PROJ], Planejamentos: PLANO_NOVO, Medicoes: [{ ID_Medicao: 'm1', ID_Projeto: 'P1', ID_Tarefa_ClickUp: 'a', Data_Previsao: '2026-12-10', Status_Financeiro: 'Pendente' }] }),
    lerTarefas: async (lista) => { assert.equal(lista, 'L1'); return [tarefa('a', 1006), tarefa('s', 1006, { parent: 'x' }), tarefa('t', 1017)]; },
  });
  assert.equal(r.inconsistente, false);
  assert.equal(r.novas.length, 0);
  assert.equal(r.setor, 'Arquitetura');
});

test('tarefa de medição nova no ClickUp deixa o projeto inconsistente', async () => {
  const r = await S.verificarMedicoesDoProjeto({
    idProjeto: 'P1',
    db: banco({ Projetos_Contratos: [PROJ], Planejamentos: PLANO_NOVO, Medicoes: [{ ID_Medicao: 'm1', ID_Projeto: 'P1', ID_Tarefa_ClickUp: 'a' }] }),
    lerTarefas: async () => [tarefa('a', 1006), tarefa('b', 1006)],
  });
  assert.equal(r.inconsistente, true);
  assert.deepEqual(r.novas.map((t) => t.id), ['b']);
});

test('medição faturada cuja tarefa sumiu fica marcada; medição de outro projeto não entra', async () => {
  const r = await S.verificarMedicoesDoProjeto({
    idProjeto: 'P1',
    db: banco({ Projetos_Contratos: [PROJ], Planejamentos: PLANO_NOVO, Medicoes: [
      { ID_Medicao: 'm1', ID_Projeto: 'P1', ID_Tarefa_ClickUp: 'sumiu', Status_Financeiro: 'Faturado' },
      { ID_Medicao: 'outra', ID_Projeto: 'P2', ID_Tarefa_ClickUp: 'zzz' },
    ] }),
    lerTarefas: async () => [],
  });
  assert.equal(r.inconsistente, true);
  assert.deepEqual(r.marcadasSemTarefa.map((l) => l.id), ['m1']);
  assert.equal(r.excluidas.length, 1);
});

test('data mudou no ClickUp: normal, só entra na lista de mudança de data', async () => {
  const r = await S.verificarMedicoesDoProjeto({
    idProjeto: 'P1',
    db: banco({ Projetos_Contratos: [PROJ], Planejamentos: PLANO_NOVO, Medicoes: [{ ID_Medicao: 'm1', ID_Projeto: 'P1', ID_Tarefa_ClickUp: 'a', Data_Previsao: '2026-12-01' }] }),
    lerTarefas: async () => [tarefa('a', 1006)],
  });
  assert.equal(r.inconsistente, false);
  assert.equal(r.dataMudou.length, 1);
});

test('medição antiga sem ID de tarefa vai para "sem vínculo" e não gera falso alerta', async () => {
  const r = await S.verificarMedicoesDoProjeto({
    idProjeto: 'P1',
    db: banco({ Projetos_Contratos: [PROJ], Planejamentos: PLANO_NOVO, Medicoes: [{ ID_Medicao: 'velha', ID_Projeto: 'P1', ID_Tarefa_ClickUp: '' }] }),
    lerTarefas: async () => [],
  });
  assert.equal(r.inconsistente, false);
  assert.deepEqual(r.semVinculo.map((l) => l.id), ['velha']);
});

test('projeto inexistente ou sem lista no ClickUp: responde sem ler o ClickUp', async () => {
  let leu = false;
  const lerTarefas = async () => { leu = true; return []; };
  assert.deepEqual(await S.verificarMedicoesDoProjeto({ idProjeto: 'X', db: banco({ Projetos_Contratos: [PROJ] }), lerTarefas }), { encontrado: false });
  const r = await S.verificarMedicoesDoProjeto({ idProjeto: 'P9', db: banco({ Projetos_Contratos: [{ ID_Projeto: 'P9', ID_ClickUp: '' }] }), lerTarefas });
  assert.equal(r.semListaNoClickUp, true);
  assert.equal(r.inconsistente, false);
  assert.equal(leu, false);
});

test('linha de corte: projeto planejado antes de 02/12/2026 (ou sem plano datado) é só auditoria, não alerta', async () => {
  const dados = (planos) => banco({ Projetos_Contratos: [PROJ], Planejamentos: planos, Medicoes: [] });
  const lerTarefas = async () => [tarefa('b', 1006)];
  const antigo = await S.verificarMedicoesDoProjeto({ idProjeto: 'P1', db: dados([{ ID_Projeto: 'P1', Status: 'Aprovado', Criado_Em: '2026-10-05', Aprovado_Em: '2026-12-01T23:00:00Z' }]), lerTarefas });
  assert.equal(antigo.inconsistente, true, 'a comparação continua aparecendo para a auditoria');
  assert.equal(antigo.regraVale, false);
  assert.equal(antigo.alertar, false);
  const semPlano = await S.verificarMedicoesDoProjeto({ idProjeto: 'P1', db: dados([]), lerTarefas });
  assert.equal(semPlano.alertar, false);
  const novo = await S.verificarMedicoesDoProjeto({ idProjeto: 'P1', db: dados([{ ID_Projeto: 'P1', Status: 'Aprovado', Criado_Em: '2026-12-02T08:00:00Z' }]), lerTarefas });
  assert.equal(novo.regraVale, true);
  assert.equal(novo.alertar, true);
});

test('a primeira aprovação decide: reaprovar projeto antigo não o traz para a regra; plano em aprovação não conta', () => {
  assert.equal(S.dataDoPlanejamento([{ Status: 'Aprovado', Criado_Em: '2026-09-01', Aprovado_Em: '2026-09-05' }, { Status: 'Pendente Aprovação', Criado_Em: '2026-12-10' }]), '2026-09-01', 'vale a criação; plano em aprovação não conta')
  assert.equal(S.dataDoPlanejamento([{ Status: 'Aprovado', Criado_Em: '2026-10-05T08:00:00Z', Aprovado_Em: '2026-12-10T08:00:00Z' }]), '2026-10-05', 'uma linha só, criada antes do corte e reaprovada depois: continua antiga (caso real)');
  assert.equal(S.dataDoPlanejamento([{ Status: 'Aprovado', Aprovado_Em: '2026-12-10' }, { Status: 'Aprovado', Aprovado_Em: '2026-09-05' }]), '2026-09-05', 'projeto antigo reaprovado depois do corte continua antigo')
  assert.equal(S.dataDoPlanejamento([]), '');
});

test('projeto Arquivado ou Concluído: a conferência das medições nem lê o ClickUp; em andamento volta a ler', async () => {
  for (const Status of ['Arquivado', 'Concluído']) {
    let leu = false;
    const r = await S.verificarMedicoesDoProjeto({ idProjeto: 'P1', db: banco({ Projetos_Contratos: [{ ...PROJ, Status }], Planejamentos: PLANO_NOVO, Medicoes: [] }), lerTarefas: async () => { leu = true; return []; } });
    assert.equal(leu, false);
    assert.equal(r.encerrado, true);
    assert.equal(r.alertar, false);
  }
  let leu = false;
  await S.verificarMedicoesDoProjeto({ idProjeto: 'P1', db: banco({ Projetos_Contratos: [{ ...PROJ, Status: 'Em Andamento' }], Planejamentos: PLANO_NOVO, Medicoes: [] }), lerTarefas: async () => { leu = true; return []; } });
  assert.equal(leu, true);
});
