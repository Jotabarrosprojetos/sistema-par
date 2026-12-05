// Rota do relatório semanal: PO só vê o setor dele; Admin de TI não tem o relatório. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const venc = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
const tabelas = {
  Projetos_Contratos: [
    { ID_Projeto: 'p1', Nome: 'ARQ-2026-1 A', Cliente: 'C1', Setor: 'Arquitetura', Status: 'Em Andamento' },
    { ID_Projeto: 'p2', Nome: 'SAN-30 B', Cliente: 'C2', Setor: 'Saneamento', Status: 'Em Andamento' },
    { ID_Projeto: 'p3', Nome: 'ARQ-2025-9 velho', Cliente: 'C3', Setor: 'Arquitetura', Status: 'Concluído' },
    { ID_Projeto: 'p9', Nome: 'PROPOSTAS DE LICITAÇÃO', Cliente: '', Setor: 'Arquitetura', Status: 'Em Andamento' },
    { ID_Projeto: 'p8', Nome: 'ARQ-TESTE NOTIFICACAO', Cliente: '0_PADRONIZAÇÕES', Setor: 'Arquitetura', Status: 'Em Andamento' },
  ],
  Tarefas_Marco: [
    { ID: 't1', ID_Projeto: 'p1', Tipo: 'Aprovação', Nome: 'A1', Vencimento: venc, Status: 'x', Responsavel: '', Link_ClickUp: '', Atualizado_Em: new Date().toISOString() },
    { ID: 't2', ID_Projeto: 'p2', Tipo: 'Aprovação', Nome: 'A2', Vencimento: venc, Status: 'x', Responsavel: '', Link_ClickUp: '', Atualizado_Em: new Date().toISOString() },
    { ID: 't3', ID_Projeto: 'p3', Tipo: 'Medição', Nome: 'M3', Vencimento: venc, Status: 'x', Responsavel: '', Link_ClickUp: '', Atualizado_Em: new Date().toISOString() },
    { ID: 't9', ID_Projeto: 'p9', Tipo: 'Aprovação', Nome: 'LISTA QUE NAO E PROJETO', Vencimento: venc, Status: 'x', Responsavel: '', Link_ClickUp: '', Atualizado_Em: new Date().toISOString() },
    { ID: 't8', ID_Projeto: 'p8', Tipo: 'Medição', Nome: 'Tarefa teste medição', Vencimento: venc, Status: 'x', Responsavel: '', Link_ClickUp: '', Atualizado_Em: new Date().toISOString() },
    { ID: 't4', ID_Projeto: 'p1', Tipo: 'Medição', Nome: 'M4 velha', Vencimento: venc, Status: 'x', Responsavel: '', Link_ClickUp: '', Atualizado_Em: new Date(Date.now() - 5 * 86400000).toISOString() },
  ],
  Planejamentos: [], Alertas: [],
};
const retrato = { Retrato_Dia: [], Retrato_Marco: [] };
const bancoFalso = new Proxy({ async readSheet(t) { return tabelas[t] || []; }, async readWhereData(t, d) { return (retrato[t] || []).filter((r) => r.Data === d); } }, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
const auditorias = [];
injetar('src/middleware/audit.js', { registrarAuditoria: async (a) => { auditorias.push(a); } });
const app = express();
app.use(express.json());
app.use('/api/relatorio-semanal', require('../src/routes/relatorioSemanal'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });
async function ler(perfilCadastro, email, caminho = '') {
  const token = jwt.sign({ id: 'u', nome: 'X', email, perfil: perfilCadastro === 'Admin' ? 'Admin' : 'Admin', perfilCadastro }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/relatorio-semanal' + caminho, { headers: { authorization: 'Bearer ' + token } });
  return { status: r.status, corpo: await r.json() };
}

test('PO de Arquitetura só recebe o setor dele; projeto concluído não entra', async () => {
  const r = await ler('PO', 'arquitetura@jbarrosprojetos.com.br');
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo.aprovacoes.map((s) => s.setor), ['Arquitetura']);
  assert.equal(r.corpo.medicoes.length, 0, 'a medição é de projeto concluído');
});

test('PO com e-mail sem setor reconhecido não vê nada', async () => {
  const r = await ler('PO', 'fulano@gmail.com');
  assert.equal(r.status, 200);
  assert.equal(r.corpo.aprovacoes.length, 0);
});

test('Diretoria vê todos os setores e pode filtrar por setor', async () => {
  const r = await ler('Diretoria', 'd@x');
  assert.deepEqual(r.corpo.aprovacoes.map((s) => s.setor).sort(), ['Arquitetura', 'Saneamento']);
  const s = await ler('Diretoria', 'd@x', '?setor=Saneamento');
  assert.deepEqual(s.corpo.aprovacoes.map((x) => x.setor), ['Saneamento']);
});

test('Admin de TI não tem o relatório', async () => {
  assert.equal((await ler('Admin', 'ti@x')).status, 403);
});

test('marco que a sincronização não renova há mais de 2 dias não aparece (atraso fantasma)', async () => {
  const r = await ler('Diretoria', 'd@x');
  const nomes = JSON.stringify(r.corpo);
  assert.ok(!nomes.includes('M4 velha'));
  assert.ok(r.corpo.sincronizadoEm, 'devolve a data da última sincronização');
});

test('PO de Arquitetura pedindo ?setor=Saneamento não ganha acesso: continua sem ver o outro setor', async () => {
  const r = await ler('PO', 'arquitetura@jbarrosprojetos.com.br', '?setor=Saneamento');
  assert.equal(r.status, 200);
  assert.equal(r.corpo.aprovacoes.length, 0);
});

test('Financeiro lê o relatório e vê todos os setores', async () => {
  const r = await ler('Financeiro', 'f@x');
  assert.equal(r.status, 200);
  assert.equal(r.corpo.aprovacoes.length, 2);
});

test('lista do ClickUp que não é projeto do Par (sem ARQ-, INF- ou SAN-) não entra no relatório', async () => {
  const r = await ler('Diretoria', 'd@x');
  assert.ok(!JSON.stringify(r.corpo).includes('LISTA QUE NAO E PROJETO'));
});

async function exportar(perfilCadastro, corpo) {
  const token = jwt.sign({ id: 'u1', nome: 'Beto', email: 'b@x', perfil: 'Admin', perfilCadastro }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/relatorio-semanal/exportacao', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
  return { status: r.status, corpo: await r.json() };
}

test('exportar o relatório fica registrado na auditoria: quem, formato e grupos', async () => {
  auditorias.length = 0;
  const r = await exportar('Diretoria', { formato: 'pdf', grupos: ['aprovacoes', 'medicoes', 'aprovacoes'], setor: 'Arquitetura' });
  assert.equal(r.status, 200);
  assert.equal(auditorias.length, 1);
  assert.equal(auditorias[0].acao, 'EXPORTAR');
  assert.equal(auditorias[0].usuario.nome, 'Beto');
  assert.deepEqual(auditorias[0].dadosDepois, { formato: 'pdf', grupos: ['aprovacoes', 'medicoes'], setor: 'Arquitetura' });
});

test('exportação: formato ou grupo inventado é recusado e não registra', async () => {
  auditorias.length = 0;
  assert.equal((await exportar('Diretoria', { formato: 'doc', grupos: ['aprovacoes'] })).status, 400);
  assert.equal((await exportar('Diretoria', { formato: 'pdf', grupos: ['aprovacoes', 'qualquer'] })).status, 400);
  assert.equal((await exportar('Diretoria', { formato: 'pdf', grupos: [] })).status, 400);
  assert.equal(auditorias.length, 0);
});

test('exportação: perfil sem o relatório (Admin de TI) recebe 403 e não registra', async () => {
  auditorias.length = 0;
  assert.equal((await exportar('Admin', { formato: 'excel', grupos: ['cadastro'] })).status, 403);
  assert.equal(auditorias.length, 0);
});

test('projeto de teste (ARQ-TESTE NOTIFICACAO) não entra no relatório', async () => {
  const r = await ler('Diretoria', 'd@x');
  assert.ok(!JSON.stringify(r.corpo).includes('Tarefa teste medição'));
  assert.ok(!JSON.stringify(r.corpo).includes('ARQ-TESTE'));
});

test('o relatório traz indicadores em percentual e o bloco de execução separado do cadastro', async () => {
  const r = await ler('Diretoria', 'd@x');
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.corpo.execucao));
  assert.ok(r.corpo.indicadores && r.corpo.indicadores.total && r.corpo.indicadores.meta.atrasadas_pct_max === 5);
  assert.equal(r.corpo.indicadores.total.aprovacao.abertas, 2);
});

