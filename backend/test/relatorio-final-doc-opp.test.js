// Relatório final: NF e documento do OPP vêm do motor de medições; totais seguem das linhas gravadas (10/12/2026).
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const tabelas = {
  Projetos_Contratos: [{ ID_Projeto: 'p1', Nome: 'ARQ-1', Setor: 'Arquitetura' }],
  Planejamentos: [{ ID: 'pl', ID_Projeto: 'p1', Dados_JSON: '{}', Valor_Contrato: '1000' }],
  Medicoes: [
    { ID_Medicao: 'm1', ID_Projeto: 'p1', Etapa: 'E1', Valor: '100', Status_Financeiro: 'Recebido', Nr_NF: '' },
    { ID_Medicao: 'm2', ID_Projeto: 'p1', Etapa: 'E2', Valor: '200', Status_Financeiro: 'Faturado', Nr_NF: '' },
    { ID_Medicao: 'm3', ID_Projeto: 'p1', Etapa: 'E3', Valor: '300', Status_Financeiro: 'Pendente', Nr_NF: '' },
  ],
  Terceirizados: [], Log_Horas: [], Alertas: [],
};
const bancoFalso = new Proxy({
  async readSheet(t) { return tabelas[t] || []; },
  async findRows(t, pred) { return (tabelas[t] || []).filter(pred); },
  async findOne(t, pred) { return (tabelas[t] || []).find(pred) || null; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
let motorFalha = false;
let motorLento = false;
process.env.RELATORIO_FINAL_LIMITE_MOTOR_MS = '150';
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/medicoesService.js', {
  calcularMedicoesComOPP: async () => {
    if (motorFalha) throw new Error('OPP fora do ar');
    if (motorLento) await new Promise((ok) => setTimeout(ok, 3000));
    return [
      { ID_Medicao: 'm1', ID_Projeto: 'p1', Nr_NF: '78 - 1', Nr_OS_OPP: '78' },
      { ID_Medicao: 'm2', ID_Projeto: 'p1', Nr_NF: '503', Nr_OS_OPP: '78' },
      { ID_Medicao: 'm3', ID_Projeto: 'p1', Nr_NF: '', Nr_OS_OPP: '' },
      { ID_Medicao: 'mx', ID_Projeto: 'outro', Nr_NF: '9 - 1', Nr_OS_OPP: '9' },
    ];
  },
});

const app = express();
app.use(express.json());
app.use('/api/relatorio-final', require('../src/routes/relatorio-final'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

async function ler() {
  const token = jwt.sign({ id: 'u1', nome: 'Beto', perfil: 'Admin', perfilCadastro: 'Diretoria', email: 'b@x.com' }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/relatorio-final/p1', { headers: { authorization: 'Bearer ' + token } });
  return { status: r.status, corpo: await r.json() };
}

test('nrNF e docOPP vêm do motor; totais continuam das linhas gravadas', async () => {
  const { status, corpo } = await ler();
  assert.equal(status, 200);
  const l = corpo.medicoes.lista;
  assert.deepEqual([l[0].nrNF, l[0].docOPP], ['', '78 - 1']);
  assert.deepEqual([l[1].nrNF, l[1].docOPP], ['503', '']);
  assert.deepEqual([l[2].nrNF, l[2].docOPP], ['', '']);
  assert.equal(corpo.medicoes.total, 3);
  assert.equal(corpo.medicoes.recebidas, 1);
});

test('motor fora do ar: o relatório sai, com NF só do banco', async () => {
  motorFalha = true;
  const { status, corpo } = await ler();
  motorFalha = false;
  assert.equal(status, 200);
  assert.equal(corpo.medicoes.lista.length, 3);
  assert.equal(corpo.medicoes.lista[1].nrNF, '');
});

test('motor lento: o relatório não espera além do limite', async () => {
  motorLento = true;
  const ini = Date.now();
  const { status, corpo } = await ler();
  motorLento = false;
  assert.equal(status, 200);
  assert.ok(Date.now() - ini < 2000, 'esperou o motor lento');
  assert.equal(corpo.medicoes.lista.length, 3);
});
