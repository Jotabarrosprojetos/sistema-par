// Linha de corte dos alertas (08/12/2026): só a Diretoria zera, com confirmação; encerra os ativos sem apagar. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const alertas = [
  { ID: 'a1', Status: 'ativo' }, { ID: 'a2', Status: 'Ativo' }, { ID: 'a3', Status: 'Resolvido' }, { ID: 'a4', Status: 'ativo' },
];
const bancoFalso = new Proxy({
  async readSheet(t) { return t === 'Alertas' ? alertas : []; },
  async updateManyRowsWhere(t, f, upd) { for (const a of alertas) if (f(a)) Object.assign(a, upd); },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/alertService.js', { checkAllAlerts: async () => [] });
injetar('src/middleware/audit.js', { auditMiddleware: () => (q, s, n) => n(), registrarRecusa: () => (q, s, n) => n(), registrarAuditoria: async () => {} });
const app = express();
app.use(express.json());
app.use('/api/alertas', require('../src/routes/alertas'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });
async function postar(perfilCadastro, corpo) {
  const token = jwt.sign({ id: 'u1', nome: 'x', email: 'x@x', perfil: 'Admin', perfilCadastro }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/alertas/zerar-corte', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
  return { status: r.status, corpo: await r.json() };
}

test('outros perfis não zeram; sem confirmar não zera; Diretoria confirmada encerra só os ativos', async () => {
  assert.equal((await postar('Financeiro', { confirmar: true })).status, 403);
  assert.equal((await postar('Admin', { confirmar: true })).status, 403);
  assert.equal((await postar('Diretoria', {})).status, 400);
  assert.equal(alertas.filter((a) => /^ativo$/i.test(a.Status)).length, 3, 'nada mudou até aqui');
  const r = await postar('Diretoria', { confirmar: true });
  assert.equal(r.status, 200);
  assert.equal(r.corpo.encerrados, 3);
  assert.ok(alertas.every((a) => a.Status === 'Resolvido'));
  assert.equal(alertas.length, 4, 'nada é apagado');
});
