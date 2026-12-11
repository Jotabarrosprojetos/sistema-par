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
  async findRows(tabela, pred) {
    if (tabela === 'Planejamentos') return Object.values(planos).filter(pred);
    if (tabela === 'Alertas') return alertasExistentes.filter(pred);
    return [];
  },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
const alertasCriados = [];
let alertasExistentes = [];

function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
let centrosDoOpp = [];
let oppForaDoAr = false;
let chamadasAoOpp = 0;
injetar('src/services/oppService.js', {
  oppRequest: async (m, url) => {
    // A aprovação também lê os títulos (contas a receber) para ligar a O.S. já existente; aqui só se conta a busca do centro de custo.
    if (/contas-receber/.test(String(url))) { if (oppForaDoAr) throw new Error('OPP fora do ar'); return []; }
    chamadasAoOpp += 1; if (oppForaDoAr) throw new Error('OPP fora do ar'); return centrosDoOpp;
  },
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

async function chamarCorrecao(quem, id, corpo) {
  const token = jwt.sign({ id: 'u-' + quem, nome: quem, email: quem + '@x', ...PESSOAS[quem] }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/planejamento/' + id + '/corrigir-centro-custo', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify(corpo) });
  let json = {}; try { json = await r.json(); } catch { json = {}; }
  return { status: r.status, corpo: json };
}

test('aprovar com nome que liga a um ID já usado por outro plano: 409 CENTRO_DE_CUSTO_EM_USO e nada gravado', async () => {
  gravacoes.length = 0;
  centrosDoOpp = [{ id_centro_custos: 888, desc_centro_custos: 'ARQ REPETIDO' }]; oppForaDoAr = false;
  plano('u1', 'Aprovado', { ID_Centro_Custo_OPP: '888', Nome_Projeto: 'Obra Primeira' });
  plano('u2', 'Pendente Aprovação', { Nr_Contrato_OS: 'ARQ REPETIDO' });
  const r = await chamar('diretoria', 'aprovar', 'u2', { acao: 'aprovar' });
  assert.equal(r.status, 409);
  assert.equal(r.corpo.codigo, 'CENTRO_DE_CUSTO_EM_USO');
  assert.match(r.corpo.error, /Obra Primeira/);
  assert.equal(gravacoes.length, 0);
});

test('alerta de centro de custo pendente não duplica quando já existe um ativo para o projeto', async () => {
  gravacoes.length = 0; alertasCriados.length = 0;
  centrosDoOpp = []; oppForaDoAr = false;
  plano('d1', 'Pendente Aprovação', { Nr_Contrato_OS: 'ARQ SEM CC' });
  alertasExistentes = [{ Tipo_Alerta: 'CENTRO_CUSTO_OPP_PENDENTE', ID_Projeto: 'proj-d1', Status: 'ativo' }];
  const r = await chamar('diretoria', 'aprovar', 'd1', { acao: 'aprovar' });
  alertasExistentes = [];
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(alertasCriados.filter((a) => a.tipo === 'CENTRO_CUSTO_OPP_PENDENTE').length, 0);
});

test('corrigir centro de custo: só a Diretoria; exige ID válido, motivo, ID existente no OPP e não usado por outro plano', async () => {
  gravacoes.length = 0;
  centrosDoOpp = [{ id_centro_custos: 31, desc_centro_custos: 'ARQ CERTO' }, { id_centro_custos: 32, desc_centro_custos: 'ARQ DO OUTRO' }];
  oppForaDoAr = false;
  plano('c1', 'Aprovado', { ID_Centro_Custo_OPP: '99', Nr_Contrato_OS: 'ARQ ERRADO', Nome_Projeto: 'Obra C1' });
  plano('c2', 'Aprovado', { ID_Centro_Custo_OPP: '32', Nome_Projeto: 'Obra C2' });
  const motivo = 'ID ligado ao centro de custo errado na criação';
  assert.equal((await chamarCorrecao('financeiro', 'c1', { idCentroCusto: '31', motivo })).status, 403);
  assert.equal((await chamarCorrecao('po', 'c1', { idCentroCusto: '31', motivo })).status, 403);
  assert.equal((await chamarCorrecao('diretoria', 'c1', { idCentroCusto: 'abc', motivo })).corpo.codigo, 'ID_INVALIDO');
  assert.equal((await chamarCorrecao('diretoria', 'c1', { idCentroCusto: '0', motivo })).corpo.codigo, 'ID_INVALIDO');
  assert.equal((await chamarCorrecao('diretoria', 'c1', { idCentroCusto: '31', motivo: 'curto' })).corpo.codigo, 'MOTIVO_CURTO');
  assert.equal((await chamarCorrecao('diretoria', 'c1', { idCentroCusto: '777', motivo })).corpo.codigo, 'ID_NAO_EXISTE_NO_OPP');
  assert.equal((await chamarCorrecao('diretoria', 'c1', { idCentroCusto: '32', motivo })).corpo.codigo, 'CENTRO_DE_CUSTO_EM_USO');
  assert.equal((await chamarCorrecao('coordenador', 'c1', { idCentroCusto: '31', motivo })).corpo.codigo, 'SO_DIRETORIA_CORRIGE');
  plano('c3', 'Rascunho', { ID_Centro_Custo_OPP: '98', Nome_Projeto: 'Obra C3' });
  const rasc = await chamarCorrecao('diretoria', 'c3', { idCentroCusto: '31', motivo });
  assert.equal(rasc.status, 409);
  assert.equal(rasc.corpo.codigo, 'STATUS_NAO_APROVADO');
  assert.equal((await chamarCorrecao('diretoria', 'nao-existe', { idCentroCusto: '31', motivo })).status, 404);
  oppForaDoAr = true;
  assert.equal((await chamarCorrecao('diretoria', 'c1', { idCentroCusto: '31', motivo })).status, 503);
  oppForaDoAr = false;
  assert.equal(gravacoes.length, 0, 'nenhuma recusa pode gravar');
  const ok = await chamarCorrecao('diretoria', 'c1', { idCentroCusto: '31', motivo });
  assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
  const g = gravacoes.filter((x) => x.tabela === 'Planejamentos').pop().dados;
  assert.equal(g.ID_Centro_Custo_OPP, '31');
  assert.equal(g.Nr_Contrato_OS, 'ARQ CERTO');
  const dj = JSON.parse(g.Dados_JSON);
  assert.equal(dj.idCentroCustoOpp, '31');
  assert.equal(dj._historicoCentroCusto.length, 1);
  assert.equal(dj._historicoCentroCusto[0].de.id, '99');
  assert.equal(dj._historicoCentroCusto[0].motivo, motivo);
});

test('sincronizar nome com o OPP: só a Diretoria; mantém o ID, troca só o nome, vale em qualquer status menos Arquivado', async () => {
  gravacoes.length = 0;
  centrosDoOpp = [{ id_centro_custos: 41, desc_centro_custos: 'ARQ NOVA MAMORÉ ESCOLA MUN TESTE ' }, { id_centro_custos: 42, desc_centro_custos: '  ' }];
  oppForaDoAr = false;
  plano('s1', 'Rascunho', { ID_Centro_Custo_OPP: '41', Nr_Contrato_OS: 'ARQ-2026-3-NOVA MAMORÉ', Dados_JSON: JSON.stringify({ nrContratoOS: 'ARQ-2026-3-NOVA MAMORÉ', idCentroCustoOpp: '41', outro: 'fica' }) });
  plano('s2', 'Aprovado', { ID_Centro_Custo_OPP: '', Dados_JSON: JSON.stringify({ idCentroCustoOpp: '41' }), Nr_Contrato_OS: 'ARQ-2026-6-X' });
  plano('s3', 'Aprovado', { ID_Centro_Custo_OPP: '' });
  plano('s4', 'Aprovado', { ID_Centro_Custo_OPP: '99', Nr_Contrato_OS: 'X' });
  plano('s5', 'Arquivado', { ID_Centro_Custo_OPP: '41', Nr_Contrato_OS: 'X' });
  plano('s6', 'Aprovado', { ID_Centro_Custo_OPP: '42', Nr_Contrato_OS: 'X' });
  plano('s7', 'Aprovado', { ID_Centro_Custo_OPP: '41', Nr_Contrato_OS: 'ARQ NOVA MAMORÉ ESCOLA MUN TESTE' });
  const rota = 'sincronizar-nome-centro-custo';
  for (const quem of ['financeiro', 'po', 'coordenador', 'comercial']) assert.notEqual((await chamar(quem, rota, 's1')).status, 200, quem);
  assert.equal((await chamar('coordenador', rota, 's1')).corpo.codigo, 'SO_DIRETORIA_SINCRONIZA');
  assert.equal((await chamar('diretoria', rota, 'nao-existe')).status, 404);
  assert.equal((await chamar('diretoria', rota, 's3')).corpo.codigo, 'SEM_ID_OPP');
  assert.equal((await chamar('diretoria', rota, 's4')).corpo.codigo, 'ID_NAO_EXISTE_NO_OPP');
  assert.equal((await chamar('diretoria', rota, 's5')).corpo.codigo, 'PLANEJAMENTO_ARQUIVADO');
  assert.equal((await chamar('diretoria', rota, 's6')).corpo.codigo, 'NOME_VAZIO_NO_OPP');
  oppForaDoAr = true;
  assert.equal((await chamar('diretoria', rota, 's1')).status, 503);
  oppForaDoAr = false;
  const igual = await chamar('diretoria', rota, 's7');
  assert.equal(igual.status, 200); assert.equal(igual.corpo.semMudanca, true);
  assert.equal(gravacoes.length, 0, 'recusas e nome já igual não gravam');
  const ok = await chamar('diretoria', rota, 's1', { nome: 'NOME FORÇADO PELO CORPO', idCentroCusto: '42' });
  assert.equal(ok.status, 200, JSON.stringify(ok.corpo));
  const g = gravacoes.filter((x) => x.tabela === 'Planejamentos').pop().dados;
  assert.equal(g.Nr_Contrato_OS, 'ARQ NOVA MAMORÉ ESCOLA MUN TESTE');
  assert.equal(g.ID_Centro_Custo_OPP, '41', 'o ID não muda');
  const dj = JSON.parse(g.Dados_JSON);
  assert.equal(dj.nrContratoOS, 'ARQ NOVA MAMORÉ ESCOLA MUN TESTE');
  assert.equal(dj.idCentroCustoOpp, '41');
  assert.equal(dj.outro, 'fica');
  assert.equal(dj._historicoCentroCusto.length, 1);
  assert.equal(dj._historicoCentroCusto[0].de.nome, 'ARQ-2026-3-NOVA MAMORÉ');
  // ID só no Dados_JSON (coluna vazia) também sincroniza
  const viaJson = await chamar('diretoria', rota, 's2');
  assert.equal(viaJson.status, 200, JSON.stringify(viaJson.corpo));
});
