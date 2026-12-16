// GET /api/pendencias e GET /api/alertas?grupo=financeiro (16/12/2026). node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const usuarios = [
  { ID: 'beto', Perfil: 'Diretoria', Ativo: 'true', Aprova_Pagamentos: 'true' },
  { ID: 'paulo', Perfil: 'Diretoria', Ativo: 'true', Pode_Encaminhar_Pagamentos: 'true' },
  { ID: 'po', Perfil: 'PO', Ativo: 'true' },
];
const tabelas = {
  USER: usuarios,
  Planejamentos: [{ ID: 'p1', Nome_Projeto: 'ARQ-1', Status: 'Pendente Aprovação' }],
  Pagamentos_Listas: [{ ID: 'L1', Periodo_De: '2026-12-14', Periodo_Ate: '2026-12-18', Criada_Por_ID: 'roberta', Ciente_Por: 'Paulo', Ciente_Por_ID: 'paulo', Aprovadores_IDs: '["beto","claudio"]', Concluidos: '[]' }],
  Pagamentos_Autorizacoes: [],
  Alertas: [
    { ID: 'a1', Tipo_Alerta: 'PAGAMENTOS_DECISAO', Status: 'ativo', Setor_Destino: 'Diretoria', Usuario_Destino: 'beto', Mensagem: 'decida' },
    { ID: 'a2', Tipo_Alerta: 'PAGAMENTOS_ENCAMINHADA', Status: 'ativo', Setor_Destino: 'Diretoria', Mensagem: 'encaminhada' },
    { ID: 'a3', Tipo_Alerta: 'FATURA_VENCIDA', Status: 'ativo', Setor_Destino: 'Diretoria', Mensagem: 'NF 1 do projeto' },
  ],
  Projetos_Contratos: [],
};
const bancoFalso = new Proxy({
  async readSheet(t) { return tabelas[t] || []; },
  async findOne(t, f) { return (tabelas[t] || []).find(f) || null; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/alertService.js', { checkAllAlerts: async () => [] });
injetar('src/middleware/audit.js', { auditMiddleware: () => (q, s, n) => n(), registrarRecusa: () => (q, s, n) => n(), registrarAuditoria: async () => {} });

const app = express();
app.use('/api/pendencias', require('../src/routes/pendencias'));
app.use('/api/alertas', require('../src/routes/alertas'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });
async function ler(caminho, id, perfil) {
  const token = jwt.sign({ id, nome: id, email: id + '@x', perfil, perfilCadastro: perfil }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + caminho, { headers: { authorization: 'Bearer ' + token } });
  return { status: r.status, corpo: await r.json() };
}

test('Beto: um plano para aprovar e a lista com a vez dele', async () => {
  const { status, corpo } = await ler('/api/pendencias', 'beto', 'Diretoria');
  assert.equal(status, 200);
  assert.equal(corpo.aprovacoes.itens.length, 1);
  assert.equal(corpo.financeiro.itens.length, 1);
  assert.equal(corpo.financeiro.itens[0].suaVez, true);
});

test('Paulo vê a lista, mas não é a vez dele; PO não vê os botões', async () => {
  const paulo = (await ler('/api/pendencias', 'paulo', 'Diretoria')).corpo;
  assert.equal(paulo.financeiro.itens[0].suaVez, false);
  const po = (await ler('/api/pendencias', 'po', 'PO')).corpo;
  assert.equal(po.aprovacoes.mostrar, false);
  assert.equal(po.financeiro.mostrar, false);
});

test('sino sem os financeiros; grupo=financeiro só o aviso que não é etapa', async () => {
  assert.deepEqual((await ler('/api/alertas', 'beto', 'Diretoria')).corpo.map((a) => a.ID), ['a3']);
  assert.deepEqual((await ler('/api/alertas?grupo=financeiro', 'beto', 'Diretoria')).corpo.map((a) => a.ID), ['a2']);
  assert.equal((await ler('/api/alertas/count', 'beto', 'Diretoria')).corpo.total, 1);
  assert.equal((await ler('/api/alertas/count?grupo=financeiro', 'beto', 'Diretoria')).corpo.total, 1);
});
