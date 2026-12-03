// Relatórios, relatório final e horas do ClickUp: o PO só recebe o que é do seu setor (revisão de 02/12/2026).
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
    { ID: 'pi', ID_Projeto: 'i1', Setor: '', Status: 'Aprovado', Dados_JSON: '{}', Valor_Contrato: '200' },
    { ID: 'ps', ID_Projeto: 's1', Setor: 'Saneamento', Status: 'Aprovado', Dados_JSON: '{}', Valor_Contrato: '300' },
  ],
  Alertas: [
    { ID: 'x1', ID_Projeto: 'a1', Status: 'ativo', Setor_Destino: 'PO', Nivel: 'warn', Data_Geracao: '2026-12-01' },
    { ID: 'x2', ID_Projeto: 'i1', Status: 'ativo', Setor_Destino: 'PO', Nivel: 'warn', Data_Geracao: '2026-12-01' },
  ],
  Medicoes: [], Terceirizados: [
    { ID: 't1', ID_Projeto: 'a1', Setor: 'Arquitetura' }, { ID: 't2', ID_Projeto: 'i1', Setor: '' },
  ], OrdensCompra_OPP: [], Log_Importacoes: [{ Arquivo: 'a.csv' }, { Arquivo: 'i.csv' }, { Arquivo: 'c.csv' }], Custos_OPP: [{ ID_Projeto: 'a1', Tipo: 'A pagar', Valor_Lancado: '1.500,50' }, { ID_Projeto: 'i1', Tipo: 'A pagar', Valor_Lancado: '9' }], Log_Horas: [{ ID_Projeto: 'a1', Horas_Logadas: '2', Colaborador: 'x' }, { ID_Projeto: 'i1', Horas_Logadas: '3', Colaborador: 'y' }],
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
injetar('src/services/oppService.js', { oppRequest: async () => [] });
injetar('src/services/alertService.js', { createAlert: async () => {}, checkAllAlerts: async () => {} });

