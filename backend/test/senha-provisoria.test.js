// Senha provisoria (Beto, 02/12/2026): enquanto a conta usa a senha provisoria, o SERVIDOR recusa tudo, menos trocar a senha.
// Chamada HTTP de verdade, banco falso. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const express = require('express');

const usuarios = [];
const bancoFalso = new Proxy({
  async readSheet(t) { return t === 'USER' ? usuarios : []; },
  async findOne(t, pred) { return t === 'USER' ? usuarios.find(pred) || null : null; },
  async updateRowById(t, campo, id, dados) { const i = usuarios.findIndex((u) => u.ID === id); if (i >= 0) usuarios[i] = dados; return true; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/alertService.js', { createAlert: async () => {}, checkAllAlerts: async () => {} });

const { authMiddleware } = require('../src/middleware/auth');
const authRouter = require('../src/routes/auth');
const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);
app.get('/api/dado-sigiloso', authMiddleware, (req, res) => res.json({ ok: true }));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => {
  usuarios.push({ ID: 'u1', Nome: 'Nova', Email: 'nova@x.com', Senha_Hash: await bcrypt.hash('Provisoria123', 4), Perfil: 'Financeiro', Ativo: 'true', Deve_Trocar_Senha: 'true' });
  usuarios.push({ ID: 'u2', Nome: 'Velha', Email: 'velha@x.com', Senha_Hash: await bcrypt.hash('SenhaPropria1', 4), Perfil: 'Financeiro', Ativo: 'true', Deve_Trocar_Senha: 'false' });
  await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); });
  base = 'http://127.0.0.1:' + servidor.address().port;
});
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });
const chamar = (metodo, rota, token, corpo) => fetch(base + rota, { method: metodo, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: corpo ? JSON.stringify(corpo) : undefined });

test('com senha provisoria o servidor recusa qualquer rota, menos /me e a troca de senha', async () => {
  const r = await chamar('POST', '/api/auth/login', null, { email: 'nova@x.com', senha: 'Provisoria123' });
  const { token, user } = await r.json();
  assert.equal(user.deveTrocarSenha, true);
  assert.equal(jwt.decode(token).trocarSenha, true);
  const bloqueado = await chamar('GET', '/api/dado-sigiloso', token);
  assert.equal(bloqueado.status, 403);
  assert.equal((await bloqueado.json()).codigo, 'TROCAR_SENHA');
  assert.equal((await chamar('GET', '/api/auth/usuarios', token)).status, 403);
  assert.equal((await chamar('GET', '/api/auth/me', token)).status, 200);
});

test('trocar a senha devolve token novo sem a trava; a mesma senha e recusada', async () => {
  const r = await chamar('POST', '/api/auth/login', null, { email: 'nova@x.com', senha: 'Provisoria123' });
  const { token } = await r.json();
  const igual = await chamar('PUT', '/api/auth/me/senha', token, { senhaAtual: 'Provisoria123', novaSenha: 'Provisoria123' });
  assert.equal(igual.status, 400);
  const ok = await chamar('PUT', '/api/auth/me/senha', token, { senhaAtual: 'Provisoria123', novaSenha: 'MinhaSenhaNova9' });
  assert.equal(ok.status, 200);
  const novo = (await ok.json()).token;
  assert.ok(novo);
  assert.equal(jwt.decode(novo).trocarSenha, undefined);
  assert.equal((await chamar('GET', '/api/dado-sigiloso', novo)).status, 200);
  assert.equal(usuarios[0].Deve_Trocar_Senha, 'false');
  // o token antigo continua trancado
  assert.equal((await chamar('GET', '/api/dado-sigiloso', token)).status, 403);
});

test('conta com senha propria entra normalmente', async () => {
  const r = await chamar('POST', '/api/auth/login', null, { email: 'velha@x.com', senha: 'SenhaPropria1' });
  const { token } = await r.json();
  assert.equal(jwt.decode(token).trocarSenha, undefined);
  assert.equal((await chamar('GET', '/api/dado-sigiloso', token)).status, 200);
});
