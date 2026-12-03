// Alertas do físico x financeiro: detecção, prazo de 3 dias úteis, resolução sozinha. node --test
const test = require('node:test');
const assert = require('node:assert');
const A = require('../src/services/fisicoFinanceiroAlertas');

const ms = (iso) => String(Date.parse(iso + 'T12:00:00Z'));
const tarefa = (id, extra = {}) => ({ id, name: 'Medição ' + id, custom_item_id: 1006, due_date: ms('2026-12-20'), ...extra });
const PROJ = { ID_Projeto: 'P1', ID_ClickUp: 'L1', Nome: 'Agência de Chaves', Setor: 'Arquitetura' };
const PLANO = { ID_Projeto: 'P1', Status: 'Aprovado', Aprovado_Em: '2026-12-03T10:00:00Z' };

function banco({ medicoes = [], planos = [PLANO], config = [] } = {}) {
  const gravou = { inseriu: [], atualizou: [] };
  return {
    gravou,
    readSheet: async (n) => ({ Projetos_Contratos: [PROJ], Planejamentos: planos, Medicoes: medicoes, Configuracoes: config }[n] || []),
    insertRow: async (n, l) => { gravou.inseriu.push([n, l]); },
    updateRowById: async (n, campo, valor, l) => { gravou.atualizou.push([n, campo, valor, l]); },
  };
}
const rodar = (db, tarefas, extra = {}) => A.alertasFisicoFinanceiro({ db, lerTarefas: async () => tarefas, projects: [PROJ], activeIndex: {}, hoje: '2026-12-04', ...extra });

test('inconsistência nova: grava o dia da detecção e cria o alerta para PO e Coordenador, sem alerta da Diretoria ainda', async () => {
  const db = banco({ medicoes: [{ ID_Medicao: 'm1', ID_Projeto: 'P1', ID_Tarefa_ClickUp: 'a' }] });
  const r = await rodar(db, [tarefa('a'), tarefa('b')]);
  assert.equal(r.toCreate.length, 1);
  assert.equal(r.toCreate[0].tipo, A.T_INCONSISTENTE);
  assert.deepEqual(r.toCreate[0].setorDestino, ['PO', 'Coordenador']);
  assert.match(r.toCreate[0].mensagem, /Medição b/);
  assert.equal(db.gravou.inseriu.length, 1);
  assert.equal(db.gravou.inseriu[0][1].Chave, 'FISICO_INCONSISTENTE_DESDE|P1');
  assert.equal(db.gravou.inseriu[0][1].Valor, '2026-12-04');
});

test('alerta já aberto não se repete e o dia da detecção não muda', async () => {
  const db = banco({ medicoes: [], config: [{ Chave: 'FISICO_INCONSISTENTE_DESDE|P1', Valor: '2026-12-03' }] });
  const r = await rodar(db, [tarefa('b')], { activeIndex: { [`${A.T_INCONSISTENTE}|P1`]: { ID: 'x1' } } });
  assert.equal(r.toCreate.length, 0);
  assert.equal(db.gravou.inseriu.length + db.gravou.atualizou.length, 0);
});

test('passou de 3 dias úteis sem resolver: sobe para a Diretoria (uma vez só)', async () => {
  const config = [{ Chave: 'FISICO_INCONSISTENTE_DESDE|P1', Valor: '2026-12-02' }];
  const ativos = { [`${A.T_INCONSISTENTE}|P1`]: { ID: 'x1' } };
  const noPrazo = await rodar(banco({ config }), [tarefa('b')], { hoje: '2026-12-07', activeIndex: ativos });
  assert.equal(noPrazo.toCreate.length, 0, 'segunda-feira ainda é o último dia do prazo');
  const vencido = await rodar(banco({ config }), [tarefa('b')], { hoje: '2026-12-08', activeIndex: ativos });
  assert.equal(vencido.toCreate.length, 1);
  assert.equal(vencido.toCreate[0].tipo, A.T_VENCIDO);
  assert.deepEqual(vencido.toCreate[0].setorDestino, ['Diretoria']);
  assert.match(vencido.toCreate[0].mensagem, /02\/12\/2026/);
  const jaAvisou = await rodar(banco({ config }), [tarefa('b')], { hoje: '2026-12-09', activeIndex: { ...ativos, [`${A.T_VENCIDO}|P1`]: { ID: 'x2' } } });
  assert.equal(jaAvisou.toCreate.length, 0);
});

test('voltou a bater: resolve os alertas abertos e apaga a marca de detecção', async () => {
  const db = banco({ medicoes: [{ ID_Medicao: 'm1', ID_Projeto: 'P1', ID_Tarefa_ClickUp: 'a' }], config: [{ Chave: 'FISICO_INCONSISTENTE_DESDE|P1', Valor: '2026-12-02', Descricao: 'd' }] });
  const r = await rodar(db, [tarefa('a')], { activeIndex: { [`${A.T_INCONSISTENTE}|P1`]: { ID: 'x1' }, [`${A.T_VENCIDO}|P1`]: { ID: 'x2' } } });
  assert.deepEqual([...r.toResolveIds].sort(), ['x1', 'x2']);
  assert.equal(r.toCreate.length, 0);
  assert.equal(db.gravou.atualizou[0][3].Valor, '');
});

test('projeto de plano anterior à linha de corte nunca alerta (auditoria), mesmo inconsistente', async () => {
  const db = banco({ planos: [{ ID_Projeto: 'P1', Status: 'Aprovado', Aprovado_Em: '2026-11-20T10:00:00Z' }] });
  let leu = false;
  const r = await A.alertasFisicoFinanceiro({ db, lerTarefas: async () => { leu = true; return [tarefa('b')]; }, projects: [PROJ], activeIndex: {}, hoje: '2026-12-04' });
  assert.equal(r.toCreate.length, 0);
  assert.equal(db.gravou.inseriu.length, 0);
  assert.equal(leu, false, 'projeto fora da regra não gasta leitura no ClickUp');
});

test('falha ao ler o ClickUp de um projeto não derruba os outros e não cria alerta', async () => {
  const db = banco();
  const r = await A.alertasFisicoFinanceiro({ db, lerTarefas: async () => { throw new Error('ClickUp fora do ar'); }, projects: [PROJ], activeIndex: {}, hoje: '2026-12-04' });
  assert.equal(r.toCreate.length, 0);
  assert.equal(db.gravou.inseriu.length, 0);
});

test('hoje em Brasília: às 22h de 04/12 em Brasília ainda é dia 04', () => {
  assert.equal(A.hojeEmBrasilia(new Date('2026-12-05T01:00:00Z')), '2026-12-04');
});
