// Rota da conciliação da carteira com banco e OPP falsos. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const projetos = [
  { ID_Projeto: 'a', Nome: 'ARQ-1 Quitado', Setor: 'Arquitetura', Status: 'Em Andamento' },
  { ID_Projeto: 'b', Nome: 'INF-2 Falta lançar', Setor: 'Infraestrutura', Status: 'Em Andamento' },
];
const planos = [
  { ID_Projeto: 'a', Status: 'Aprovado', Valor_Contrato: '1000,00', ID_Centro_Custo_OPP: '1' },
  { ID_Projeto: 'b', Status: 'Aprovado', Valor_Contrato: '2000,00', ID_Centro_Custo_OPP: '2' },
];
const receitas = [
  { id_centro_custos: '1', liquidado_rec: 'Sim', valor_pago: '1000.00', valor_rec: '1000.00' },
  { id_centro_custos: '2', liquidado_rec: 'Sim', valor_pago: '500.00', valor_rec: '500.00' },
];
const ordens = [{ id_ordem: '7', status_pedido: 'Em Aberto', nome_cliente: 'Cliente 7', valor_total_os: '1000.00', lixeira: 'Nao' }];
receitas.push({ identificacao: 'OS_7', liquidado_rec: 'Sim', valor_pago: '1000.00', valor_rec: '1000.00' });
let oppResponde = true;
let ordensResponde = true;
const tabelas = () => ({ Projetos_Contratos: projetos, Planejamentos: planos });
const bancoFalso = new Proxy({ async readSheet(t) { return tabelas()[t] || []; } }, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/oppLeitura.js', { receitas: async () => { if (!oppResponde) throw new Error('OPP fora do ar'); return receitas; }, ordens: async () => { if (!ordensResponde) throw new Error('O.S. fora do ar'); return ordens; }, info: () => ({ lidoEm: '2026-12-06T12:00:00Z', truncado: false, registros: receitas.length }) });
injetar('src/middleware/audit.js', { registrarAuditoria: () => {}, auditMiddleware: () => (req, res, next) => next(), registrarRecusa: () => (req, res, next) => next() });

const app = express();
app.use('/api/conciliacao-carteira', require('../src/routes/conciliacao-carteira'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

const PERFIL = { financeiro: { perfil: 'Admin', perfilCadastro: 'Financeiro' }, diretoria: { perfil: 'Admin', perfilCadastro: 'Diretoria' }, po: { perfil: 'PO', perfilCadastro: 'PO' } };
async function ler(quem) {
  const token = jwt.sign({ id: 'u-' + quem, nome: quem, email: quem + '@x.com', ...PERFIL[quem] }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/conciliacao-carteira', { headers: { Authorization: 'Bearer ' + token } });
  return { status: r.status, corpo: await r.json().catch(() => ({})) };
}

test('PO não acessa; Financeiro e Diretoria leem', async () => {
  assert.equal((await ler('po')).status, 403);
  assert.equal((await ler('financeiro')).status, 200);
  assert.equal((await ler('diretoria')).status, 200);
});

test('devolve a conciliação: um projeto bate, o outro falta lançar, e a conta fecha', async () => {
  oppResponde = true;
  const r = await ler('diretoria');
  const c = r.corpo;
  assert.equal(c.oppDisponivel, true);
  assert.equal(c.naoBatem, 1);
  assert.equal(c.linhas.find((l) => l.idProjeto === 'b').situacao, 'Falta lançar no OPP');
  assert.equal(c.totais.faltaLancar, 1500);
  assert.equal(c.totais.fecha, true);
});

test('lista as ordens de serviço a ajustar; se a leitura das O.S. falha, a conciliação segue com aviso', async () => {
  oppResponde = true; ordensResponde = true;
  let c = (await ler('financeiro')).corpo;
  assert.equal(c.ordensServico.total, 1);
  assert.equal(c.ordensServico.linhas[0].situacao, 'Quitada e ainda Em Aberto');
  assert.deepEqual(c.fila.itens.map((x) => x.acao).sort(), ['Lançar título no OPP', 'Mudar a O.S. para Atendido']); // projeto B falta lançar + O.S. 7 quitada em aberto
  assert.equal(c.fila.total, 2);
  ordensResponde = false;
  c = (await ler('financeiro')).corpo;
  assert.equal(c.ordensServico, null);
  assert.ok(c.avisos.some((a) => /ordens de serviço/.test(a)));
  assert.equal(c.linhas.length, 2); // a conciliação da carteira não caiu
  ordensResponde = true;
});

test('OPP fora do ar: avisa e não finge recebido zero (ninguém é conferido)', async () => {
  oppResponde = false;
  const r = await ler('diretoria');
  assert.equal(r.corpo.oppDisponivel, false);
  assert.ok(r.corpo.avisos.some((a) => /não respondeu/.test(a)));
  assert.deepEqual(r.corpo.linhas, []); // sem lista, nada de "falta lançar" falso
  assert.equal(r.corpo.totais, null);
});
