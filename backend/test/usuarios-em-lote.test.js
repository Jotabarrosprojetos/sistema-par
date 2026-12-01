// Cadastro de usuários em lote com primeiro acesso (Beto, 01/12/2026): lógica pura e rota HTTP real, com banco falso. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const express = require('express');
const { gerarSenhaProvisoria, planejarImportacao, normalizarPerfil, MAX_LINHAS } = require('../src/utils/usuariosEmLote');

// ── lógica pura ────────────────────────────────────────────────────────────────
test('senha provisória: 12 caracteres, com maiúscula, minúscula, dígito e símbolo, sem caracteres ambíguos, e não repete', () => {
  const vistas = new Set();
  for (let i = 0; i < 500; i++) {
    const s = gerarSenhaProvisoria();
    assert.equal(s.length, 12);
    assert.match(s, /[A-Z]/); assert.match(s, /[a-z]/); assert.match(s, /[0-9]/); assert.match(s, /[@#$%&*+=?]/);
    assert.doesNotMatch(s, /[0OIl1]/);
    assert.doesNotMatch(s[0], /[@#$%&*+=?]/, 'não começa por símbolo (fórmula no Excel)');
    vistas.add(s);
  }
  assert.equal(vistas.size, 500);
});

const existentes = [
  { ID: 'u-eu', Email: 'beto@x.com', Perfil: 'Diretoria', Nome: 'Beto' },
  { ID: 'u-gab', Email: 'rh@x.com', Perfil: 'Leitura-Financeiro', Nome: 'Gabriela' },
  { ID: 'u-adm', Email: 'adm@x.com', Perfil: 'Admin', Nome: 'TI' },
];
const quemDiretoria = { id: 'u-eu', perfil: 'Admin', perfilCadastro: 'Diretoria' };

test('planejar: cria o novo, pula quem já existe (a menos que peça para redefinir), pula o próprio usuário', () => {
  const linhas = [
    { nome: 'Cassio', email: ' Arquitetura@X.com ', perfil: 'po', setor: 'Arquitetura' },
    { nome: 'Gabriela', email: 'rh@x.com', perfil: 'Financeiro' },
    { nome: 'Beto', email: 'beto@x.com', perfil: 'Diretoria' },
  ];
  const p = planejarImportacao(linhas, existentes, quemDiretoria);
  assert.deepEqual(p.map((x) => x.acao), ['criar', 'pular', 'pular']);
  assert.equal(p[0].email, 'arquitetura@x.com');
  assert.equal(p[0].perfil, 'PO');
  const r = planejarImportacao(linhas, existentes, quemDiretoria, { redefinirExistentes: true });
  assert.deepEqual(r.map((x) => x.acao), ['criar', 'redefinir', 'pular']);
  assert.equal(r[1].idExistente, 'u-gab');
  assert.match(r[2].motivo, /próprio usuário/);
});

test('planejar: erros de nome, e-mail, perfil, repetição e Admin', () => {
  const p = planejarImportacao([
    { nome: '', email: 'a@x.com', perfil: 'PO' },
    { nome: 'B', email: 'sem-arroba', perfil: 'PO' },
    { nome: 'C', email: 'c@x.com', perfil: 'Chefe' },
    { nome: 'D', email: 'd@x.com', perfil: 'PO' },
    { nome: 'D2', email: 'D@x.com', perfil: 'PO' },
  ], existentes, quemDiretoria);
  assert.deepEqual(p.map((x) => x.acao), ['erro', 'erro', 'erro', 'criar', 'erro']);
  assert.match(p[0].motivo, /Nome/); assert.match(p[1].motivo, /E-mail/); assert.match(p[2].motivo, /Perfil inválido/); assert.match(p[4].motivo, /repetido/);
  const naoAdmin = { id: 'x', perfil: 'Diretoria' };
  const q = planejarImportacao([{ nome: 'Novo', email: 'n@x.com', perfil: 'Admin' }, { nome: 'TI', email: 'adm@x.com', perfil: 'PO' }], existentes, naoAdmin, { redefinirExistentes: true });
  assert.deepEqual(q.map((x) => x.acao), ['erro', 'erro']);
  assert.equal(normalizarPerfil(' leitura-financeiro '), 'Leitura-Financeiro');
});

// ── rota HTTP ──────────────────────────────────────────────────────────────────
const usuarios = [
  { ID: 'u-eu', Email: 'beto@x.com', Perfil: 'Diretoria', Nome: 'Beto', Senha_Hash: 'hash-antigo-beto', Ativo: 'true' },
  { ID: 'u-gab', Email: 'rh@x.com', Perfil: 'Leitura-Financeiro', Nome: 'Gabriela', Senha_Hash: 'hash-antigo', Ativo: 'false' },
];
const insercoes = []; const atualizacoes = []; const auditorias = [];
const bancoFalso = new Proxy({
  async readSheet(t) { return t === 'USER' ? usuarios : []; },
  async insertRow(t, d) { insercoes.push({ t, d }); return d; },
  async updateRowById(t, campo, id, d) { atualizacoes.push({ t, id, d }); return true; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/middleware/audit.js', { auditMiddleware: () => (q, s, n) => n(), registrarRecusa: () => (q, s, n) => n(), registrarAuditoria: async (a) => { auditorias.push(a); } });

const router = require('../src/routes/auth');
const app = express();
app.use(express.json());
app.use('/api/auth', router);
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

const PESSOAS = {
  diretoria:  { id: 'u-eu', perfil: 'Admin', perfilCadastro: 'Diretoria' },
  adminTI:    { id: 'u-ti', perfil: 'Admin', perfilCadastro: 'Admin' },
  financeiro: { id: 'u-fin', perfil: 'Admin', perfilCadastro: 'Financeiro' },
  po:         { id: 'u-po', perfil: 'PO', perfilCadastro: 'PO' },
};
async function importar(quem, corpo) {
  const token = jwt.sign({ nome: quem, email: quem + '@x', ...PESSOAS[quem] }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/auth/usuarios/importar', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify(corpo) });
  let json = {}; try { json = await r.json(); } catch { json = {}; }
  return { status: r.status, corpo: json, cache: r.headers.get('cache-control') };
}
const LINHAS = [
  { nome: 'Cassio Dutra', email: 'arquitetura@x.com', perfil: 'PO', setor: 'Arquitetura' },
  { nome: 'Gabriela', email: 'rh@x.com', perfil: 'Financeiro' },
  { nome: 'Sem Perfil', email: 'x@x.com', perfil: 'Chefe' },
];

test('só Diretoria e Admin de TI importam; Financeiro (Admin no token) e PO levam 403', async () => {
  for (const quem of ['financeiro', 'po']) {
    const r = await importar(quem, { linhas: LINHAS, simular: false });
    assert.equal(r.status, 403, quem);
  }
  assert.equal(insercoes.length, 0);
  assert.equal(atualizacoes.length, 0);
});

test('por padrão só simula: não grava nada, não devolve senha, e a resposta não fica em cache', async () => {
  const r = await importar('diretoria', { linhas: LINHAS });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.simulacao, true);
  assert.deepEqual(r.corpo.resumo, { criar: 1, redefinir: 0, pular: 1, erro: 1 });
  assert.equal(JSON.stringify(r.corpo).includes('senhaProvisoria'), false);
  assert.match(r.cache, /no-store/);
  assert.equal(insercoes.length + atualizacoes.length, 0);
});

test('limites: sem linhas e mais de 50 linhas dão 400', async () => {
  assert.equal((await importar('diretoria', { linhas: [] })).status, 400);
  assert.equal((await importar('diretoria', {})).status, 400);
  const muitas = Array.from({ length: MAX_LINHAS + 1 }, (_, i) => ({ nome: 'P' + i, email: `p${i}@x.com`, perfil: 'PO' }));
  assert.equal((await importar('diretoria', { linhas: muitas })).status, 400);
});

test('importar de verdade: cria com hash (a senha provisória confere), exige trocar a senha, e a auditoria não leva a senha', async () => {
  const r = await importar('diretoria', { linhas: LINHAS, simular: false });
  assert.equal(r.status, 201);
  assert.match(r.cache, /no-store/);
  const criado = r.corpo.itens.find((i) => i.email === 'arquitetura@x.com');
  assert.equal(criado.acao, 'criar');
  assert.equal(criado.senhaProvisoria.length, 12);
  assert.equal(r.corpo.itens.find((i) => i.email === 'rh@x.com').acao, 'pular', 'já cadastrado sem pedir redefinição');
  assert.equal(r.corpo.itens.find((i) => i.email === 'x@x.com').acao, 'erro');
  assert.equal(insercoes.length, 1);
  const gravado = insercoes[0].d;
  assert.equal(gravado.Perfil, 'PO');
  assert.equal(gravado.Deve_Trocar_Senha, 'true');
  assert.notEqual(gravado.Senha_Hash, criado.senhaProvisoria);
  assert.equal(await bcrypt.compare(criado.senhaProvisoria, gravado.Senha_Hash), true);
  assert.equal(auditorias.length, 1);
  assert.equal(auditorias[0].acao, 'IMPORTACAO_USUARIOS');
  assert.equal(JSON.stringify(auditorias).includes(criado.senhaProvisoria), false, 'a senha não pode ir para a auditoria');
  assert.equal(JSON.stringify(auditorias).toLowerCase().includes('senha_hash'), false);
});

test('redefinir existentes: troca senha e perfil, reativa e exige nova troca; o próprio usuário fica de fora', async () => {
  insercoes.length = 0; atualizacoes.length = 0;
  const r = await importar('diretoria', { linhas: [{ nome: 'Gabriela', email: 'rh@x.com', perfil: 'Financeiro' }, { nome: 'Beto', email: 'beto@x.com', perfil: 'Diretoria' }], simular: false, redefinirExistentes: true });
  assert.equal(r.status, 201);
  const gab = r.corpo.itens.find((i) => i.email === 'rh@x.com');
  assert.equal(gab.acao, 'redefinir');
  assert.equal(r.corpo.itens.find((i) => i.email === 'beto@x.com').acao, 'pular');
  assert.equal(atualizacoes.length, 1);
  const g = atualizacoes[0];
  assert.equal(g.id, 'u-gab');
  assert.equal(g.d.Perfil, 'Financeiro');
  assert.equal(g.d.Ativo, 'true');
  assert.equal(g.d.Deve_Trocar_Senha, 'true');
  assert.equal(await bcrypt.compare(gab.senhaProvisoria, g.d.Senha_Hash), true);
});

// ── correções da revisão independente (01/12/2026) ─────────────────────────────
test('sessão antiga (token sem perfilCadastro, perfil Admin) não importa: 403 e nada gravado', async () => {
  PESSOAS.financeiroAntigo = { id: 'u-fin', perfil: 'Admin' };
  PESSOAS.diretoriaAntiga = { id: 'u-eu', perfil: 'Admin' };
  insercoes.length = 0; atualizacoes.length = 0;
  for (const quem of ['financeiroAntigo', 'diretoriaAntiga']) {
    const r = await importar(quem, { linhas: LINHAS, simular: false, redefinirExistentes: true });
    assert.equal(r.status, 403, quem);
    assert.equal(r.corpo.codigo, 'SESSAO_SEM_PERFIL_CADASTRADO', quem);
  }
  assert.equal(insercoes.length + atualizacoes.length, 0);
});

test('Admin: a Diretoria cria o Admin de TI, mas só o Admin de TI redefine a conta de um Admin que já existe', () => {
  const adm = [{ ID: 'u-adm', Email: 'adm@x.com', Perfil: 'Admin', Nome: 'TI', Ativo: 'true' }];
  const diretoria = { id: 'u-eu', perfil: 'Admin', perfilCadastro: 'Diretoria' };
  const ti = { id: 'u-ti', perfil: 'Admin', perfilCadastro: 'Admin' };
  const novoAdmin = { nome: 'Ricardo TI', email: 'novo-adm@x.com', perfil: 'Admin' };
  assert.equal(planejarImportacao([novoAdmin], adm, diretoria)[0].acao, 'criar');
  const reset = { nome: 'TI', email: 'adm@x.com', perfil: 'Admin' };
  assert.equal(planejarImportacao([reset], adm, diretoria, { redefinirExistentes: true })[0].acao, 'erro');
  assert.equal(planejarImportacao([reset], adm, ti, { redefinirExistentes: true })[0].acao, 'redefinir');
  const financeiro = { id: 'u-fin', perfil: 'Admin', perfilCadastro: 'Financeiro' };
  assert.equal(planejarImportacao([novoAdmin], adm, financeiro)[0].acao, 'erro');
});

test('redefinir quem está inativo avisa que vai reativar; nome e e-mail longos demais são recusados', () => {
  const gab = [{ ID: 'u-gab', Email: 'rh@x.com', Perfil: 'Leitura-Financeiro', Nome: 'Gabriela', Ativo: 'false' }];
  const r = planejarImportacao([{ nome: 'Gabriela', email: 'rh@x.com', perfil: 'Financeiro' }], gab, quemDiretoria, { redefinirExistentes: true })[0];
  assert.equal(r.acao, 'redefinir');
  assert.match(r.motivo, /INATIVO/);
  const longo = planejarImportacao([{ nome: 'N'.repeat(121), email: 'a@x.com', perfil: 'PO' }, { nome: 'Ok', email: 'a'.repeat(250) + '@x.com', perfil: 'PO' }], [], quemDiretoria);
  assert.deepEqual(longo.map((x) => x.acao), ['erro', 'erro']);
});

test('o lote cabe no tempo: no máximo 25 pessoas (bcrypt de custo 12 em série)', () => {
  assert.equal(MAX_LINHAS, 25);
});
