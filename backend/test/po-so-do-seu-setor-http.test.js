// Chamada HTTP às rotas que alimentam o Dashboard: o PO (setor pelo e-mail) só recebe o do seu setor (Beto, 02/12/2026).
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const tabelas = {
  Projetos_Contratos: [
    { ID_Projeto: 'a1', Nome: 'ARQ-1 Escola', Setor: 'Arquitetura', Status: 'Em Andamento' },
    { ID_Projeto: 'i1', Nome: 'INF-1 Estrada', Setor: 'Infraestrutura', Status: 'Em Andamento' },
    { ID_Projeto: 's1', Nome: 'SAN-1 Esgoto', Setor: 'Saneamento', Status: 'Em Andamento' },
  ],
  Planejamentos: [
    { ID: 'pa', ID_Projeto: 'a1', Setor: 'Arquitetura', Status: 'Aprovado', Dados_JSON: '{}', Valor_Contrato: '100' },
    { ID: 'pi', ID_Projeto: 'i1', Setor: '', Status: 'Aprovado', Criado_Em: '2027-01-12T12:00:00Z', Dados_JSON: JSON.stringify({ valorContrato: '100000,00', terceirizados: [{ custo: '38000,00' }] }), Valor_Contrato: '200' },
    { ID: 'ps', ID_Projeto: 's1', Setor: 'Saneamento', Status: 'Aprovado', Criado_Em: '2026-11-20T12:00:00Z', Dados_JSON: JSON.stringify({ valorContrato: '100000,00', terceirizados: [{ custo: '38000,00' }] }), Valor_Contrato: '300' },
  ],
  Alertas: [
    { ID: 'x1', ID_Projeto: 'a1', Status: 'ativo', Setor_Destino: 'PO', Nivel: 'warn', Data_Geracao: '2026-12-01' },
    { ID: 'x2', ID_Projeto: 'i1', Status: 'ativo', Setor_Destino: 'PO', Nivel: 'warn', Data_Geracao: '2026-12-01' },
  ],
  Medicoes: [], Terceirizados: [
    { ID: 't1', ID_Projeto: 'a1', Setor: 'Arquitetura' }, { ID: 't2', ID_Projeto: 'i1', Setor: '' },
  ], OrdensCompra_OPP: [], Log_Horas: [],
};
const bancoFalso = new Proxy({
  async readSheet(t) { return tabelas[t] || []; },
  async findRows(t, pred) { return (tabelas[t] || []).filter(pred); },
  async findOne(t, pred) { return (tabelas[t] || []).find(pred) || null; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/alertService.js', { createAlert: async () => {}, checkAllAlerts: async () => {} });

const app = express();
app.use(express.json());
app.use('/api/projetos', require('../src/routes/projects'));
app.use('/api/planejamento', require('../src/routes/planejamento'));
app.use('/api/alertas', require('../src/routes/alertas'));
app.use('/api/terceirizados', require('../src/routes/terceirizados'));
app.use('/api/clickup/dashboards', require('../src/routes/clickup-dashboards'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

const PESSOAS = {
  poArq: { perfil: 'PO', perfilCadastro: 'PO', email: 'arquitetura@x.com' },
  poSan: { perfil: 'PO', perfilCadastro: 'PO', email: 'saneamento@x.com' },
  poSemSetor: { perfil: 'PO', perfilCadastro: 'PO', email: 'cassio@x.com' },
  diretoria: { perfil: 'Admin', perfilCadastro: 'Diretoria', email: 'roberto@x.com' },
  admin: { perfil: 'Admin', perfilCadastro: 'Admin', email: 'ti@x.com' },
  visualizador: { perfil: 'Visualizador', perfilCadastro: 'Visualizador', email: 'vis@x.com' },
};
async function ler(quem, rota) {
  const token = jwt.sign({ id: 'u-' + quem, nome: quem, ...PESSOAS[quem] }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + rota, { headers: { authorization: 'Bearer ' + token } });
  let corpo = null; try { corpo = await r.json(); } catch {}
  return { status: r.status, corpo };
}

test('projetos: PO só do seu setor; Diretoria vê todos; PO sem setor não vê nenhum', async () => {
  assert.deepEqual((await ler('poArq', '/api/projetos')).corpo.projetos.map((p) => p.ID_Projeto), ['a1']);
  assert.equal((await ler('diretoria', '/api/projetos')).corpo.projetos.length, 3);
  assert.equal((await ler('poSemSetor', '/api/projetos')).corpo.projetos.length, 0);
});
test('projetos: data de criação do plano e margem pela conta do servidor, com as regras da data de criação', async () => {
  const ps = (await ler('diretoria', '/api/projetos')).corpo.projetos;
  const i1 = ps.find((p) => p.ID_Projeto === 'i1'); const s1 = ps.find((p) => p.ID_Projeto === 's1'); const a1 = ps.find((p) => p.ID_Projeto === 'a1');
  assert.equal(i1.planoCriadoEm, '2027-01-12T12:00:00Z');
  assert.equal(i1.margemPerc, 26.2); assert.equal(i1.margemMinima, 25); assert.equal(i1.regrasVersao, 'v3');
  assert.equal(s1.margemPerc, 26.2); assert.equal(s1.regrasVersao, 'v1');
  assert.equal(a1.margemPerc, 64.2); // JSON sem o valor: usa a coluna Valor_Contrato, como a tela
  // quem não lê o planejamento (TI, Visualizador, Leitura-Comercial) não recebe a margem
  for (const quem of ['admin', 'visualizador']) {
    const lista = (await ler(quem, '/api/projetos')).corpo.projetos;
    assert.ok(lista.length > 0, quem + ' lê a lista de projetos');
    assert.ok(lista.every((p) => p.margemPerc === null), quem + ' não recebe a margem');
  }
});

test('projeto de outro setor: 404 no detalhe e nas tarefas', async () => {
  assert.equal((await ler('poArq', '/api/projetos/i1')).status, 404);
  assert.equal((await ler('poArq', '/api/projetos/i1/tarefas')).status, 404);
  assert.equal((await ler('poArq', '/api/projetos/a1')).status, 200);
});
test('planejamentos: PO só os do seu setor, inclusive quando o plano não traz o setor (vale o do projeto)', async () => {
  assert.deepEqual((await ler('poArq', '/api/planejamento')).corpo.map((p) => p.ID), ['pa']);
  assert.deepEqual((await ler('poSan', '/api/planejamento')).corpo.map((p) => p.ID), ['ps']);
  assert.equal((await ler('diretoria', '/api/planejamento')).corpo.length, 3);
  assert.equal((await ler('poArq', '/api/planejamento/pi')).status, 404);
  assert.equal((await ler('poArq', '/api/planejamento/pa')).status, 200);
  assert.equal((await ler('poArq', '/api/planejamento/pi/checar-integridade')).status, 404);
});
test('alertas e terceirizados: PO só do seu setor', async () => {
  assert.deepEqual((await ler('poArq', '/api/alertas')).corpo.map((a) => a.ID), ['x1']);
  assert.equal((await ler('poArq', '/api/alertas/count')).corpo.total, 1);
  assert.deepEqual((await ler('poArq', '/api/terceirizados')).corpo.map((t) => t.ID), ['t1']);
  assert.equal((await ler('poArq', '/api/terceirizados/t2')).status, 404);
});
test('painéis do ClickUp: PO só vê o painel do seu setor e não abre o dos outros', async () => {
  assert.deepEqual((await ler('poArq', '/api/clickup/dashboards')).corpo.paineis.map((p) => p.area), ['Arquitetura']);
  assert.equal((await ler('diretoria', '/api/clickup/dashboards')).corpo.paineis.length, 3);
  assert.equal((await ler('poArq', '/api/clickup/dashboards/inf/resumo')).status, 404);
  assert.equal((await ler('poArq', '/api/clickup/dashboards/inf/tarefas')).status, 404);
});

async function enviar(quem, metodo, rota, corpo) {
  const token = jwt.sign({ id: 'u-' + quem, nome: quem, ...PESSOAS[quem] }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + rota, { method: metodo, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(corpo || {}) });
  return r.status;
}
test('escrita: PO não grava em projeto de outro setor (404, nada é alterado)', async () => {
  assert.equal(await enviar('poArq', 'POST', '/api/planejamento', { idProjeto: 'i1', nomeProjeto: 'x' }), 404);
  assert.equal(await enviar('poArq', 'POST', '/api/planejamento/i1/travar'), 404);
  assert.equal(await enviar('poArq', 'POST', '/api/planejamento/i1/destravar', { motivo: 'x' }), 404);
  assert.equal(await enviar('poArq', 'POST', '/api/planejamento/pi/baseline'), 404);
  assert.equal(await enviar('poArq', 'PUT', '/api/projetos/i1', { Nome: 'x' }), 404);
  assert.equal(await enviar('poArq', 'POST', '/api/projetos/i1/vincular-clickup', { clickupId: '1' }), 404);
  assert.equal(await enviar('poArq', 'PUT', '/api/terceirizados/t2', { Status: 'Autorizado' }), 404);
  assert.equal(await enviar('poArq', 'DELETE', '/api/terceirizados/t2'), 403) // PO nem cria nem exclui terceirizado;
  assert.equal(await enviar('poArq', 'POST', '/api/terceirizados', { idProjeto: 'i1', servico: 's', fornecedor: 'f' }), 403);
});

test('aprovar, rejeitar e replanejar: PO de outro setor recebe 404; id que não existe também', async () => {
  for (const rota of ['/api/planejamento/pi/aprovar', '/api/planejamento/pi/rejeitar']) {
    assert.equal(await enviar('poArq', 'POST', rota, { comentario: 'x' }), 404, rota);
  }
  assert.equal(await enviar('poArq', 'POST', '/api/planejamento/pi/aprovar', { acao: 'replanejamento', comentario: 'reabrir' }), 404);
  assert.equal(await enviar('poSemSetor', 'POST', '/api/planejamento/pa/aprovar', { acao: 'replanejamento', comentario: 'reabrir' }), 404);
});

test('leituras do plano de outro setor: comparativo, despesas do OPP e importar O.S. dão 404 ao PO', async () => {
  for (const rota of ['/api/planejamento/pi/comparativo', '/api/planejamento/i1/comparativo', '/api/planejamento/i1/despesas-opp',
    '/api/planejamento/i1/despesas-opp?centroCusto=123', '/api/planejamento/pi/importar-os', '/api/planejamento/i1/importar-os?nrOs=999', '/api/planejamento/zzz/importar-os?nrOs=999']) {
    const r = await ler('poArq', rota);
    assert.equal(r.status, 404, rota);
  }
});

test('POST /api/planejamento: PO precisa informar um projeto que exista, do seu setor', async () => {
  assert.equal(await enviar('poArq', 'POST', '/api/planejamento', { nomeProjeto: 'sem projeto' }), 400);
  assert.equal(await enviar('poArq', 'POST', '/api/planejamento', { idProjeto: 'nao-existe', nomeProjeto: 'x' }), 404);
});

test('projetos: PO não cria projeto em outro setor nem muda o setor do seu', async () => {
  assert.equal(await enviar('poArq', 'POST', '/api/projetos', { nome: 'Novo', cliente: 'C', setor: 'Infraestrutura' }), 403);
  assert.equal(await enviar('poArq', 'POST', '/api/projetos', { nome: 'Novo', cliente: 'C' }), 403);
  assert.equal(await enviar('poArq', 'PUT', '/api/projetos/a1', { Setor: 'Infraestrutura' }), 403);
  assert.equal(await enviar('poArq', 'PUT', '/api/projetos/a1', { setor: 'Saneamento' }), 403);
});
