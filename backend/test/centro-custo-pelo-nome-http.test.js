// Aprovação com o centro de custo ligado pelo NOME (decisão do Beto, 03/12/2026), OPP e banco falsos. node --test
// Regras (Beto, 01/12/2026): só a Diretoria cadastrada aprova e rejeita; só PO e Diretoria reabrem plano aprovado. node --test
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
let centrosDoOpp = [];
let oppForaDoAr = false;
let chamadasAoOpp = 0;
injetar('src/services/oppService.js', {
  oppRequest: async () => { chamadasAoOpp += 1; if (oppForaDoAr) throw new Error('OPP fora do ar'); return centrosDoOpp; },
  criarOSDoPlano: async () => ({}),
});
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

// Financeiro e Diretoria entram com perfil "Admin" no token; o que os distingue é o perfilCadastro (seguranca.js).
const PESSOAS = {
  diretoria:   { perfil: 'Admin', perfilCadastro: 'Diretoria' },
  financeiro:  { perfil: 'Admin', perfilCadastro: 'Financeiro' },
  adminTI:     { perfil: 'Admin', perfilCadastro: 'Admin' },
  po:          { perfil: 'PO', perfilCadastro: 'PO', email: 'arquitetura@x.com' }, // o setor do PO vem do e-mail (02/12/2026)
  coordenador: { perfil: 'Coordenador', perfilCadastro: 'Coordenador' },
  comercial:   { perfil: 'Comercial', perfilCadastro: 'Comercial' },
};
async function chamar(quem, rota, id, corpo) {
  const token = jwt.sign({ id: 'u-' + quem, nome: quem, email: quem + '@x', ...PESSOAS[quem] }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/planejamento/' + id + '/' + rota, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify(corpo || {}),
  });
  let json = {};
  try { json = await r.json(); } catch { json = {}; }
  return { status: r.status, corpo: json };
}
function plano(id, status, extra) {
  planos[id] = { ID: id, ID_Projeto: 'proj-' + id, Nome_Projeto: 'Obra X', Setor: 'Arquitetura', Status: status, Criado_Por: 'outra-pessoa', Dados_JSON: '{}', ID_Centro_Custo_OPP: '', ...(extra || {}) };
  return id;
}


const achar = (campo) => gravacoes.filter((g) => g.tabela === 'Planejamentos' && g.dados && g.dados[campo] !== undefined).pop();

test('nome igual ao do OPP: aprova e grava o ID do centro de custo', async () => {
  gravacoes.length = 0; alertasCriados.length = 0;
  centrosDoOpp = [{ id_centro_custos: 777, desc_centro_custos: 'ARQ OBRA TESTE' }]; oppForaDoAr = false;
  plano('n1', 'Pendente Aprovação', { Nr_Contrato_OS: 'arq obra teste' });
  const r = await chamar('diretoria', 'aprovar', 'n1', { acao: 'aprovar' });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(achar('ID_Centro_Custo_OPP').dados.ID_Centro_Custo_OPP, '777');
  assert.equal(achar('Status').dados.Status, 'Aprovado');
  assert.equal(alertasCriados.filter((a) => a.tipo === 'CENTRO_CUSTO_OPP_PENDENTE').length, 0);
});

test('nome que ainda não existe no OPP: aprova, fica sem ID e avisa o Financeiro', async () => {
  gravacoes.length = 0; alertasCriados.length = 0;
  centrosDoOpp = [{ id_centro_custos: 1, desc_centro_custos: 'OUTRO' }]; oppForaDoAr = false;
  plano('n2', 'Pendente Aprovação', { Nr_Contrato_OS: 'ARQ OBRA NOVA' });
  const r = await chamar('diretoria', 'aprovar', 'n2', { acao: 'aprovar' });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.vinculoOppPendente, true);
  assert.equal(achar('Status').dados.Status, 'Aprovado');
  assert.equal(achar('Status').dados.ID_Centro_Custo_OPP, '');
  const al = alertasCriados.filter((a) => a.tipo === 'CENTRO_CUSTO_OPP_PENDENTE');
  assert.equal(al.length, 1);
  assert.deepEqual(al[0].setorDestino, ['Financeiro']);
});

test('OPP fora do ar na aprovação: aprova com vínculo pendente (não bloqueia)', async () => {
  gravacoes.length = 0; alertasCriados.length = 0; oppForaDoAr = true;
  plano('n3', 'Pendente Aprovação', { Nr_Contrato_OS: 'ARQ OBRA NOVA' });
  const r = await chamar('diretoria', 'aprovar', 'n3', { acao: 'aprovar' });
  oppForaDoAr = false;
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.vinculoOppPendente, true);
});

test('dois centros de custo com o mesmo nome no OPP: não aprova e nada é gravado', async () => {
  gravacoes.length = 0;
  centrosDoOpp = [{ id_centro_custos: 1, desc_centro_custos: 'DUP' }, { id_centro_custos: 2, desc_centro_custos: 'dup' }]; oppForaDoAr = false;
  plano('n4', 'Pendente Aprovação', { Nr_Contrato_OS: 'DUP' });
  const r = await chamar('diretoria', 'aprovar', 'n4', { acao: 'aprovar' });
  assert.equal(r.status, 409);
  assert.equal(r.corpo.codigo, 'SEM_CENTRO_DE_CUSTO');
  assert.equal(gravacoes.length, 0);
});

test('sem nome e sem ID: 409 e o OPP nem é consultado; com ID já gravado também não consulta', async () => {
  gravacoes.length = 0; chamadasAoOpp = 0;
  plano('n5', 'Pendente Aprovação');
  const r = await chamar('diretoria', 'aprovar', 'n5', { acao: 'aprovar' });
  assert.equal(r.status, 409);
  assert.equal(chamadasAoOpp, 0);
  plano('n6', 'Pendente Aprovação', { ID_Centro_Custo_OPP: '555', Nr_Contrato_OS: 'X' });
  const r2 = await chamar('diretoria', 'aprovar', 'n6', { acao: 'aprovar' });
  assert.equal(r2.status, 200, JSON.stringify(r2.corpo));
  assert.equal(chamadasAoOpp, 0);
});
