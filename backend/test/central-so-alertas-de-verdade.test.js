// Central de Alertas só com alerta de verdade: higiene de cadastro e informativos ficam de fora (fatia 1, 05/12/2026). node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const tipos = [
  ['MARGEM_ABAIXO_MINIMO', 'error'], ['CUSTO_PRODUCAO_ULTRAPASSOU', 'error'], ['MEDICAO_ATRASADA', 'error'], ['FATURA_VENCIDA', 'error'],
  ['MUDANCA_DATA_RECEBIMENTO', 'warning'], ['OS_OPP_NAO_CRIADA', 'warning'], ['PLANEJAMENTO_REJEITADO', 'error'],
  ['SEM_RESPONSAVEL', 'error'], ['SEM_FASE', 'warning'], ['SEM_TEMPO_ESTIMADO', 'warning'], ['TAREFA_ATRASADA', 'error'],
  ['EAP_TAREFA_GRANDE', 'warning'], ['VINCULO_OPP_INCOMPLETO', 'warning'],
  ['VENCE_HOJE', 'warning'], ['VENCE_AMANHA', 'error'], ['MEDICAO_PROXIMA', 'warning'],
  ['TIPO_NOVO_AINDA_SEM_CLASSIFICAR', 'warning'],
];
const alertas = tipos.map(([t, n], i) => ({
  ID: 'a' + i, Tipo_Alerta: t, Status: 'ativo', Nivel: n, Setor_Destino: 'Todos', ID_Projeto: 'p1',
  Data_Geracao: new Date(2026, 11, 1, 0, i).toISOString(), Mensagem: 'm' + i, Visto_Por: '',
}));
const bancoFalso = new Proxy({
  async readSheet(t) { return t === 'Alertas' ? alertas : t === 'Projetos_Contratos' ? [{ ID_Projeto: 'p1', Nome: 'Obra', Setor: 'Arquitetura' }] : []; },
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

const VERDADE = ['MARGEM_ABAIXO_MINIMO', 'CUSTO_PRODUCAO_ULTRAPASSOU', 'MEDICAO_ATRASADA', 'FATURA_VENCIDA', 'MUDANCA_DATA_RECEBIMENTO', 'OS_OPP_NAO_CRIADA', 'PLANEJAMENTO_REJEITADO', 'TIPO_NOVO_AINDA_SEM_CLASSIFICAR'];

test('a lista da central traz só alerta de verdade; tipo novo ainda não classificado aparece', async () => {
  const r = await ler('');
  assert.deepEqual(r.corpo.map((a) => a.Tipo_Alerta).sort(), [...VERDADE].sort());
  assert.equal(r.total, String(VERDADE.length));
});

test('a contagem do sino e do painel ignora higiene de cadastro e informativos', async () => {
  const c = await ler('/count');
  assert.equal(c.corpo.total, VERDADE.length);
  assert.equal(c.corpo.criticos, 5); // margem, custo, medição atrasada, fatura vencida, planejamento rejeitado
});

test('todos=1 traz também o que saiu da central (para o relatório e a Auditoria do setor)', async () => {
  assert.equal((await ler('?todos=1')).corpo.length, tipos.length);
  const c = await ler('/count?todos=1');
  assert.equal(c.corpo.total, tipos.length);
  assert.equal(c.corpo.criticos, 8);
});
