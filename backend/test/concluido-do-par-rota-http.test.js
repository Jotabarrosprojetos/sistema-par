// Simulação do "concluído do Par": rota com banco e OPP falsos. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const projetos = [
  { ID_Projeto: 'a', Nome: 'ARQ-1 Ativo', Setor: 'Arquitetura', Status: 'Em Andamento' },
  { ID_Projeto: 'q', Nome: 'ARQ-2 Quitado', Setor: 'Arquitetura', Status: 'Concluído' },
  { ID_Projeto: 's', Nome: 'INF-3 Com saldo', Setor: 'Infraestrutura', Status: 'Concluído' },
  { ID_Projeto: 'c', Nome: 'INF-4 Conta aberta', Setor: 'Infraestrutura', Status: 'Concluído' },
  { ID_Projeto: 'n', Nome: 'SAN-5 Sem centro de custo', Setor: 'Saneamento', Status: 'Concluído' },
  { ID_Projeto: 'x', Nome: 'SAN-6 Sem plano', Setor: 'Saneamento', Status: 'Concluído' },
  { ID_Projeto: 'r', Nome: 'ARQ-7 Arquivado', Setor: 'Arquitetura', Status: 'Arquivado' },
  { ID_Projeto: 'z', Nome: 'ADM-8 Fora da lista', Setor: 'Arquitetura', Status: 'Concluído' },
];
const planos = [
  { ID_Projeto: 'a', Status: 'Aprovado', Valor_Contrato: '5000,00', ID_Centro_Custo_OPP: '1' },
  { ID_Projeto: 'q', Status: 'Aprovado', Valor_Contrato: '1000,00', ID_Centro_Custo_OPP: '2' },
  { ID_Projeto: 's', Status: 'Aprovado', Valor_Contrato: '2000,00', ID_Centro_Custo_OPP: '3' },
  { ID_Projeto: 'c', Status: 'Aprovado', Valor_Contrato: '3000,00', ID_Centro_Custo_OPP: '4' },
  { ID_Projeto: 'n', Status: 'Aprovado', Valor_Contrato: '4000,00', ID_Centro_Custo_OPP: '' },
  { ID_Projeto: 'r', Status: 'Aprovado', Valor_Contrato: '800,00', ID_Centro_Custo_OPP: '5' },
  { ID_Projeto: 'z', Status: 'Aprovado', Valor_Contrato: '999,00', ID_Centro_Custo_OPP: '6' },
];
const financeiro = [
  { Tipo: 'Despesa', Situacao: 'Liquidado', Valor: '100,00', ID_Centro_Custo_OPP: '2' },
  { Tipo: 'Despesa', Situacao: 'Aberto', Valor: '250,00', Data_Vencimento: '2027-05-01', ID_Centro_Custo_OPP: '4' },
  { Tipo: 'Despesa', Situacao: 'Liquidado', Valor: '10,00', ID_Centro_Custo_OPP: '3' },
  { Tipo: 'Receita', Situacao: 'Liquidado', Valor: '10,00', ID_Centro_Custo_OPP: '3' },
];
const receitas = [
  { id_centro_custos: '2', liquidado_rec: 'Sim', valor_pago: '1000.00', valor_rec: '1000.00' },
  { id_centro_custos: '3', liquidado_rec: 'Sim', valor_pago: '1500.00', valor_rec: '1500.00' },
  { id_centro_custos: '4', liquidado_rec: 'Sim', valor_pago: '3000.00', valor_rec: '3000.00' },
  { id_centro_custos: '5', liquidado_rec: 'Sim', valor_pago: '100.00', valor_rec: '100.00' },
];
let oppResponde = true;
const tabelas = () => ({ Projetos_Contratos: projetos, Planejamentos: planos, Financeiro_OPP: financeiro, Terceirizados: [] });
const bancoFalso = new Proxy({ async readSheet(t) { return tabelas()[t] || []; } }, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/oppService.js', { listarReceitas: async () => { if (!oppResponde) throw new Error('OPP fora do ar'); return receitas; } });
injetar('src/middleware/audit.js', { registrarAuditoria: () => {}, auditMiddleware: () => (req, res, next) => next(), registrarRecusa: () => (req, res, next) => next() });

const app = express();
app.use('/api/concluido-do-par', require('../src/routes/concluido-do-par'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

const PERFIL = {
  diretoria: { perfil: 'Admin', perfilCadastro: 'Diretoria', email: 'beto@x.com' },
  poArq: { perfil: 'PO', perfilCadastro: 'PO', email: 'arquitetura@x.com' },
};
async function ler(quem) {
  const token = jwt.sign({ id: 'u-' + quem, nome: quem, ...PERFIL[quem] }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/concluido-do-par', { headers: { Authorization: 'Bearer ' + token } });
  return { status: r.status, corpo: await r.json().catch(() => ({})) };
}

test('desligada por padrão: devolve ativo falso e não lê nada', async () => {
  delete process.env.CONCLUIDO_DO_PAR;
  const r = await ler('diretoria');
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo, { ativo: false });
});

test('PO não acessa (perfil gerencial só)', async () => {
  process.env.CONCLUIDO_DO_PAR = 'simular';
  assert.equal((await ler('poArq')).status, 403);
});

test('simular: classifica cada concluído e devolve a carteira de hoje e a simulada', async () => {
  process.env.CONCLUIDO_DO_PAR = 'simular';
  oppResponde = true;
  const r = await ler('diretoria');
  assert.equal(r.status, 200);
  const c = r.corpo;
  assert.equal(c.ativo, true);
  assert.equal(c.modo, 'simulacao');
  const por = Object.fromEntries(c.concluidosComPlano.map((l) => [l.idProjeto, l.situacao]));
  assert.deepEqual(por, { q: 'Concluído do Par', s: 'Concluído com saldo', c: 'Concluído com saldo', n: 'Concluído sem conferência' });
  assert.equal(c.concluidosComPlano.find((l) => l.idProjeto === 'c').contasEmAberto, 1);
  assert.equal(c.concluidosComPlano.find((l) => l.idProjeto === 's').aReceber, 500);
  assert.equal(c.porSituacao['Concluído sem plano aprovado'], 1); // x; o projeto fora da lista (z) nem entra
  assert.equal(c.porSituacao['Em execução'], 1);
  assert.deepEqual(c.arquivadosComAviso.map((l) => l.idProjeto), ['r']); // recebeu 100 de 800
  // carteira de hoje: só o ativo (R$ 5.000); simulada soma os com saldo (2.000 + 3.000) e o sem conferência (4.000), sem o quitado
  assert.deepEqual(c.carteira.hoje, { projetos: 1, valor: 5000 });
  assert.deepEqual(c.carteira.simulada, { projetos: 4, valor: 14000 });
});

test('OPP fora do ar: não finge recebido zero, os concluídos ficam sem conferência', async () => {
  process.env.CONCLUIDO_DO_PAR = 'true';
  oppResponde = false;
  const r = await ler('diretoria');
  assert.equal(r.corpo.oppDisponivel, false);
  assert.ok(r.corpo.concluidosComPlano.every((l) => l.situacao === 'Concluído sem conferência'));
});
