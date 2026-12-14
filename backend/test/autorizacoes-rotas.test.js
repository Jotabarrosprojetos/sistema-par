// Autorização de pagamento avulsa (excepcional) por chamada HTTP real, banco em memória, OPP e alertas falsos (Beto, 02/12/2026). node --test
process.env.JWT_SECRET = 'segredo-de-teste';
process.env.AUTENTICIDADE_SEGREDO = 'segredo-de-autenticidade-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');
const R = require('../src/utils/reuniaoDiretoria');
const A = require('../src/utils/autorizacoes');
const { hojeFortaleza } = require('../src/services/reuniaoDiretoriaService');

const hoje = hojeFortaleza();
const em = (n) => R.somaDias(hoje, n);

const tabelas = {
  USER: [
    { ID: 'paulo', Nome: 'Paulo', Email: 'paulo@x', Perfil: 'Diretoria', Ativo: 'true', Pode_Encaminhar_Pagamentos: 'true' },
    { ID: 'beto', Nome: 'Beto', Email: 'beto@x', Perfil: 'Diretoria', Ativo: 'true', Aprova_Pagamentos: 'true' },
    { ID: 'claudio', Nome: 'Cláudio', Email: 'claudio@x', Perfil: 'Diretoria', Ativo: 'true', Aprova_Pagamentos: 'true' },
    { ID: 'roberta', Nome: 'Roberta', Email: 'roberta@x', Perfil: 'Financeiro', Ativo: 'true', Pode_Encaminhar_Pagamentos: 'true' },
    { ID: 'gabriela', Nome: 'Gabriela', Email: 'gabriela@x', Perfil: 'Financeiro', Ativo: 'true' },
    { ID: 'ti', Nome: 'TI', Email: 'ti@x', Perfil: 'Admin', Ativo: 'true' },
    { ID: 'po', Nome: 'PO', Email: 'po@x', Perfil: 'PO', Ativo: 'true' },
  ],
  Pagamentos_Listas: [], Pagamentos_Itens: [], Pagamentos_Votos: [], Pagamentos_Autorizacoes: [],
};
const auditorias = []; const alertas = [];
let atrasoDoBanco = 0; // ms; nos testes de corrida o banco falso demora, como o Postgres de verdade, e as leituras se intercalam
const dorme = (ms) => new Promise((ok) => setTimeout(ok, ms));
const bancoFalso = new Proxy({
  async readSheet(t) { if (atrasoDoBanco) await dorme(atrasoDoBanco); return (tabelas[t] || []).map((l) => ({ ...l })); },
  async findOne(t, pred) { const l = (tabelas[t] || []).find(pred); return l ? { ...l } : null; },
  async insertRow(t, d) { if (atrasoDoBanco) await dorme(atrasoDoBanco); (tabelas[t] = tabelas[t] || []).push({ ...d }); return d; },
  async updateRowById(t, campo, id, d) { if (atrasoDoBanco) await dorme(atrasoDoBanco); const i = tabelas[t].findIndex((l) => String(l[campo]) === String(id)); tabelas[t][i] = { ...tabelas[t][i], ...d }; return true; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
let despesas = Array.from({ length: 6 }, (_, i) => ({
  id_conta_pag: 'T' + (i + 1), vencimento_pag: em(i + 1), nome_fornecedor: 'FORNECEDOR ' + (i + 1), valor_pag: String((i + 1) * 1000) + ',00',
  liquidado_pag: 'Nao', nome_conta: 'Conta ' + (i + 1), observacoes_pag: 'Ordem ' + (i + 1), lixeira: 'Nao',
}));
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/oppService.js', { listarDespesas: async () => despesas, listarReceitas: async () => [] });
injetar('src/services/medicoesService.js', { calcularMedicoesComOPP: async () => [] });
const encerrados = [];
injetar('src/services/alertService.js', { createAlert: async (a) => { alertas.push(a); }, checkAllAlerts: async () => {}, encerrarAvisos: async (r) => { encerrados.push(r); } });
injetar('src/middleware/audit.js', { auditMiddleware: () => (q, s, n) => n(), registrarRecusa: () => (q, s, n) => n(), registrarAuditoria: async (a) => { auditorias.push(a); } });

const app = express();
app.use(express.json());
app.use('/api/pagamentos', require('../src/routes/pagamentos'));
app.use('/api/autorizacoes', require('../src/routes/autorizacoes'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

async function chamar(quem, metodo, caminho, corpo) {
  const u = tabelas.USER.find((x) => x.ID === quem);
  const token = jwt.sign({ id: u.ID, nome: u.Nome, email: u.Email, perfil: u.Perfil, perfilCadastro: u.Perfil }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + caminho, { method: metodo, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: corpo ? JSON.stringify(corpo) : undefined });
  let j = {}; try { j = await r.json(); } catch { j = {}; }
  return { status: r.status, corpo: j };
}
const limparCache = () => require('../src/services/reuniaoDiretoriaService').limparCache();
const MOTIVO = 'o fornecedor corta o serviço hoje se não pagarmos';
const A_MOTIVOS = require('../src/utils/autorizacoes').MOTIVOS;
const pedir = async (quem, idTitulo, extra = {}) => { limparCache(); return chamar(quem, 'POST', '/api/autorizacoes', { idTitulo, motivo: MOTIVO, categoriaMotivo: A_MOTIVOS[0], ...extra }); };
const det = async (quem, id) => (await chamar(quem, 'GET', `/api/autorizacoes/${id}`));

test('solicitar: só quem tem a marca de encaminhar; exige motivo; título tem de estar em aberto no OPP', async () => {
  for (const q of ['gabriela', 'beto', 'ti', 'po']) assert.equal((await pedir(q, 'T1')).status, 403, q);
  assert.equal((await chamar('roberta', 'POST', '/api/autorizacoes', { idTitulo: 'T1', motivo: 'curto' })).status, 400);
  assert.equal((await pedir('roberta', 'NAO-EXISTE')).status, 409);
  const r = await pedir('roberta', 'T1');
  assert.equal(r.status, 201);
  assert.equal(r.corpo.status, 'Aguardando ciência');
  assert.ok(alertas.some((a) => a.tipo === 'AUTORIZACAO_CIENCIA'));
  assert.equal((await pedir('roberta', 'T1')).status, 409, 'o mesmo título não tem duas autorizações em andamento');
});

test('quem vê: antes de encaminhada, só Diretoria e quem pediu', async () => {
  const id = tabelas.Pagamentos_Autorizacoes[0].ID;
  for (const q of ['paulo', 'beto', 'claudio', 'roberta']) assert.equal((await det(q, id)).status, 200, q);
  for (const q of ['gabriela', 'ti', 'po']) assert.equal((await det(q, id)).status, 404, q);
  assert.deepEqual((await chamar('gabriela', 'GET', '/api/autorizacoes')).corpo.autorizacoes, []);
});

test('ciência: só diretor com a marca; depois dela quem aprova decide, um basta e quem pediu não decide', async () => {
  const id = tabelas.Pagamentos_Autorizacoes[0].ID;
  for (const q of ['roberta', 'beto', 'ti']) assert.notEqual((await chamar(q, 'POST', `/api/autorizacoes/${id}/ciencia`)).status, 200, q);
  assert.ok([403, 409].includes((await chamar('beto', 'POST', `/api/autorizacoes/${id}/decisao`, { decisao: 'Aprovado' })).status), 'antes da ciência não se decide');
  alertas.length = 0;
  assert.equal((await chamar('paulo', 'POST', `/api/autorizacoes/${id}/ciencia`)).status, 200);
  assert.deepEqual(alertas.find((a) => a.tipo === 'AUTORIZACAO_DECISAO').usuariosDestino.sort(), ['beto', 'claudio'], 'depois da ciência, só os aprovadores');
  assert.equal((await det('paulo', id)).corpo.status, 'Aguardando aprovação');
  assert.equal((await chamar('paulo', 'POST', `/api/autorizacoes/${id}/decisao`, { decisao: 'Aprovado' })).status, 403, 'o Paulo não aprova');
  assert.equal((await chamar('roberta', 'POST', `/api/autorizacoes/${id}/decisao`, { decisao: 'Aprovado' })).status, 403);
  assert.equal((await chamar('beto', 'POST', `/api/autorizacoes/${id}/decisao`, { decisao: 'Talvez' })).status, 400);
  alertas.length = 0;
  assert.equal((await chamar('beto', 'POST', `/api/autorizacoes/${id}/decisao`, { decisao: 'Aprovado' })).status, 200);
  assert.ok(alertas.some((a) => a.tipo === 'AUTORIZACAO_DECIDIDA'), 'o outro diretor é avisado');
  // avisos por pessoa (Beto, 14/12/2026): quem valida, o outro aprovador e quem pediu; cargo, nunca o nome
  const valida = alertas.find((a) => a.tipo === 'AUTORIZACAO_DECIDIDA');
  assert.deepEqual(valida.usuariosDestino, ['paulo']);
  assert.ok(valida.mensagem.startsWith('O Diretor aprovou') && !/beto/i.test(valida.mensagem));
  assert.deepEqual(alertas.find((a) => a.tipo === 'AUTORIZACAO_DECIDIDA_INFO').usuariosDestino, ['claudio']);
  assert.deepEqual(alertas.find((a) => a.tipo === 'AUTORIZACAO_DECIDIDA_SOLICITANTE').usuariosDestino, ['roberta']);
  assert.ok(alertas.every((a) => a.referencia === 'aut:' + id));
  assert.ok(encerrados.includes('aut:' + id), 'o aviso da etapa anterior se encerra');
  assert.equal((await chamar('claudio', 'POST', `/api/autorizacoes/${id}/decisao`, { decisao: 'Reprovado', motivo: 'não concordo com este pagamento' })).status, 409, 'um só decide');
  assert.equal((await det('paulo', id)).corpo.status, 'Aguardando validação');
});

test('devolver: justificativa mínima, volta à aprovação e a decisão anterior fica no histórico', async () => {
  const id = tabelas.Pagamentos_Autorizacoes[0].ID;
  assert.equal((await chamar('beto', 'POST', `/api/autorizacoes/${id}/devolver`, { justificativa: 'x'.repeat(30) })).status, 403, 'só quem deu a ciência valida');
  assert.equal((await chamar('paulo', 'POST', `/api/autorizacoes/${id}/devolver`, { justificativa: 'curta' })).status, 400);
  assert.equal((await chamar('paulo', 'POST', `/api/autorizacoes/${id}/devolver`, { justificativa: 'preciso que o Cláudio veja o contrato antes' })).status, 200);
  const d = (await det('paulo', id)).corpo;
  assert.equal(d.status, 'Aguardando aprovação');
  assert.equal(d.decisao, '');
  assert.equal(d.devolucoes.length, 1);
  assert.equal(d.devolucoes[0].decisaoAnterior, 'Aprovado');
});

test('reprovada: o Paulo só pode encerrar; não encaminha', async () => {
  const id = tabelas.Pagamentos_Autorizacoes[0].ID;
  assert.equal((await chamar('claudio', 'POST', `/api/autorizacoes/${id}/decisao`, { decisao: 'Reprovado', motivo: 'curto' })).status, 400, 'reprovar exige motivo');
  assert.equal((await chamar('claudio', 'POST', `/api/autorizacoes/${id}/decisao`, { decisao: 'Reprovado', motivo: 'não reconheço este pagamento' })).status, 200);
  assert.equal((await chamar('paulo', 'POST', `/api/autorizacoes/${id}/encaminhar`)).status, 409, 'reprovada não se encaminha');
  assert.equal((await chamar('paulo', 'POST', `/api/autorizacoes/${id}/devolver`, { justificativa: 'peço nova análise, o fornecedor corta o serviço' })).status, 200);
  assert.equal((await chamar('beto', 'POST', `/api/autorizacoes/${id}/decisao`, { decisao: 'Aprovado' })).status, 200, 'na reavaliação decide quem quiser dos dois');
});

test('encaminhar: sem segredo não gera documento; com segredo vai ao Financeiro com código; título pago não é encaminhado', async () => {
  const id = tabelas.Pagamentos_Autorizacoes[0].ID;
  for (const q of ['beto', 'roberta']) assert.equal((await chamar(q, 'POST', `/api/autorizacoes/${id}/encaminhar`)).status, 403, q);
  const segredo = process.env.AUTENTICIDADE_SEGREDO; delete process.env.AUTENTICIDADE_SEGREDO;
  assert.equal((await chamar('paulo', 'POST', `/api/autorizacoes/${id}/encaminhar`)).status, 503);
  process.env.AUTENTICIDADE_SEGREDO = segredo;
  const antes = despesas; despesas = despesas.map((d) => d.id_conta_pag === 'T1' ? { ...d, liquidado_pag: 'Sim' } : d); limparCache();
  assert.equal((await chamar('paulo', 'POST', `/api/autorizacoes/${id}/encaminhar`)).status, 409, 'já foi pago no OPP');
  despesas = antes; limparCache();
  alertas.length = 0;
  const r = await chamar('paulo', 'POST', `/api/autorizacoes/${id}/encaminhar`);
  assert.equal(r.status, 200);
  assert.match(r.corpo.codigo, /^[0-9A-F]{8}(-[0-9A-F]{8}){3}$/);
  assert.ok(alertas.some((a) => a.tipo === 'AUTORIZACAO_ENCAMINHADA' && a.setorDestino.includes('Financeiro')));
  const d = (await det('gabriela', id)).corpo;
  assert.equal(d.status, 'Encaminhada ao Financeiro', 'o Financeiro vê depois de encaminhada');
  assert.equal(d.codigo, r.corpo.codigo);
  assert.equal(d.opp, 'EM_ABERTO');
  assert.equal((await det('po', id)).status, 404);
  assert.equal((await chamar('paulo', 'POST', `/api/autorizacoes/${id}/cancelar`, { motivo: 'depois de encaminhada não cancela' })).status, 409);
});

test('código de autenticidade: muda se o registro muda, exige segredo, não usa o JWT', () => {
  const a = tabelas.Pagamentos_Autorizacoes[0];
  const seg = process.env.AUTENTICIDADE_SEGREDO;
  assert.equal(A.codigoDeAutenticidade(a, seg), a.Codigo_Autenticidade, 'o código gravado confere com o registro');
  assert.notEqual(A.codigoDeAutenticidade({ ...a, Valor_Centavos: '999999' }, seg), a.Codigo_Autenticidade, 'valor adulterado');
  assert.notEqual(A.codigoDeAutenticidade({ ...a, Decisao: 'Reprovado' }, seg), a.Codigo_Autenticidade, 'decisão adulterada');
  assert.notEqual(A.codigoDeAutenticidade(a, 'outro-segredo-qualquer-longo'), a.Codigo_Autenticidade, 'outro segredo, outro código');
  assert.throws(() => A.codigoDeAutenticidade(a, ''), /Segredo/);
});

test('título que volta: autorizado e ainda em aberto exige confirmação', async () => {
  const r = await pedir('roberta', 'T1');
  assert.equal(r.status, 409);
  assert.equal(r.corpo.codigo, 'REAPARECE');
  const ok = await pedir('roberta', 'T1', { confirmaReaparecido: true });
  assert.equal(ok.status, 201);
  const d = (await det('paulo', ok.corpo.id)).corpo;
  assert.equal(d.avisoTipo, 'REAPARECE_APROVADO');
  assert.match(d.aviso, /JÁ AUTORIZADO/);
});

test('o Paulo solicita e a ciência é dele no mesmo ato; quem pediu não aprova a própria (diretor com a marca)', async () => {
  const r = await pedir('paulo', 'T2');
  assert.equal(r.status, 201);
  assert.equal(r.corpo.status, 'Aguardando aprovação');
  // um diretor que aprova e também tem a marca de encaminhar: pede, mas não decide
  tabelas.USER.find((u) => u.ID === 'beto').Pode_Encaminhar_Pagamentos = 'true';
  try {
    const dele = await pedir('beto', 'T3');
    assert.equal(dele.status, 201);
    assert.equal((await chamar('beto', 'POST', `/api/autorizacoes/${dele.corpo.id}/decisao`, { decisao: 'Aprovado' })).status, 403, 'não decide a própria autorização');
    assert.equal((await chamar('claudio', 'POST', `/api/autorizacoes/${dele.corpo.id}/decisao`, { decisao: 'Aprovado' })).status, 200);
    assert.equal((await chamar('beto', 'POST', `/api/autorizacoes/${dele.corpo.id}/cancelar`, { motivo: 'não precisa mais, resolvido' })).status, 200);
  } finally { delete tabelas.USER.find((u) => u.ID === 'beto').Pode_Encaminhar_Pagamentos; }
});

test('cancelar: quem pediu ou quem dá a ciência, com motivo; depois não anda mais', async () => {
  const lista = (await chamar('paulo', 'GET', '/api/autorizacoes')).corpo.autorizacoes;
  const t2 = lista.find((a) => a.fornecedor === 'FORNECEDOR 2');
  assert.equal((await chamar('gabriela', 'POST', `/api/autorizacoes/${t2.id}/cancelar`, { motivo: 'não deveria poder cancelar' })).status, 404);
  assert.equal((await chamar('roberta', 'POST', `/api/autorizacoes/${t2.id}/cancelar`, { motivo: 'não é dela' })).status, 404, 'a Roberta não vê a do Paulo');
  assert.equal((await chamar('paulo', 'POST', `/api/autorizacoes/${t2.id}/cancelar`, { motivo: 'curto' })).status, 400);
  assert.equal((await chamar('paulo', 'POST', `/api/autorizacoes/${t2.id}/cancelar`, { motivo: 'o fornecedor aceitou esperar a lista' })).status, 200);
  assert.equal((await chamar('beto', 'POST', `/api/autorizacoes/${t2.id}/decisao`, { decisao: 'Aprovado' })).status, 409);
});

test('lista e autorização: com lista aberta não se pede autorização; com autorização aberta pode abrir lista, sem o mesmo título', async () => {
  const emAndamento = await pedir('roberta', 'T4');
  assert.equal(emAndamento.status, 201);
  const periodo = { de: hoje, ate: em(6) };
  const conflito = await chamar('roberta', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['T4', 'T5'] });
  assert.equal(conflito.status, 409);
  assert.equal(conflito.corpo.codigo, 'EM_AUTORIZACAO');
  limparCache();
  const lista = await chamar('roberta', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['T5', 'T6'] });
  assert.equal(lista.status, 201, 'lista com outros títulos pode abrir mesmo com autorização em andamento');
  process.env.AUTORIZACAO_LIVRE_ATE = '2020-01-01'; // passada a data limite volta a regra de só fora de lista aberta
  const bloqueada = await pedir('roberta', 'T3');
  delete process.env.AUTORIZACAO_LIVRE_ATE;
  assert.equal(bloqueada.status, 409);
  assert.equal(bloqueada.corpo.codigo, 'LISTA_ABERTA');
  assert.equal((await chamar('roberta', 'GET', '/api/autorizacoes/candidatos')).corpo.listaAberta.id, lista.corpo.id);
  // o excepcional dentro da lista não existe mais
  assert.equal((await chamar('beto', 'POST', `/api/pagamentos/listas/${lista.corpo.id}/excepcional`, { idItem: 'x', motivo: 'tentando pela rota antiga' })).status, 404);
});

test('auditoria de cada passo, sem fornecedor, valor nem motivo', () => {
  const acoes = auditorias.map((a) => a.acao);
  for (const a of ['SOLICITACAO', 'CIENCIA', 'APROVACAO', 'REPROVACAO', 'DEVOLVIDA_PARA_REAVALIACAO', 'ENCAMINHADA_AO_FINANCEIRO', 'CANCELAMENTO']) assert.ok(acoes.includes(a), a);
  const texto = JSON.stringify(auditorias.filter((a) => a.tabela === 'Pagamentos_Autorizacoes'));
  for (const proibido of ['FORNECEDOR', 'fornecedor corta', 'não reconheço', '1000']) assert.equal(texto.includes(proibido), false, proibido);
});

async function baixar(quem, caminho) {
  const u = tabelas.USER.find((x) => x.ID === quem);
  const token = jwt.sign({ id: u.ID, nome: u.Nome, email: u.Email, perfil: u.Perfil, perfilCadastro: u.Perfil }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + caminho, { headers: { authorization: 'Bearer ' + token } });
  return { status: r.status, tipo: r.headers.get('content-type'), buf: Buffer.from(await r.arrayBuffer()) };
}

test('PDF: só da autorização encaminhada, para quem tem acesso; é um PDF de verdade e leva o código', async () => {
  const enc = tabelas.Pagamentos_Autorizacoes.find((a) => a.Encaminhada_Em);
  const aberta = tabelas.Pagamentos_Autorizacoes.find((a) => !a.Encaminhada_Em && !a.Cancelada_Em);
  assert.equal((await baixar('paulo', `/api/autorizacoes/${aberta.ID}/pdf`)).status, 409, 'sem encaminhar não há documento');
  assert.equal((await baixar('po', `/api/autorizacoes/${enc.ID}/pdf`)).status, 404);
  for (const q of ['gabriela', 'roberta', 'paulo', 'beto']) {
    const r = await baixar(q, `/api/autorizacoes/${enc.ID}/pdf`);
    assert.equal(r.status, 200, q);
    assert.match(r.tipo, /application\/pdf/);
    assert.equal(r.buf.slice(0, 5).toString(), '%PDF-');
  }
  assert.ok(auditorias.some((a) => a.acao === 'PDF_BAIXADO'));
});

test('verificar documento: exige login; confere com o código certo; recusa código errado, número errado e registro alterado', async () => {
  const enc = tabelas.Pagamentos_Autorizacoes.find((a) => a.Encaminhada_Em);
  const num = A.numeroDoDocumento(enc);
  const semLogin = await fetch(base + `/api/autorizacoes/verificar?numero=${num}&codigo=${enc.Codigo_Autenticidade}`);
  assert.equal(semLogin.status, 401);
  const ok = await chamar('gabriela', 'GET', `/api/autorizacoes/verificar?numero=${num}&codigo=${enc.Codigo_Autenticidade}`);
  assert.equal(ok.corpo.confere, true);
  assert.equal((await chamar('gabriela', 'GET', `/api/autorizacoes/verificar?numero=${num}&codigo=${enc.Codigo_Autenticidade.replace(/.$/, enc.Codigo_Autenticidade.endsWith('0') ? '1' : '0')}`)).corpo.confere, false);
  assert.equal((await chamar('gabriela', 'GET', `/api/autorizacoes/verificar?numero=AUT-00000000&codigo=${enc.Codigo_Autenticidade}`)).corpo.confere, false);
  assert.equal((await chamar('po', 'GET', `/api/autorizacoes/verificar?numero=${num}&codigo=${enc.Codigo_Autenticidade}`)).corpo.confere, false, 'quem não tem acesso ao documento não confirma que ele existe');
  const original = enc.Valor_Centavos; enc.Valor_Centavos = '1';
  try { assert.equal((await chamar('gabriela', 'GET', `/api/autorizacoes/verificar?numero=${num}&codigo=${enc.Codigo_Autenticidade}`)).corpo.confere, false, 'registro adulterado no banco'); } finally { enc.Valor_Centavos = original; }
});

// ── correções da quarta revisão (02/12/2026) ──────────────────────────────────
test('corrida: dois diretores decidindo ao mesmo tempo, só um decide; duas criações do mesmo título, só uma passa', async () => {
  // limpa o que ficou aberto dos testes anteriores
  for (const a of tabelas.Pagamentos_Autorizacoes) if (!a.Cancelada_Em && !a.Encaminhada_Em && !a.Encerrada_Em) a.Cancelada_Em = 'x';
  for (const l of tabelas.Pagamentos_Listas) if (!l.Cancelada_Em && !l.Encaminhada_Em) l.Cancelada_Em = 'x';
  limparCache();
  atrasoDoBanco = 25;
  const duas = await Promise.all([pedir('paulo', 'T6'), pedir('roberta', 'T6')]);
  atrasoDoBanco = 0;
  assert.deepEqual(duas.map((r) => r.status).sort(), [201, 409], 'duas criações simultâneas do mesmo título');
  const id = tabelas.Pagamentos_Autorizacoes.find((a) => a.ID_Titulo === 'T6' && !a.Cancelada_Em).ID;
  await chamar('paulo', 'POST', `/api/autorizacoes/${id}/ciencia`);
  atrasoDoBanco = 25;
  const dec = await Promise.all([
    chamar('beto', 'POST', `/api/autorizacoes/${id}/decisao`, { decisao: 'Aprovado' }),
    chamar('claudio', 'POST', `/api/autorizacoes/${id}/decisao`, { decisao: 'Reprovado', motivo: 'não concordo com este pagamento' }),
  ]);
  atrasoDoBanco = 0;
  assert.deepEqual(dec.map((r) => r.status).sort(), [200, 409], 'só um dos dois diretores decide');
  const a = tabelas.Pagamentos_Autorizacoes.find((x) => x.ID === id);
  const quemGanhou = dec[0].status === 200 ? 'Beto' : 'Cláudio';
  assert.equal(a.Decidida_Por, quemGanhou, 'o registro é de quem teve resposta 200');
});

test('três papéis: quem deu a ciência não decide, mesmo com a marca de aprovador', async () => {
  const ricardoDuplo = tabelas.USER.find((u) => u.ID === 'beto');
  ricardoDuplo.Pode_Encaminhar_Pagamentos = 'true';
  try {
    for (const a of tabelas.Pagamentos_Autorizacoes) if (!a.Cancelada_Em && !a.Encaminhada_Em && !a.Encerrada_Em) a.Cancelada_Em = 'x';
    limparCache();
    const r = await pedir('roberta', 'T5');
    assert.equal(r.status, 201);
    assert.equal((await chamar('beto', 'POST', `/api/autorizacoes/${r.corpo.id}/ciencia`)).status, 200);
    assert.equal((await chamar('beto', 'POST', `/api/autorizacoes/${r.corpo.id}/decisao`, { decisao: 'Aprovado' })).status, 403, 'quem deu a ciência não decide');
    assert.equal((await chamar('claudio', 'POST', `/api/autorizacoes/${r.corpo.id}/decisao`, { decisao: 'Aprovado' })).status, 200);
  } finally { delete ricardoDuplo.Pode_Encaminhar_Pagamentos; }
});

test('diretor desativado com token vivo perde o acesso na hora', async () => {
  const id = tabelas.Pagamentos_Autorizacoes[0].ID;
  const claudio = tabelas.USER.find((u) => u.ID === 'claudio');
  assert.equal((await det('claudio', id)).status, 200);
  claudio.Ativo = 'false';
  try {
    assert.equal((await det('claudio', id)).status, 404);
    assert.deepEqual((await chamar('claudio', 'GET', '/api/autorizacoes')).corpo.autorizacoes, []);
  } finally { claudio.Ativo = 'true'; }
});

test('valor mudou no OPP entre o pedido e o encaminhamento: não sela com o valor antigo', async () => {
  for (const a of tabelas.Pagamentos_Autorizacoes) if (!a.Cancelada_Em && !a.Encaminhada_Em && !a.Encerrada_Em) a.Cancelada_Em = 'x';
  limparCache();
  const r = await pedir('paulo', 'T4', { confirmaReaparecido: true });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.equal((await chamar('beto', 'POST', `/api/autorizacoes/${r.corpo.id}/decisao`, { decisao: 'Aprovado' })).status, 200);
  const antes = despesas;
  despesas = despesas.map((d) => d.id_conta_pag === 'T4' ? { ...d, valor_pag: '1,00' } : d); limparCache();
  try {
    const e = await chamar('paulo', 'POST', `/api/autorizacoes/${r.corpo.id}/encaminhar`);
    assert.equal(e.status, 409);
    assert.equal(e.corpo.codigo, 'VALOR_MUDOU');
  } finally { despesas = antes; limparCache(); }
});

test('o selo cobre devoluções e aviso; trocar o segredo invalida, e o segredo anterior ainda confere', async () => {
  const a = { ...tabelas.Pagamentos_Autorizacoes.find((x) => x.Encaminhada_Em) };
  const seg = process.env.AUTENTICIDADE_SEGREDO;
  const cod = A.codigoDeAutenticidade(a, seg);
  assert.notEqual(A.codigoDeAutenticidade({ ...a, Devolucoes: '[{"x":1}]' }, seg), cod, 'devoluções entram no selo');
  assert.notEqual(A.codigoDeAutenticidade({ ...a, Aviso: 'outro aviso' }, seg), cod, 'aviso entra no selo');
  assert.equal(A.codigoConfere(a, seg, cod), true);
  assert.equal(A.codigoConfere(a, seg, cod.slice(0, -1) + (cod.endsWith('0') ? '1' : '0')), false);
  assert.equal(A.codigoConfere(a, seg, 'curto'), false, 'tamanho diferente não quebra a comparação');
  // verificar aceita o segredo anterior
  const real = tabelas.Pagamentos_Autorizacoes.find((x) => x.Encaminhada_Em);
  const num = A.numeroDoDocumento(real);
  process.env.AUTENTICIDADE_SEGREDO_ANTERIOR = seg; process.env.AUTENTICIDADE_SEGREDO = 'novo-segredo-de-autenticidade-longo';
  try {
    assert.equal((await chamar('gabriela', 'GET', `/api/autorizacoes/verificar?numero=${num}&codigo=${real.Codigo_Autenticidade}`)).corpo.confere, true, 'documento emitido com o segredo anterior');
  } finally { process.env.AUTENTICIDADE_SEGREDO = seg; delete process.env.AUTENTICIDADE_SEGREDO_ANTERIOR; }
});

test('título que volta cruza lista e autorização: aprovado numa lista aparece na autorização, e a autorização encaminhada marca a lista', async () => {
  for (const a of tabelas.Pagamentos_Autorizacoes) if (!a.Cancelada_Em && !a.Encaminhada_Em && !a.Encerrada_Em) a.Cancelada_Em = 'x';
  for (const l of tabelas.Pagamentos_Listas) if (!l.Cancelada_Em && !l.Encaminhada_Em) l.Cancelada_Em = 'x';
  limparCache();
  // (a) título aprovado numa lista encaminhada
  const lista = { ID: 'LX', Encaminhada_Em: '2026-12-01T12:00:00Z', Cancelada_Em: '' };
  tabelas.Pagamentos_Listas.push(lista);
  tabelas.Pagamentos_Itens.push({ ID: 'IX', ID_Lista: 'LX', ID_Titulo: 'T2', Situacao_Final: 'Aprovado' });
  const r = await pedir('roberta', 'T2');
  assert.equal(r.status, 409);
  assert.equal(r.corpo.codigo, 'REAPARECE', 'o que foi aprovado numa lista também avisa na autorização');
  // (b) autorização encaminhada marca a lista semanal
  const enc = tabelas.Pagamentos_Autorizacoes.find((x) => x.Encaminhada_Em);
  const idTit = enc.ID_Titulo;
  const nova = await chamar('roberta', 'POST', '/api/pagamentos/listas', { de: hoje, ate: em(6), ids: [idTit] });
  assert.equal(nova.status, 409);
  assert.equal(nova.corpo.codigo, 'REAPARECE', 'autorização encaminhada vira marca "já autorizado" na lista');
});

test('até fev/2027 a autorização excepcional vale com qualquer lista aberta; exige categoria e texto; grava o estado da lista; título encaminhado na lista continua barrado', async () => {
  for (const a of tabelas.Pagamentos_Autorizacoes) if (!a.Cancelada_Em && !a.Encaminhada_Em && !a.Encerrada_Em) a.Cancelada_Em = 'x';
  for (const l of tabelas.Pagamentos_Listas) if (!l.Cancelada_Em && !l.Encaminhada_Em) l.Cancelada_Em = 'x';
  limparCache();
  // lista aguardando ciência (antes barrava)
  tabelas.Pagamentos_Listas.push({ ID: 'LA', Criada_Por_Nome: 'Roberta', Ciente_Por: '' });
  tabelas.Pagamentos_Itens.push({ ID: 'IA', ID_Lista: 'LA', ID_Titulo: 'T5', Encaminhado: 'Sim' });
  limparCache();
  const cand = (await chamar('roberta', 'GET', '/api/autorizacoes/candidatos')).corpo;
  assert.equal(cand.listaAberta.liberada, true);
  assert.deepEqual(cand.motivos, A_MOTIVOS);
  assert.equal((await pedir('roberta', 'T3', { categoriaMotivo: 'inventada' })).status, 400, 'categoria fora da lista');
  assert.equal((await pedir('roberta', 'T3', { categoriaMotivo: undefined })).status, 400, 'categoria obrigatória');
  assert.equal((await pedir('roberta', 'T3', { motivo: 'curto' })).status, 400, 'texto livre obrigatório');
  const naLista = await pedir('roberta', 'T5');
  assert.equal(naLista.status, 409);
  assert.equal(naLista.corpo.codigo, 'NA_LISTA', 'o mesmo título não pode estar na lista e na autorização (pagamento em duplicidade)');
  const ok = await pedir('roberta', 'T3');
  assert.equal(ok.status, 201, 'título fora da lista pode ser pedido com a lista na ciência');
  const gravada = tabelas.Pagamentos_Autorizacoes.find((a) => a.ID === ok.corpo.id);
  assert.equal(gravada.Motivo_Categoria, A_MOTIVOS[0]);
  assert.equal(gravada.Lista_No_Pedido, 'Aguardando ciência', 'guarda o estado da lista no pedido para a análise de fevereiro');
  for (const l of tabelas.Pagamentos_Listas) if (!l.Cancelada_Em && !l.Encaminhada_Em) l.Cancelada_Em = 'x';
});

test('lista devolvida: título com autorização já encaminhada ao Financeiro (ainda aberto no OPP) não volta para a lista', async () => {
  for (const l of tabelas.Pagamentos_Listas) if (!l.Cancelada_Em && !l.Encaminhada_Em) l.Cancelada_Em = 'x';
  tabelas.Pagamentos_Autorizacoes.push({ ID: 'AENC', ID_Titulo: 'T4', Encaminhada_Em: '2026-12-09T10:00:00Z' });
  tabelas.Pagamentos_Listas.push({ ID: 'LB', Criada_Por_ID: 'roberta', Criada_Por_Nome: 'Roberta', Ajustes: JSON.stringify([{ por: 'Paulo', em: '2026-12-09T12:00:00Z', motivo: 'ajustar' }]) });
  tabelas.Pagamentos_Itens.push({ ID: 'IB', ID_Lista: 'LB', ID_Titulo: 'T4', Encaminhado: 'Nao' });
  limparCache();
  const r = await chamar('roberta', 'POST', '/api/pagamentos/listas/LB/ajustar', { incluir: ['IB'] });
  assert.equal(r.status, 409);
  assert.equal(r.corpo.codigo, 'EM_AUTORIZACAO');
  for (const l of tabelas.Pagamentos_Listas) if (!l.Cancelada_Em && !l.Encaminhada_Em) l.Cancelada_Em = 'x';
});
