// Um centro de custo, uma O.S. (Beto, 04/12/2026): rotas do Vincular O.S. e do Planejamento, com banco e OPP falsos. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const planos = [
  { ID: 'novo', ID_Projeto: 'p-novo', Nome_Projeto: 'ARQ NOVO', Status: 'Aprovado', Nr_OS_OPP: '' },
  { ID: 'uma', ID_Projeto: 'p-uma', Nome_Projeto: 'ARQ UMA', Status: 'Aprovado', Nr_OS_OPP: '78' },
  { ID: 'antigo', ID_Projeto: 'p-antigo', Nome_Projeto: 'SAN ANTIGO', Status: 'Aprovado', Nr_OS_OPP: '83,86,116' },
  { ID: 'ligada', ID_Projeto: 'p-ligada', Nome_Projeto: 'ARQ COM OCULTA', Status: 'Aprovado', Nr_OS_OPP: '4' },
  { ID: 'rasc', ID_Projeto: 'p-rasc', Nome_Projeto: 'ARQ RASCUNHO', Status: 'Rascunho', Nr_OS_OPP: '55' },
];
const projetos = [{ ID_Projeto: 'p-rasc', Setor: 'Arquitetura' }, { ID_Projeto: 'p-novo', Setor: 'Arquitetura' }];
const gravacoes = [];
const bancoFalso = new Proxy({
  async readSheet(t) { return t === 'Planejamentos' ? planos : t === 'Projetos_Contratos' ? projetos : []; },
  async findOne(t, pred) { return (t === 'Planejamentos' ? planos : t === 'Projetos_Contratos' ? projetos : []).find(pred) || null; },
  async findRows(t, pred) { return (t === 'Planejamentos' ? planos : []).filter(pred); },
  async updateRowById(t, campo, id, dados) {
    gravacoes.push({ t, id, dados });
    const i = planos.findIndex((p) => p.ID === id);
    if (t === 'Planejamentos' && i >= 0) planos[i] = { ...dados };
    return true;
  },
  async insertRow(t, dados) { gravacoes.push({ t, id: 'novo-insert', dados }); return true; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/alertService.js', { createAlert: async () => {}, checkAllAlerts: async () => {} });
// Títulos do OPP: O.S. 4 (oculta, ligada), 1 (oculta, solta), 999 (comum).
injetar('src/services/oppService.js', {
  oppRequest: async (m, url) => (/offset=0/.test(url) ? [
    { n_documento_rec: '4 - 1', nome_cliente: 'C4', valor_rec: '10', liquidado_rec: 'Sim' },
    { n_documento_rec: '1 - 1', nome_cliente: 'C1', valor_rec: '10', liquidado_rec: 'Sim' },
    { n_documento_rec: '999 - 1', nome_cliente: 'C999', valor_rec: '10', liquidado_rec: 'Nao' },
  ] : []),
  criarOSDoPlano: async () => ({}),
});

const app = express();
app.use(express.json());
app.use('/api/opp', require('../src/routes/opp'));
app.use('/api/planejamento', require('../src/routes/planejamento'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

const diretoria = { perfil: 'Admin', perfilCadastro: 'Diretoria', email: 'roberto@x.com' };
async function chamar(metodo, rota, corpo) {
  const token = jwt.sign({ id: 'u1', nome: 'Beto', ...diretoria }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + rota, {
    method: metodo,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  return { status: r.status, corpo: await r.json().catch(() => ({})) };
}
const planoAtual = (id) => planos.find((p) => p.ID === id);

test('vincular-os: projeto sem O.S. recebe uma; com uma, não ganha segunda (409); "49 154" conta como duas', async () => {
  assert.strictEqual((await chamar('POST', '/api/opp/vincular-os', { idPlanejamento: 'novo', nrOsOpp: '999' })).status, 200);
  assert.strictEqual(planoAtual('novo').Nr_OS_OPP, '999');
  const r = await chamar('POST', '/api/opp/vincular-os', { idPlanejamento: 'novo', nrOsOpp: '999,1000' });
  assert.strictEqual(r.status, 409);
  assert.strictEqual(r.corpo.codigo, 'UMA_OS_POR_CENTRO_DE_CUSTO');
  assert.strictEqual(planoAtual('novo').Nr_OS_OPP, '999');
  assert.strictEqual((await chamar('POST', '/api/opp/vincular-os', { idPlanejamento: 'uma', nrOsOpp: '78 113' })).status, 409);
  assert.strictEqual((await chamar('POST', '/api/opp/vincular-os', { idPlanejamento: 'uma', nrOsOpp: '78;113' })).status, 409);
  assert.strictEqual(planoAtual('uma').Nr_OS_OPP, '78');
});

test('vincular-os: projeto antigo com várias só perde O.S.; desvincular sempre pode', async () => {
  assert.strictEqual((await chamar('POST', '/api/opp/vincular-os', { idPlanejamento: 'antigo', nrOsOpp: '83,86,116,129' })).status, 409);
  assert.strictEqual((await chamar('POST', '/api/opp/vincular-os', { idPlanejamento: 'antigo', nrOsOpp: '83 86' })).status, 200);
  assert.strictEqual(planoAtual('antigo').Nr_OS_OPP, '83,86'); // gravado com separador único
  assert.strictEqual((await chamar('POST', '/api/opp/vincular-os', { idPlanejamento: 'antigo', nrOsOpp: '' })).status, 200);
  assert.strictEqual(planoAtual('antigo').Nr_OS_OPP, '');
});

test('auto-vincular: recusa o item com várias O.S. e aplica o resto', async () => {
  const r = await chamar('POST', '/api/opp/auto-vincular', { vinculos: [
    { idPlanejamento: 'antigo', nrOsOpp: '1000,1001' }, // vazio depois do teste anterior: várias de uma vez não pode
    { idPlanejamento: 'uma', nrOsOpp: '79' },
  ] });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.corpo.total, 1);
  assert.strictEqual(r.corpo.recusados, 1);
  assert.strictEqual(r.corpo.resultados[0].codigo, 'UMA_OS_POR_CENTRO_DE_CUSTO');
  assert.strictEqual(planoAtual('antigo').Nr_OS_OPP, '');
  assert.strictEqual(planoAtual('uma').Nr_OS_OPP, '79');
});

test('os-para-vincular: O.S. recebida da lista A some, a ligada a projeto fica, ?ocultas=1 mostra tudo', async () => {
  const a = await chamar('GET', '/api/opp/os-para-vincular');
  assert.strictEqual(a.status, 200);
  const nums = a.corpo.osOpp.map((o) => o.os).sort();
  assert.deepStrictEqual(nums, ['4', '999']); // a 1 saiu; a 4 está ligada ao projeto "ligada"
  assert.strictEqual(a.corpo.ocultas, 1);
  assert.strictEqual(a.corpo.ocultasVisiveis, false);
  const b = await chamar('GET', '/api/opp/os-para-vincular?ocultas=1');
  assert.deepStrictEqual(b.corpo.osOpp.map((o) => o.os).sort(), ['1', '4', '999']);
  assert.strictEqual(b.corpo.ocultas, 0);
  assert.strictEqual(b.corpo.ocultasVisiveis, true);
});

test('planejamento: o corpo não troca a O.S. gravada (nem apaga quando vem vazio)', async () => {
  const corpo = { idProjeto: 'p-rasc', nomeProjeto: 'ARQ RASCUNHO', status: 'Rascunho', medicoes: [] };
  assert.strictEqual((await chamar('POST', '/api/planejamento', { ...corpo, nrOsOpp: '49,154' })).status, 200);
  assert.strictEqual(planoAtual('rasc').Nr_OS_OPP, '55');
  assert.strictEqual((await chamar('POST', '/api/planejamento', { ...corpo, nrOsOpp: '' })).status, 200);
  assert.strictEqual(planoAtual('rasc').Nr_OS_OPP, '55');
});

test('planejamento novo nasce sem O.S. mesmo que o corpo mande uma', async () => {
  const antes = gravacoes.length;
  const r = await chamar('POST', '/api/planejamento', { idProjeto: 'p-inedito', nomeProjeto: 'ARQ INEDITO', status: 'Rascunho', nrOsOpp: '49,154', medicoes: [] });
  assert.strictEqual(r.status, 201);
  const ins = gravacoes.slice(antes).find((g) => g.t === 'Planejamentos' && g.id === 'novo-insert');
  assert.ok(ins, 'o plano novo deveria ter sido inserido');
  assert.strictEqual(ins.dados.Nr_OS_OPP, '');
});
