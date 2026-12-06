// Painel financeiro: a tabela de rentabilidade traz TODA a carteira aprovada (antes cortava nos 30 maiores contratos). node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const N = 35;
const projetos = []; const planos = [];
for (let i = 1; i <= N; i++) {
  projetos.push({ ID_Projeto: 'p' + i, Nome: 'ARQ-' + i + ' Projeto', Setor: 'Arquitetura', Status: 'Em Andamento', Valor_Global: String(1000 * i) });
  planos.push({ ID_Projeto: 'p' + i, Status: 'Aprovado', Valor_Contrato: String(1000 * i) + ',00', Setor: 'Arquitetura', Dados_JSON: '{}' });
}
const tabelas = () => ({ Projetos_Contratos: projetos, Planejamentos: planos });
const bancoFalso = new Proxy({ async readSheet(t) { return tabelas()[t] || []; } }, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/oppService.js', { oppRequest: async () => [] });
injetar('src/services/medicoesService.js', { calcularMedicoesComOPP: async () => [] });
injetar('src/middleware/audit.js', { registrarAuditoria: () => {}, auditMiddleware: () => (req, res, next) => next(), registrarRecusa: () => (req, res, next) => next() });

const app = express();
app.use('/api/dashboard-financeiro', require('../src/routes/dashboard-financeiro'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

test('rentabilidade traz os 35 projetos da carteira, não só 30, e a soma dos contratos bate com o cartão de carteira', async () => {
  const token = jwt.sign({ id: 'u1', nome: 'Beto', perfil: 'Admin', perfilCadastro: 'Diretoria', email: 'b@x.com' }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/dashboard-financeiro', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.idsDaCarteira.length, N);
  assert.equal(d.rentabilidade.length, N);
  const soma = d.rentabilidade.reduce((a, x) => a + x.valorContrato, 0);
  assert.equal(soma, d.kpis.totalCarteira);
});
