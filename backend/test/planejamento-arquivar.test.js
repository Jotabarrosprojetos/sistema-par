// Arquivar e restaurar planejamento (Beto, 08/12/2026): só a Diretoria; arquivar não apaga e restaura o status de antes. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

// Banco falso: guarda os planos e registra o que a rota gravou.
const planos = {};
const gravacoes = [];
const bancoFalso = new Proxy({
  async findOne(tabela, pred) {
    if (tabela === 'Planejamentos') return Object.values(planos).find(pred) || null;
    // projeto cadastrado de cada plano, no mesmo setor (o setor do PO vale o do projeto)
    if (tabela === 'Projetos_Contratos') return Object.values(planos).map((p) => ({ ID_Projeto: p.ID_Projeto, Setor: p.Setor })).find(pred) || null;
    return null;
  },
  async updateRowById(tabela, campo, id, dados) { gravacoes.push({ tabela, id, dados }); return true; },
  async readSheet() { return []; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
const alertasCriados = [];

function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/alertService.js', { createAlert: async (a) => { alertasCriados.push(a); }, checkAllAlerts: async () => {} });

const router = require('../src/routes/planejamento');
const app = express();
app.use(express.json());
app.use('/api/planejamento', router);
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => {
  await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); });
  base = 'http://127.0.0.1:' + servidor.address().port;
});
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });
const PESSOAS = {
  diretoria: { perfil: 'Admin', perfilCadastro: 'Diretoria' },
  financeiro: { perfil: 'Admin', perfilCadastro: 'Financeiro' },
  po: { perfil: 'PO', perfilCadastro: 'PO', email: 'arquitetura@x.com' },
};
async function chamar(quem, rota, id, corpo) {
  const token = jwt.sign({ id: 'u-' + quem, nome: quem, email: quem + '@x', ...PESSOAS[quem] }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/planejamento/' + id + '/' + rota, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify(corpo || {}) });
  let json = {}; try { json = await r.json(); } catch { json = {}; }
  return { status: r.status, corpo: json };
}
function plano(id, status) {
  planos[id] = { ID: id, ID_Projeto: 'proj-' + id, Nome_Projeto: 'Obra X', Setor: 'Arquitetura', Status: status, Dados_JSON: '{"a":1}' };
  return 'proj-' + id;
}

test('só a Diretoria arquiva; motivo mínimo; nada é gravado por quem não pode', async () => {
  const id = plano('p1', 'Aprovado');
  for (const quem of ['financeiro', 'po']) assert.equal((await chamar(quem, 'arquivar', id, { motivo: 'projeto cancelado pelo cliente' })).status, 403, quem);
  assert.equal(gravacoes.length, 0);
  assert.equal((await chamar('diretoria', 'arquivar', id, { motivo: 'curto' })).status, 400);
  assert.equal(gravacoes.length, 0);
});

test('Diretoria arquiva (status vira Arquivado, o de antes fica guardado), não arquiva duas vezes e restaura o status de antes', async () => {
  const id = plano('p2', 'Aprovado');
  const a = await chamar('diretoria', 'arquivar', id, { motivo: 'projeto cancelado pelo cliente' });
  assert.equal(a.status, 200);
  const g = gravacoes.at(-1).dados;
  assert.equal(g.Status, 'Arquivado');
  assert.equal(JSON.parse(g.Dados_JSON)._arquivamento.statusAnterior, 'Aprovado');
  assert.equal(JSON.parse(g.Dados_JSON).a, 1, 'o resto do plano fica intacto');
  planos.p2 = { ...planos.p2, ...g };
  assert.equal((await chamar('diretoria', 'arquivar', id, { motivo: 'projeto cancelado pelo cliente' })).status, 409);
  assert.equal((await chamar('financeiro', 'restaurar', id)).status, 403);
  const r = await chamar('diretoria', 'restaurar', id);
  assert.equal(r.status, 200);
  assert.equal(gravacoes.at(-1).dados.Status, 'Aprovado');
  assert.equal(JSON.parse(gravacoes.at(-1).dados.Dados_JSON)._arquivamento, undefined);
  planos.p2 = { ...planos.p2, ...gravacoes.at(-1).dados };
  assert.equal((await chamar('diretoria', 'restaurar', id)).status, 409, 'não está arquivado');
});
