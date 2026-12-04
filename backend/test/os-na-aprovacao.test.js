// O.S. na aprovação (Beto, 04/12/2026, caminho 3): liga a O.S. que os títulos do centro de custo já mostram, em vez de criar outra. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');
const { decidirOSNaAprovacao, lerTitulosParaDecidir } = require('../src/utils/osNaAprovacao');

// ── regra pura ──
const plano = (extra) => ({ ID: 'p', ID_Centro_Custo_OPP: '777', Nr_OS_OPP: '', Dados_JSON: '{}', ...(extra || {}) });
const titulo = (doc, centro, cliente) => ({ n_documento_rec: doc, id_centro_custos: centro, nome_cliente: cliente || 'C', valor_rec: '10', liquidado_rec: 'Nao', centro_custos_rec: 'ARQ X' });

test('regra: já tem O.S. mantém; uma O.S. nos títulos liga; várias ou ilegível não cria; sem título cria', () => {
  assert.deepStrictEqual(decidirOSNaAprovacao(plano({ Nr_OS_OPP: '78' }), []).acao, 'manter');
  const liga = decidirOSNaAprovacao(plano(), [titulo('55 - 1', '777'), titulo('55 - 2', '777'), titulo('9 - 1', '888')]);
  assert.strictEqual(liga.acao, 'ligar'); assert.strictEqual(liga.os, '55');
  assert.strictEqual(decidirOSNaAprovacao(plano(), [titulo('55 - 1', '777'), titulo('56 - 1', '777')]).acao, 'nao-criar');
  assert.strictEqual(decidirOSNaAprovacao(plano(), [titulo('sem numero', '777')]).acao, 'nao-criar');
  assert.strictEqual(decidirOSNaAprovacao(plano(), [titulo('55 - 1', '777', 'A'), titulo('55 - 2', '777', 'B')]).acao, 'nao-criar');
  assert.strictEqual(decidirOSNaAprovacao(plano(), [titulo('9 - 1', '888')]).acao, 'criar');
  assert.strictEqual(decidirOSNaAprovacao(plano({ ID_Centro_Custo_OPP: '' }), []).acao, 'criar');
  assert.strictEqual(decidirOSNaAprovacao(plano(), null).acao, 'nao-criar');
});

