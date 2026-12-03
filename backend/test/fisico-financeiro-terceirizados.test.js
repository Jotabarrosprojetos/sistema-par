// Terceirizados do financeiro x tarefas de Terceirização do físico, ligados pela tarefa ligada do ClickUp. node --test
const test = require('node:test');
const assert = require('node:assert');
const T = require('../src/services/fisicoFinanceiroTerceirizados');

const PROJ = { ID_Projeto: 'P1', ID_ClickUp: 'L1', Setor: 'Arquitetura' };
const PLANO = { ID_Projeto: 'P1', Status: 'Aprovado', Aprovado_Em: '2026-12-03T10:00:00Z' };
const fis = (id, extra = {}) => ({ id, name: 'Terc ' + id, custom_item_id: 1017, ...extra });
const banco = (terc, planos = [PLANO]) => ({ readSheet: async (n) => ({ Projetos_Contratos: [PROJ], Planejamentos: planos, Terceirizados: terc }[n] || []) });
const gestao = (id, ligada, extra = {}) => ({ ID: 'r' + id, ID_Projeto: 'P1', ID_Tarefa_ClickUp: 'g' + id, Servico: 'Serviço ' + id, Status: 'Confirmado', ...extra, _ligada: ligada });
// lerTarefa devolve a tarefa de Gestão com a tarefa ligada
const leitor = (terc) => async (idGestao) => { const t = terc.find((x) => x.ID_Tarefa_ClickUp === idGestao); return { linked_tasks: t && t._ligada ? [{ task_id: t._ligada }] : [] }; };
const rodar = (terc, tarefas, extra = {}) => T.verificarTerceirizadosDoProjeto({ idProjeto: 'P1', db: banco(terc, extra.planos), lerTarefas: async () => tarefas, lerTarefa: leitor(terc), ...extra });

test('tudo ligado: consistente; subtarefa (pendência) não conta como terceirização', async () => {
  const terc = [gestao('1', 'f1')];
  const r = await rodar(terc, [fis('f1'), fis('p1', { parent: 'f1' })]);
  assert.equal(r.inconsistente, false);
  assert.equal(r.alertar, false);
});

test('terceirização nova no físico, sem terceirizado ligado no financeiro: inconsistente e alerta', async () => {
  const terc = [gestao('1', 'f1')];
  const r = await rodar(terc, [fis('f1'), fis('f2')]);
  assert.equal(r.inconsistente, true);
  assert.deepEqual(r.novas.map((t) => t.id), ['f2']);
  assert.equal(r.alertar, true);
});

test('terceirização excluída no físico: o terceirizado fica sem tarefa; com pagamento fica marcado', async () => {
  const terc = [gestao('1', 'sumiu', { Valor_Pago: '1.500,00' }), gestao('2', 'sumiu2')];
  const r = await rodar(terc, []);
  assert.equal(r.inconsistente, true);
  assert.deepEqual(r.excluidas.map((l) => l.id).sort(), ['r1', 'r2']);
  assert.deepEqual(r.marcadasSemTarefa.map((l) => l.id), ['r1']);
});

test('terceirizado sem tarefa ligada (cadastro antigo) não gera falso alerta: vai para "sem vínculo"', async () => {
  const terc = [gestao('1', '')];
  const r = await rodar(terc, [fis('f1')]);
  assert.deepEqual(r.semVinculo.map((l) => l.id), ['r1']);
  assert.deepEqual(r.novas.map((t) => t.id), ['f1'], 'a tarefa física continua sem terceirizado ligado');
});

test('terceirizado cancelado não conta; mudar fornecedor ou valor não muda nada', async () => {
  const terc = [gestao('1', 'f1', { Fornecedor: 'Outro', Valor_Contratado: '99' }), gestao('2', 'f2', { Status: 'Cancelado' })];
  const r = await rodar(terc, [fis('f1'), fis('f2')]);
  assert.deepEqual(r.novas.map((t) => t.id), ['f2'], 'o cancelado não cobre a tarefa f2');
});

test('plano anterior à linha de corte: só informação e nenhuma leitura de tarefa ligada', async () => {
  let leituras = 0;
  const terc = [gestao('1', 'f1')];
  const r = await T.verificarTerceirizadosDoProjeto({
    idProjeto: 'P1', soSeRegraVale: true,
    db: banco(terc, [{ ID_Projeto: 'P1', Status: 'Aprovado', Aprovado_Em: '2026-11-01' }]),
    lerTarefas: async () => { leituras++; return []; }, lerTarefa: async () => { leituras++; return {}; },
  });
  assert.equal(r.alertar, false);
  assert.equal(leituras, 0);
});

test('tarefa de Gestão que não abre (apagada): sem vínculo, sem derrubar a conferência', async () => {
  const terc = [gestao('1', 'f1')];
  const r = await T.verificarTerceirizadosDoProjeto({ idProjeto: 'P1', db: banco(terc), lerTarefas: async () => [fis('f1')], lerTarefa: async () => { throw new Error('404'); } });
  assert.deepEqual(r.semVinculo.map((l) => l.id), ['r1']);
});

test('movimento: valor pago, NF ou data de pagamento', () => {
  assert.equal(T.terceirizadoTemMovimento({ Valor_Pago: '0' }), false);
  assert.equal(T.terceirizadoTemMovimento({ Valor_Pago: '' }), false);
  assert.equal(T.terceirizadoTemMovimento({ Valor_Pago: '10,50' }), true);
  assert.equal(T.terceirizadoTemMovimento({ Nr_NF: '1' }), true);
  assert.equal(T.terceirizadoTemMovimento({ Data_Pagamento: '2026-12-01' }), true);
});
