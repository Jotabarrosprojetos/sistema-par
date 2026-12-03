// Alertas do físico x plano financeiro: detecção, prazo de 3 dias úteis, resolução sozinha. node --test
const test = require('node:test');
const assert = require('node:assert');
const A = require('../src/services/fisicoFinanceiroAlertas');

const ms = (iso) => String(Date.parse(iso + 'T12:00:00Z'));
const medTarefa = (id, extra = {}) => ({ id, name: 'Medição ' + id, custom_item_id: 1006, due_date: ms('2026-12-20'), ...extra });
const tercTarefa = (id, extra = {}) => ({ id, name: 'Terc ' + id, custom_item_id: 1017, ...extra });
const PROJ = { ID_Projeto: 'P1', ID_ClickUp: 'L1', Nome: 'Agência de Chaves', Setor: 'Arquitetura' };
const plano = ({ medicoes = [], terceirizados = [], ...extra } = {}) => ({ ID_Projeto: 'P1', Status: 'Aprovado', Criado_Em: '2026-12-03T09:00:00Z', Aprovado_Em: '2026-12-03T10:00:00Z', Dados_JSON: JSON.stringify({ medicoes, terceirizados }), ...extra });

function banco({ planos = [plano()], config = [] } = {}) {
  const gravou = { inseriu: [], atualizou: [] };
  return {
    gravou,
    readSheet: async (n) => ({ Projetos_Contratos: [PROJ], Planejamentos: planos, Configuracoes: config }[n] || []),
    insertRow: async (n, l) => { gravou.inseriu.push([n, l]); },
    updateRowById: async (n, campo, valor, l) => { gravou.atualizou.push([n, campo, valor, l]); },
  };
}
const rodar = (db, tarefas, extra = {}) => A.alertasFisicoFinanceiro({ db, lerTarefas: async () => tarefas, projects: [PROJ], activeIndex: {}, hoje: '2026-12-04', ...extra });
const COM_ITEM_A = () => banco({ planos: [plano({ medicoes: [{ etapa: 'Medição a', idTarefa: 'a' }] })] });

test('inconsistência nova: grava o dia da detecção e cria o alerta para o PO do setor e o Financeiro, sem alerta da Diretoria ainda', async () => {
  const db = COM_ITEM_A();
  const r = await rodar(db, [medTarefa('a'), medTarefa('b')]);
  assert.equal(r.toCreate.length, 1);
  assert.equal(r.toCreate[0].tipo, A.T_INCONSISTENTE);
  assert.deepEqual(r.toCreate[0].setorDestino, ['PO', 'Financeiro']);
  assert.match(r.toCreate[0].mensagem, /Medição b/);
  assert.equal(db.gravou.inseriu.length, 1);
  assert.equal(db.gravou.inseriu[0][1].Chave, 'FISICO_INCONSISTENTE_DESDE|P1');
  assert.equal(db.gravou.inseriu[0][1].Valor, '2026-12-04');
});

test('terceirização nova no físico também gera o alerta, com o texto das terceirizações', async () => {
  const db = banco({ planos: [plano({ terceirizados: [{ servico: 'A', idTarefa: 't1' }] })] });
  const r = await rodar(db, [tercTarefa('t1'), tercTarefa('t2')]);
  assert.equal(r.toCreate.length, 1);
  assert.match(r.toCreate[0].mensagem, /terceirização\(ões\) nova\(s\).*Terc t2/);
});

test('a lista do ClickUp é lida uma vez só por projeto, mesmo com as duas conferências', async () => {
  let leituras = 0;
  await A.alertasFisicoFinanceiro({ db: COM_ITEM_A(), lerTarefas: async () => { leituras++; return [medTarefa('a')]; }, projects: [PROJ], activeIndex: {}, hoje: '2026-12-04' });
  assert.equal(leituras, 1);
});

test('alerta já aberto não se repete e o dia da detecção não muda', async () => {
  const db = banco({ config: [{ Chave: 'FISICO_INCONSISTENTE_DESDE|P1', Valor: '2026-12-03' }] });
  const r = await rodar(db, [medTarefa('b')], { activeIndex: { [`${A.T_INCONSISTENTE}|P1`]: { ID: 'x1' } } });
  assert.equal(r.toCreate.length, 0);
  assert.equal(db.gravou.inseriu.length + db.gravou.atualizou.length, 0);
});

test('passou de 3 dias úteis sem resolver: sobe para a Diretoria (uma vez só)', async () => {
  const config = [{ Chave: 'FISICO_INCONSISTENTE_DESDE|P1', Valor: '2026-12-02' }];
  const ativos = { [`${A.T_INCONSISTENTE}|P1`]: { ID: 'x1' } };
  const noPrazo = await rodar(banco({ config }), [medTarefa('b')], { hoje: '2026-12-07', activeIndex: ativos });
  assert.equal(noPrazo.toCreate.length, 0, 'segunda-feira ainda é o último dia do prazo');
  const vencido = await rodar(banco({ config }), [medTarefa('b')], { hoje: '2026-12-08', activeIndex: ativos });
  assert.equal(vencido.toCreate.length, 1);
  assert.equal(vencido.toCreate[0].tipo, A.T_VENCIDO);
  assert.deepEqual(vencido.toCreate[0].setorDestino, ['Diretoria']);
  assert.match(vencido.toCreate[0].mensagem, /02\/12\/2026/);
  const jaAvisou = await rodar(banco({ config }), [medTarefa('b')], { hoje: '2026-12-09', activeIndex: { ...ativos, [`${A.T_VENCIDO}|P1`]: { ID: 'x2' } } });
  assert.equal(jaAvisou.toCreate.length, 0);
});

test('voltou a bater: resolve os alertas abertos e apaga a marca de detecção', async () => {
  const db = banco({ planos: [plano({ medicoes: [{ etapa: 'a', idTarefa: 'a' }] })], config: [{ Chave: 'FISICO_INCONSISTENTE_DESDE|P1', Valor: '2026-12-02', Descricao: 'd' }] });
  const r = await rodar(db, [medTarefa('a')], { activeIndex: { [`${A.T_INCONSISTENTE}|P1`]: { ID: 'x1' }, [`${A.T_VENCIDO}|P1`]: { ID: 'x2' } } });
  assert.deepEqual([...r.toResolveIds].sort(), ['x1', 'x2']);
  assert.equal(r.toCreate.length, 0);
  assert.equal(db.gravou.atualizou[0][3].Valor, '');
});

test('projeto de plano criado antes da linha de corte nunca alerta (auditoria), mesmo reaprovado depois', async () => {
  const db = banco({ planos: [plano({ Criado_Em: '2026-10-20T10:00:00Z', Aprovado_Em: '2026-12-10T10:00:00Z' })] });
  let leu = false;
  const r = await A.alertasFisicoFinanceiro({ db, lerTarefas: async () => { leu = true; return [medTarefa('b')]; }, projects: [PROJ], activeIndex: {}, hoje: '2026-12-11' });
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