test('exportar o grupo execução é aceito', async () => {
  const r = await exportar('Diretoria', { formato: 'pdf', grupos: ['execucao'] });
  assert.equal(r.status, 200);
});

test('evolução: PO só recebe o setor dele; sem fotos devolve vazio sem erro', async () => {
  const hoje = new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
  const { segundasRecentes } = require('../src/utils/retratoPassado');
  const seg = segundasRecentes(hoje, 2)[0];
  retrato.Retrato_Dia.push(
    { Data: seg, Setor: 'Arquitetura', Bloco: 'aprovacao', Medida: 'abertas', Valor: '10', Origem: 'real' }, { Data: seg, Setor: 'Arquitetura', Bloco: 'aprovacao', Medida: 'atrasadas', Valor: '2', Origem: 'real' },
    { Data: seg, Setor: 'Saneamento', Bloco: 'aprovacao', Medida: 'abertas', Valor: '5', Origem: 'real' }, { Data: seg, Setor: 'Saneamento', Bloco: 'aprovacao', Medida: 'atrasadas', Valor: '5', Origem: 'real' });
  const po = await ler('PO', 'arquitetura@jbarrosprojetos.com.br', '/evolucao?semanas=2');
  assert.equal(po.status, 200);
  assert.equal(po.corpo.pontos.length, 1);
  assert.equal(po.corpo.pontos[0].aprovacao.abertas, 10);
  const dir = await ler('Diretoria', 'beto@jbarrosprojetos.com.br', '/evolucao?semanas=2');
  assert.equal(dir.corpo.pontos[0].aprovacao.abertas, 15);
  const ad = await ler('Admin', 'ti@x.com', '/evolucao');
  assert.equal(ad.status, 403);
});
