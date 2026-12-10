// Alertas: "limit" passa a valer (o Dashboard pedia 20 e recebia todos) e a contagem traz os críticos (02/12/2026). node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const alertas = Array.from({ length: 60 }, (_, i) => ({
  ID: 'a' + i, Status: 'ativo', Nivel: i % 4 === 0 ? 'error' : 'warning', Setor_Destino: 'Todos', ID_Projeto: 'p1',
  Data_Geracao: new Date(2026, 11, 1, 0, i).toISOString(), Mensagem: 'm' + i, Visto_Por: '',
}));
const bancoFalso = new Proxy({
  async readSheet(t) { return t === 'Alertas' ? alertas : t === 'Projetos_Contratos' ? [{ ID_Projeto: 'p1', Nome: 'Obra', Setor: 'Arquitetura' }, { ID_Projeto: 'p2', Nome: 'SAN-23-Teste', Setor: '' }] : []; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/alertService.js', { checkAllAlerts: async () => [] });
injetar('src/middleware/audit.js', { auditMiddleware: () => (q, s, n) => n(), registrarRecusa: () => (q, s, n) => n(), registrarAuditoria: async () => {} });

const app = express();
app.use('/api/alertas', require('../src/routes/alertas'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });
async function ler(caminho) {
  const token = jwt.sign({ id: 'u1', nome: 'Beto', email: 'b@x', perfil: 'Diretoria', perfilCadastro: 'Diretoria' }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/alertas' + caminho, { headers: { authorization: 'Bearer ' + token } });
  return { status: r.status, corpo: await r.json(), total: r.headers.get('x-total-count') };
}

test('sem limit devolve todos; com limit devolve só os mais recentes e informa o total no cabeçalho', async () => {
  const todos = await ler('');
  assert.equal(todos.corpo.length, 60);
  const dez = await ler('?limit=10');
  assert.equal(dez.corpo.length, 10);
  assert.equal(dez.corpo[0].ID, 'a59', 'o mais recente primeiro');
  assert.equal(dez.total, '60');
  const pagina2 = await ler('?limit=10&offset=10');
  assert.equal(pagina2.corpo[0].ID, 'a49');
  assert.equal((await ler('?limit=99999')).corpo.length, 60, 'teto de 500');
});

test('a contagem traz os críticos (Dashboard não depende mais da lista)', async () => {
  const c = await ler('/count');
  assert.equal(c.corpo.total, 60);
  assert.equal(c.corpo.criticos, 15);
});

test('cada alerta traz o setor de produção do projeto: pela sigla do nome e, sem sigla, pelo campo Setor', async () => {
  alertas[0].ID_Projeto = 'p2'
  const r = await ler('?limit=100')
  const a0 = r.corpo.find((a) => a.ID === 'a0'); const a1 = r.corpo.find((a) => a.ID === 'a1')
  alertas[0].ID_Projeto = 'p1'
  assert.equal(a0.setorProjeto, 'Saneamento')
  assert.equal(a1.setorProjeto, 'Arquitetura')
})