const app = express();
app.use(express.json());
app.use('/api/relatorios', require('../src/routes/relatorios'));
app.use('/api/relatorio-final', require('../src/routes/relatorio-final'));
app.use('/api/clickup', require('../src/routes/clickup'));
app.use('/api/planejamento', require('../src/routes/planejamento'));
app.use('/api/baseline-real', require('../src/routes/baseline-real'));
app.use('/api/dashboard-financeiro', require('../src/routes/dashboard-financeiro'));
app.use('/api/opp', require('../src/routes/opp'));
app.use('/api/opportune', require('../src/routes/opportune'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

const PESSOAS = {
  poArq: { perfil: 'PO', perfilCadastro: 'PO', email: 'arquitetura@x.com' },
  poSan: { perfil: 'PO', perfilCadastro: 'PO', email: 'saneamento@x.com' },
  poSemSetor: { perfil: 'PO', perfilCadastro: 'PO', email: 'cassio@x.com' },
  diretoria: { perfil: 'Admin', perfilCadastro: 'Diretoria', email: 'roberto@x.com' },
};
async function ler(quem, rota) {
  const token = jwt.sign({ id: 'u-' + quem, nome: quem, ...PESSOAS[quem] }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + rota, { headers: { authorization: 'Bearer ' + token } });
  let corpo = null; try { corpo = await r.json(); } catch {}
  return { status: r.status, corpo };
}


async function enviar(quem, metodo, rota, corpo) {
  const token = jwt.sign({ id: 'u-' + quem, nome: quem, ...PESSOAS[quem] }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + rota, { method: metodo, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(corpo || {}) });
  return r.status;
}

test('auditoria JSON: PO só enxerga projetos do seu setor; Diretoria vê todos', async () => {
  const po = await ler('poArq', '/api/relatorios/auditoria');
  assert.equal(po.status, 200);
  assert.ok(!JSON.stringify(po.corpo).match(/INF-1|SAN-1/), 'PO viu projeto de outro setor');
  const dir = await ler('diretoria', '/api/relatorios/auditoria');
  assert.equal(dir.status, 200);
  assert.ok(dir.corpo.projetos.length >= po.corpo.projetos.length);
});

test('relatório de terceirizados: PO só recebe os do seu setor', async () => {
  assert.deepEqual((await ler('poArq', '/api/relatorios/terceirizados')).corpo.map((t) => t.ID), ['t1']);
  assert.equal((await ler('diretoria', '/api/relatorios/terceirizados')).corpo.length, 2);
  assert.equal((await ler('poSemSetor', '/api/relatorios/terceirizados')).corpo.length, 0);
});

test('Excel e PDF do planejamento, relatório final e horas do ClickUp: projeto de outro setor dá 404 ao PO', async () => {
  for (const rota of ['/api/relatorios/planejamento/i1/excel', '/api/relatorios/planejamento/i1/pdf', '/api/relatorio-final/i1', '/api/clickup/horas/i1']) {
    assert.equal((await ler('poArq', rota)).status, 404, rota);
    assert.equal((await ler('poSemSetor', rota)).status, 404, 'sem setor ' + rota);
  }
});

test('relatório final e horas do ClickUp: o PO lê o do seu setor e a Diretoria lê qualquer um', async () => {
  assert.equal((await ler('poArq', '/api/relatorio-final/a1')).status, 200);
  assert.equal((await ler('poArq', '/api/clickup/horas/a1')).status, 200);
  assert.equal((await ler('diretoria', '/api/relatorio-final/i1')).status, 200);
  assert.equal((await ler('diretoria', '/api/clickup/horas/i1')).status, 200);
});

test('OPP: PO só chama status, centros de custo e extrato do seu setor; o resto é 403', async () => {
  for (const rota of ['/api/opp/clientes', '/api/opp/os', '/api/opp/campos-disponiveis', '/api/opp/conferencia-comissoes', '/api/opp/financeiro-cliente?idCliente=1', '/api/opp/financeiro/oc/1', '/api/opp/extrato-por-projeto']) {
    assert.equal((await ler('poArq', rota)).status, 403, rota);
  }
  assert.equal(await enviar('poArq', 'POST', '/api/opp/sync', {}), 403);
  assert.equal((await ler('poArq', '/api/opp/extrato/i1')).status, 404);
  assert.equal((await ler('poSemSetor', '/api/opp/extrato/a1')).status, 404);
});

test('OPP: Diretoria não é barrada pela trava do PO', async () => {
  assert.notEqual((await ler('diretoria', '/api/opp/campos-disponiveis')).status, 403);
  assert.notEqual((await ler('diretoria', '/api/opp/extrato/i1')).status, 403);
});

test('Opportune: resumo de projeto de outro setor dá 404 ao PO; no seu setor soma certo com valor em formato BR', async () => {
  assert.equal((await ler('poArq', '/api/opportune/resumo/i1')).status, 404);
  const r = await ler('poArq', '/api/opportune/resumo/a1');
  assert.equal(r.status, 200);
  assert.equal(r.corpo.totalAPagar, 1500.5);
});

test('OPP e Opportune: o PO mantém o que é dele; barra final e maiúsculas não contornam; projeto inexistente e de outro setor respondem igual', async () => {
  assert.equal((await ler('poArq', '/api/opp/status')).status === 403, false);
  assert.equal((await ler('poArq', '/api/opp/centros-custo')).status === 403, false);
  assert.equal((await ler('poArq', '/api/opp/extrato/a1')).status === 404, false);
  for (const rota of ['/api/opp/status/', '/api/opp/STATUS', '/api/opp/extrato/a1/']) assert.equal((await ler('poArq', rota)).status, 403, rota);
  const outro = await ler('poArq', '/api/opp/extrato/i1');
  const inexistente = await ler('poArq', '/api/opp/extrato/nao-existe');
  assert.equal(outro.status, 404);
  assert.deepEqual(outro.corpo, inexistente.corpo);
  for (const rota of ['/api/opp/vincular-os', '/api/opp/auto-vincular', '/api/opp/clientes']) assert.equal(await enviar('poArq', 'POST', rota, {}), 403, rota);
});

test('Opportune: o log de importações não guarda projeto, então o PO recebe lista vazia', async () => {
  assert.deepEqual((await ler('poArq', '/api/opportune/logs')).corpo, []);
  assert.equal((await ler('diretoria', '/api/opportune/logs')).corpo.length, 3);
});

test('baseline real: PO só vê projetos do seu setor, mesmo quando o plano vem sem setor; dashboard financeiro é 403 ao PO', async () => {
  const po = await ler('poArq', '/api/baseline-real');
  assert.equal(po.status, 200);
  assert.deepEqual(po.corpo.projetos.map((p) => p.idProjeto), ['a1']);
  const infraPO = await ler('poSemSetor', '/api/baseline-real');
  assert.equal(infraPO.corpo.projetos.length, 0);
  assert.equal((await ler('diretoria', '/api/baseline-real')).corpo.projetos.length, 3);
  assert.equal((await ler('poArq', '/api/dashboard-financeiro')).status, 403);
});

test('setor do PO vale o do projeto cadastrado: plano com setor diferente, projeto sem cadastro e PO de cada setor', async () => {
  tabelas.Planejamentos.push({ ID: 'pz', ID_Projeto: 'a1', Setor: 'Saneamento', Status: 'Aprovado', Dados_JSON: '{}', Valor_Contrato: '5' });
  tabelas.Planejamentos.push({ ID: 'po', ID_Projeto: 'orfao', Setor: 'Arquitetura', Status: 'Aprovado', Dados_JSON: '{}', Valor_Contrato: '5' });
  const base = (await ler('poArq', '/api/baseline-real')).corpo.projetos.map((p) => p.idProjeto);
  assert.deepEqual(base, ['a1', 'a1']);
  assert.ok(!base.includes('orfao'));
  assert.deepEqual((await ler('poSan', '/api/baseline-real')).corpo.projetos.map((p) => p.idProjeto), ['s1']);
  const lista = (await ler('poArq', '/api/planejamento')).corpo.map((p) => p.ID).sort();
  assert.deepEqual(lista, ['pa', 'pz']);
  assert.equal((await ler('poSan', '/api/planejamento/pz/comparativo')).status, 404);
  assert.equal((await ler('poArq', '/api/planejamento/po/comparativo')).status, 404);
  tabelas.Planejamentos.splice(-2);
});

test('baseline real: plano de projeto sem cadastro aparece com o setor do plano para a Diretoria e fica fora para o PO', async () => {
  tabelas.Planejamentos.push({ ID: 'pq', ID_Projeto: 'orfao2', Nome_Projeto: 'Sem cadastro', Setor: 'Arquitetura', Status: 'Aprovado', Dados_JSON: '{}', Valor_Contrato: '5' });
  const dir = (await ler('diretoria', '/api/baseline-real')).corpo.projetos.find((p) => p.idProjeto === 'orfao2');
  assert.equal(dir.setor, 'Arquitetura');
  assert.equal('setorDoProjeto' in dir, false);
  assert.ok(!(await ler('poArq', '/api/baseline-real')).corpo.projetos.some((p) => p.idProjeto === 'orfao2'));
  tabelas.Planejamentos.pop();
});

test('PDFs na identidade da Jota Barros: planejamento e auditoria saem como PDF de verdade, com a faixa e o rodapé', async () => {
  const token = jwt.sign({ id: 'u-diretoria', nome: 'diretoria', ...PESSOAS.diretoria }, process.env.JWT_SECRET, { expiresIn: '1h' });
  for (const rota of ['/api/relatorios/planejamento/a1/pdf', '/api/relatorios/auditoria/pdf']) {
    const r = await fetch(base + rota, { headers: { authorization: 'Bearer ' + token } });
    assert.equal(r.status, 200, rota);
    assert.match(r.headers.get('content-type'), /application\/pdf/);
    const b = Buffer.from(await r.arrayBuffer());
    assert.equal(b.slice(0, 5).toString(), '%PDF-', rota);
    assert.ok(b.length > 20000, 'a logo vai dentro do PDF: ' + b.length);
    if (process.env.SALVAR_PDFS_DE_TESTE) require('node:fs').writeFileSync(process.env.SALVAR_PDFS_DE_TESTE + '/' + rota.split('/').slice(-2).join('-') + '.pdf', b);
  }
});