// ── rota de aprovação ──
const planos = {};
const gravacoes = [];
const bancoFalso = new Proxy({
  async findOne(t, pred) {
    if (t === 'Planejamentos') return Object.values(planos).find(pred) || null;
    if (t === 'Projetos_Contratos') return Object.values(planos).map((p) => ({ ID_Projeto: p.ID_Projeto, Setor: p.Setor })).find(pred) || null;
    return null;
  },
  async updateRowById(t, campo, id, dados) { gravacoes.push({ t, id, dados }); if (t === 'Planejamentos' && planos[id]) planos[id] = { ...dados }; return true; },
  async readSheet() { return []; },
  async findRows(t, pred) {
    if (t === 'Planejamentos') return Object.values(planos).filter(pred);
    if (t === 'Alertas') return alertasExistentes.filter(pred);
    return [];
  },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
let titulosOPP = []; let oppForaDoAr = false; let osCriadas = 0;
injetar('src/services/oppService.js', {
  oppRequest: async (m, url) => {
    if (oppForaDoAr) throw new Error('OPP fora do ar');
    if (/centros-custo/.test(url)) return [];
    if (/contas-receber/.test(url)) return /offset=0/.test(url) ? titulosOPP : [];
    return [];
  },
  criarOSDoPlano: async () => { osCriadas += 1; return { id_ordem: 9001 }; },
});
const alertasCriados = []; let alertasExistentes = [];
injetar('src/services/alertService.js', { createAlert: async (a) => { alertasCriados.push(a); }, checkAllAlerts: async () => {} });
const app = express();
app.use(express.json());
app.use('/api/planejamento', require('../src/routes/planejamento'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

async function aprovar(id) {
  const token = jwt.sign({ id: 'u-dir', nome: 'dir', email: 'dir@x', perfil: 'Admin', perfilCadastro: 'Diretoria' }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/planejamento/' + id + '/aprovar', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ acao: 'aprovar' }) });
  return { status: r.status, corpo: await r.json().catch(() => ({})) };
}
function novoPlano(id, extra) {
  planos[id] = { ID: id, ID_Projeto: 'proj-' + id, Nome_Projeto: 'Obra ' + id, Setor: 'Arquitetura', Status: 'Pendente Aprovação', Criado_Por: 'outra', Dados_JSON: '{}', ID_Centro_Custo_OPP: '777', Nr_OS_OPP: '', ...(extra || {}) };
  return id;
}
function reset() { gravacoes.length = 0; osCriadas = 0; oppForaDoAr = false; alertasCriados.length = 0; alertasExistentes = []; }

test('aprovar: títulos do centro apontam uma O.S. -> liga essa, não cria outra', async () => {
  reset(); titulosOPP = [titulo('55 - 1', '777'), titulo('55 - 2', '777')];
  const r = await aprovar(novoPlano('a1'));
  assert.strictEqual(r.status, 200, JSON.stringify(r.corpo));
  assert.strictEqual(osCriadas, 0);
  assert.strictEqual(planos.a1.Nr_OS_OPP, '55');
});

test('aprovar: títulos apontam várias O.S. -> não cria nem liga', async () => {
  reset(); titulosOPP = [titulo('55 - 1', '777'), titulo('56 - 1', '777')];
  const r = await aprovar(novoPlano('a2'));
  assert.strictEqual(r.status, 200, JSON.stringify(r.corpo));
  assert.strictEqual(osCriadas, 0);
  assert.strictEqual(planos.a2.Nr_OS_OPP, '');
  assert.strictEqual(planos.a2.Status, 'Aprovado');
});

test('aprovar: centro sem título no OPP -> cria a O.S. como antes', async () => {
  reset(); titulosOPP = [titulo('9 - 1', '888')];
  const r = await aprovar(novoPlano('a3'));
  assert.strictEqual(r.status, 200, JSON.stringify(r.corpo));
  assert.strictEqual(osCriadas, 1);
  assert.strictEqual(planos.a3.Nr_OS_OPP, '9001');
});

test('aprovar: plano que já tem O.S. não lê o OPP nem cria', async () => {
  reset(); titulosOPP = [titulo('55 - 1', '777')];
  const r = await aprovar(novoPlano('a4', { Nr_OS_OPP: '78' }));
  assert.strictEqual(r.status, 200, JSON.stringify(r.corpo));
  assert.strictEqual(osCriadas, 0);
  assert.strictEqual(planos.a4.Nr_OS_OPP, '78');
});

test('aprovar: OPP fora do ar ao conferir a O.S. -> aprova, não cria (para não duplicar)', async () => {
  reset(); oppForaDoAr = true;
  const r = await aprovar(novoPlano('a5'));
  assert.strictEqual(r.status, 200, JSON.stringify(r.corpo));
  assert.strictEqual(osCriadas, 0);
  assert.strictEqual(planos.a5.Nr_OS_OPP, '');
  assert.strictEqual(planos.a5.Status, 'Aprovado');
});

test('aprovar sem criar nem ligar: avisa o Financeiro uma vez só (com o motivo)', async () => {
  reset(); titulosOPP = [titulo('55 - 1', '777'), titulo('56 - 1', '777')];
  const r = await aprovar(novoPlano('b1'));
  assert.strictEqual(r.status, 200, JSON.stringify(r.corpo));
  const al = alertasCriados.filter((a) => a.tipo === 'OS_OPP_NAO_CRIADA');
  assert.strictEqual(al.length, 1);
  assert.deepStrictEqual(al[0].setorDestino, ['Financeiro']);
  assert.strictEqual(al[0].idProjeto, 'proj-b1');
  assert.match(al[0].mensagem, /55, 56/);
  // já existe alerta ativo para o projeto: não duplica
  reset(); alertasExistentes = [{ Tipo_Alerta: 'OS_OPP_NAO_CRIADA', ID_Projeto: 'proj-b2', Status: 'ativo' }];
  titulosOPP = [titulo('55 - 1', '777'), titulo('56 - 1', '777')];
  assert.strictEqual((await aprovar(novoPlano('b2'))).status, 200);
  assert.strictEqual(alertasCriados.filter((a) => a.tipo === 'OS_OPP_NAO_CRIADA').length, 0);
});

test('aprovar ligando ou criando a O.S.: não gera o aviso', async () => {
  reset(); titulosOPP = [titulo('55 - 1', '777')];
  assert.strictEqual((await aprovar(novoPlano('b3'))).status, 200);
  titulosOPP = [titulo('9 - 1', '888')];
  assert.strictEqual((await aprovar(novoPlano('b4'))).status, 200);
  assert.strictEqual(alertasCriados.filter((a) => a.tipo === 'OS_OPP_NAO_CRIADA').length, 0);
});

// ── leitura dos títulos: páginas, corte e prazo ──
test('lerTitulosParaDecidir: junta as páginas e para na primeira incompleta', async () => {
  const chamadas = [];
  const req = async (m, url) => { chamadas.push(url); const o = Number(/offset=(\d+)/.exec(url)[1]); return o < 500 ? Array.from({ length: 250 }, (_, i) => ({ i: o + i })) : [{ i: 'ultimo' }]; };
  const r = await lerTitulosParaDecidir(req);
  assert.strictEqual(r.length, 501);
  assert.strictEqual(chamadas.length, 3);
  assert.ok(chamadas.every((u) => /lixeira=Nao/.test(u)));
});

test('lerTitulosParaDecidir: passou do limite de páginas é leitura incompleta (erro), não lista parcial', async () => {
  const req = async () => Array.from({ length: 250 }, () => ({}));
  await assert.rejects(() => lerTitulosParaDecidir(req, { maxPaginas: 3 }), /leitura incompleta/);
});

test('lerTitulosParaDecidir: OPP que demora além do prazo vira erro', async () => {
  const req = () => new Promise(() => {}); // nunca responde
  const t0 = Date.now();
  await assert.rejects(() => lerTitulosParaDecidir(req, { timeoutMs: 80 }), /não respondeu/);
  assert.ok(Date.now() - t0 < 2000);
});

test('aprovar com o OPP fora do ar: não cria (para não duplicar) e avisa o Financeiro', async () => {
  reset();
  oppForaDoAr = true;
  const r = await aprovar(novoPlano('b5'));
  assert.strictEqual(r.status, 200, JSON.stringify(r.corpo));
  assert.strictEqual(osCriadas, 0);
  assert.strictEqual(alertasCriados.filter((a) => a.tipo === 'OS_OPP_NAO_CRIADA').length, 1);
});
