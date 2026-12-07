// Vínculo por parcela: rotas com banco, OPP e motor de medições falsos. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const projetos = [{ ID_Projeto: 'pA', Nome: 'ARQ A', Setor: 'Arquitetura' }, { ID_Projeto: 'pI', Nome: 'INF I', Setor: 'Infraestrutura' }];
const planos = [
  { ID: 'plA', ID_Projeto: 'pA', Status: 'Aprovado', Aprovado_Em: '2026-12-01', ID_Centro_Custo_OPP: '55', Dados_JSON: '{}' },
  { ID: 'plI', ID_Projeto: 'pI', Status: 'Aprovado', Aprovado_Em: '2026-12-01', ID_Centro_Custo_OPP: '66', Dados_JSON: '{}' },
];
const vinculos = [];
let recusarGravacao = false;
const tabelas = () => ({ Projetos_Contratos: projetos, Planejamentos: planos, Vinculo_Parcela: vinculos });
const bancoFalso = new Proxy({
  async readSheet(t) { return tabelas()[t] || []; },
  async findOne(t, pred) { return (tabelas()[t] || []).find(pred) || null; },
  async insertRow(t, d) { if (!recusarGravacao) tabelas()[t].push({ ...d }); return true; },
  async updateRowById(t, campo, id, d) { const l = tabelas()[t]; const i = l.findIndex((x) => x[campo] === id); l[i] = { ...d }; return true; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
const auditoria = [];
injetar('src/middleware/audit.js', { registrarAuditoria: (a) => { auditoria.push(a); }, auditMiddleware: () => (req, res, next) => next(), registrarRecusa: () => (req, res, next) => next() });
let receitas = [
  { id_conta_rec: 901, n_documento_rec: '113 - 1', id_centro_custos: '55', valor_rec: '1000.00', liquidado_rec: 'Sim', valor_pago: '1000.00', vencimento_rec: '2026-11-01' },
  { id_conta_rec: 902, n_documento_rec: 'NF9', id_centro_custos: '55', valor_rec: '2000.00', liquidado_rec: 'Nao', vencimento_rec: '2026-12-20' },
  { id_conta_rec: 977, n_documento_rec: 'Z', id_centro_custos: '66', valor_rec: '1000.00', liquidado_rec: 'Sim', valor_pago: '1000.00' },
];
injetar('src/services/oppLeitura.js', { receitas: async () => receitas, despesas: async () => [], ordens: async () => [], info: () => null });
injetar('src/services/medicoesService.js', {
  calcularMedicoesComOPP: async (db, { projeto }) => (projeto === 'pA' ? [
    { ID_Medicao: 'plan_pA_0', ID_Projeto: 'pA', Descricao: 'Etapa 1', Valor: 1000 },
    { ID_Medicao: 'plan_pA_1', ID_Projeto: 'pA', Descricao: 'Etapa 2', Valor: 2000 },
  ] : []),
});

const app = express();
app.use(express.json());
app.use('/api/vinculo-parcela', require('../src/routes/vinculo-parcela'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

const PERFIL = {
  diretoria: { perfil: 'Admin', perfilCadastro: 'Diretoria', email: 'beto@x.com' },
  comercial: { perfil: 'Comercial', perfilCadastro: 'Comercial', email: 'ricardo@x.com' },
  financeiro: { perfil: 'Admin', perfilCadastro: 'Financeiro', email: 'roberta@x.com' },
  poInf: { perfil: 'PO', perfilCadastro: 'PO', email: 'infra@x.com' },
};
async function chamar(quem, metodo, rota, corpo) {
  const token = jwt.sign({ id: 'u-' + quem, nome: quem, ...PERFIL[quem] }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + rota, { method: metodo, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
  return { status: r.status, corpo: await r.json().catch(() => ({})) };
}
const R = '/api/vinculo-parcela';

test('desligado por padrão: 404 DESLIGADO', async () => {
  delete process.env.VINCULO_PARCELA;
  const r = await chamar('diretoria', 'GET', R + '?projeto=pA');
  assert.strictEqual(r.status, 404);
  assert.strictEqual(r.corpo.codigo, 'DESLIGADO');
});

test('ligado: sem projeto é 400; lista traz a sugestão alta e o título sem parcela', async () => {
  process.env.VINCULO_PARCELA = 'true';
  assert.strictEqual((await chamar('diretoria', 'GET', R)).status, 400);
  const r = await chamar('diretoria', 'GET', R + '?projeto=pA');
  assert.strictEqual(r.status, 200);
  const p0 = r.corpo.parcelas.find((p) => p.idMedicao === 'plan_pA_0');
  assert.strictEqual(p0.sugestao.idConta, '901');
  assert.strictEqual(p0.sugestao.confianca, 'alta');
  assert.strictEqual(r.corpo.titulosSemParcela.length, 2);
});

test('PO de outro setor não vê o projeto; Comercial não confirma', async () => {
  assert.strictEqual((await chamar('poInf', 'GET', R + '?projeto=pA')).status, 404);
  assert.strictEqual((await chamar('comercial', 'POST', R + '/confirmar', { idProjeto: 'pA', idMedicao: 'plan_pA_0', idConta: '901' })).status, 403);
});

test('título de outro projeto é recusado; Financeiro confirma; repetir dá 409; auditoria registra', async () => {
  const fora = await chamar('financeiro', 'POST', R + '/confirmar', { idProjeto: 'pA', idMedicao: 'plan_pA_0', idConta: '977' });
  assert.strictEqual(fora.corpo.codigo, 'TITULO_FORA_DO_PROJETO');
  const ok = await chamar('financeiro', 'POST', R + '/confirmar', { idProjeto: 'pA', idMedicao: 'plan_pA_0', idConta: '901' });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.corpo.Origem, 'sugerido-confirmado');
  assert.strictEqual(ok.corpo.Confianca_Sugestao, 'alta');
  assert.strictEqual(ok.corpo.Confirmado_Por, 'financeiro');
  assert.strictEqual(auditoria.at(-1).acao, 'CRIACAO');
  assert.strictEqual((await chamar('financeiro', 'POST', R + '/confirmar', { idProjeto: 'pA', idMedicao: 'plan_pA_1', idConta: '901' })).corpo.codigo, 'TITULO_JA_LIGADO');
  const l = await chamar('diretoria', 'GET', R + '?projeto=pA');
  const p0 = l.corpo.parcelas.find((p) => p.idMedicao === 'plan_pA_0');
  assert.deepStrictEqual(p0.recebido, { pago: 1000, diferenca: 0, titulosNaoEncontrados: 0 });
  assert.strictEqual(l.corpo.titulosSemParcela.length, 1);
});

test('parcela inexistente: 404; OPP fora do ar: 503 sem gravar; conflito do banco: 409', async () => {
  assert.strictEqual((await chamar('financeiro', 'POST', R + '/confirmar', { idProjeto: 'pA', idMedicao: 'plan_pA_9', idConta: '902' })).status, 404);
  const guarda = receitas; receitas = [];
  assert.strictEqual((await chamar('financeiro', 'POST', R + '/confirmar', { idProjeto: 'pA', idMedicao: 'plan_pA_1', idConta: '902' })).status, 503);
  receitas = guarda;
  recusarGravacao = true;
  assert.strictEqual((await chamar('financeiro', 'POST', R + '/confirmar', { idProjeto: 'pA', idMedicao: 'plan_pA_1', idConta: '902' })).corpo.codigo, 'CONFLITO');
  recusarGravacao = false;
});

test('desfazer pede motivo, não apaga e libera o título', async () => {
  const id = vinculos[0].ID;
  assert.strictEqual((await chamar('financeiro', 'POST', R + '/desfazer', { idVinculo: id })).corpo.codigo, 'SEM_MOTIVO');
  const ok = await chamar('financeiro', 'POST', R + '/desfazer', { idVinculo: id, motivo: 'Título errado' });
  assert.strictEqual(ok.corpo.Situacao, 'desfeito');
  assert.strictEqual(vinculos.length, 1);
  assert.strictEqual(auditoria.at(-1).acao, 'EDICAO');
  assert.strictEqual((await chamar('financeiro', 'POST', R + '/desfazer', { idVinculo: id, motivo: 'de novo aqui' })).corpo.codigo, 'JA_DESFEITO');
  assert.ok((await chamar('financeiro', 'POST', R + '/confirmar', { idProjeto: 'pA', idMedicao: 'plan_pA_1', idConta: '901' })).status === 200);
});

test('atualizar=1 só para Financeiro e Diretoria; vínculo órfão aparece e pode ser desfeito', async () => {
  assert.strictEqual((await chamar('poInf', 'GET', R + '?projeto=pI&atualizar=1')).status, 403);
  assert.strictEqual((await chamar('financeiro', 'GET', R + '?projeto=pA&atualizar=1')).status, 200);
  vinculos.push({ ID: 'orfao1', ID_Projeto: 'pA', ID_Medicao: 'plan_pA_9', ID_Conta_Rec_OPP: '902', Doc_OPP: 'NF9', Situacao: 'ativo', Confirmado_Por: 'x', Confirmado_Em: '2026-12-01' });
  const r = await chamar('diretoria', 'GET', R + '?projeto=pA');
  assert.strictEqual(r.corpo.vinculosOrfaos.length, 1);
  assert.strictEqual(r.corpo.vinculosOrfaos[0].idVinculo, 'orfao1');
  assert.ok(!r.corpo.titulosSemParcela.some((t) => t.idConta === '902'));
  const d = await chamar('financeiro', 'POST', R + '/desfazer', { idVinculo: 'orfao1', motivo: 'plano mudou' });
  assert.strictEqual(d.status, 200);
  assert.strictEqual((await chamar('diretoria', 'GET', R + '?projeto=pA')).corpo.vinculosOrfaos.length, 0);
});
