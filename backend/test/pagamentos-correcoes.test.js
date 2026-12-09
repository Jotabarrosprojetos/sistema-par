// Correções da revisão independente do dashboard e dos pagamentos (02/12/2026): corrida de votos, quórum fixo na ciência,
// excepcional sem passar por cima do colega, corte da API do OPP, título estornado, alertas sem o Admin de TI e criação da lista
// em ordem segura. Por chamada HTTP real, com banco em memória (com atrasos que forçam a corrida) e OPP falso. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');
const R = require('../src/utils/reuniaoDiretoria');
const S = require('../src/services/reuniaoDiretoriaService');

const hoje = S.hojeFortaleza();
const em = (n) => R.somaDias(hoje, n);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

const tabelas = {
  USER: [
    { ID: 'paulo', Nome: 'Paulo', Perfil: 'Diretoria', Ativo: 'true', Pode_Encaminhar_Pagamentos: 'true' },
    { ID: 'beto', Nome: 'Beto', Perfil: 'Diretoria', Ativo: 'true', Aprova_Pagamentos: 'true' },
    { ID: 'claudio', Nome: 'Cláudio', Perfil: 'Diretoria', Ativo: 'true', Aprova_Pagamentos: 'true' },
    { ID: 'marta', Nome: 'Marta', Perfil: 'Diretoria', Ativo: 'true' }, // diretora que ganha a marca depois da ciência
    { ID: 'roberta', Nome: 'Roberta', Perfil: 'Financeiro', Ativo: 'true', Pode_Encaminhar_Pagamentos: 'true' },
    { ID: 'ti', Nome: 'TI', Perfil: 'Admin', Ativo: 'true' },
    { ID: 'fantasma', Nome: 'Desativado', Perfil: 'Diretoria', Ativo: 'false' },
  ],
  Pagamentos_Listas: [], Pagamentos_Itens: [], Pagamentos_Votos: [],
  Alertas: [{ ID: 'a1', Tipo_Alerta: 'PAGAMENTO_EXCEPCIONAL', Mensagem: 'dado de negócio', Setor_Destino: 'Diretoria', Status: 'ativo', Nivel: 'warning', Data_Geracao: new Date().toISOString() }, { ID: 'a2', Tipo_Alerta: 'X', Mensagem: 'só TI', Setor_Destino: 'Admin', Status: 'ativo', Nivel: 'info', Data_Geracao: new Date().toISOString() }],
};
const ordemGravacao = []; const auditorias = []; const alertasCriados = [];
let atrasoDb = 0;
const bancoFalso = new Proxy({
  async readSheet(t) { if (atrasoDb) await espera(Math.random() * atrasoDb); return (tabelas[t] || []).map((l) => ({ ...l })); },
  async findOne(t, pred) { if (atrasoDb) await espera(Math.random() * atrasoDb); const l = (tabelas[t] || []).find(pred); return l ? { ...l } : null; },
  async insertRow(t, d) { if (atrasoDb) await espera(Math.random() * atrasoDb); (tabelas[t] = tabelas[t] || []).push({ ...d }); ordemGravacao.push(t); return d; },
  async updateRowById(t, campo, id, d) { const i = tabelas[t].findIndex((l) => String(l[campo]) === String(id)); tabelas[t][i] = { ...tabelas[t][i], ...d }; return true; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
let despesas = [];
let chamadasOpp = 0;
const mk = (n, extra) => Array.from({ length: n }, (_, i) => ({ id_conta_pag: 'T' + (i + 1), vencimento_pag: em((i % 5) + 1), nome_fornecedor: 'F' + (i + 1), valor_pag: '1.000,00', liquidado_pag: 'Nao', nome_conta: 'C' + (i + 1), observacoes_pag: '', lixeira: 'Nao', ...(extra || {}) }));
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/oppService.js', { listarDespesas: async () => { chamadasOpp++; return despesas; }, listarReceitas: async () => [] });
injetar('src/services/medicoesService.js', { calcularMedicoesComOPP: async () => [] });
injetar('src/services/alertService.js', { createAlert: async (a) => { alertasCriados.push(a); }, checkAllAlerts: async () => {} });
injetar('src/middleware/audit.js', { auditMiddleware: () => (q, s, n) => n(), registrarRecusa: () => (q, s, n) => n(), registrarAuditoria: async (a) => { auditorias.push(a); } });

const app = express();
app.use(express.json());
app.use('/api/pagamentos', require('../src/routes/pagamentos'));
app.use('/api/diretoria', require('../src/routes/diretoria'));
app.use('/api/auth', require('../src/routes/auth'));
app.use('/api/alertas', require('../src/routes/alertas'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

async function chamar(quem, metodo, caminho, corpo) {
  const u = tabelas.USER.find((x) => x.ID === quem);
  const token = jwt.sign({ id: u.ID, nome: u.Nome, email: u.ID + '@x', perfil: u.Perfil, perfilCadastro: u.Perfil }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + caminho, { method: metodo, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: corpo ? JSON.stringify(corpo) : undefined });
  let j = {}; try { j = await r.json(); } catch { j = {}; }
  return { status: r.status, corpo: j };
}
const periodo = { de: hoje, ate: em(6) };
// Só pode haver uma lista aberta por vez (Beto, 02/12/2026): cada teste libera as anteriores antes de abrir a sua.
function liberar() { for (const l of tabelas.Pagamentos_Listas) if (!l.Cancelada_Em && !l.Encaminhada_Em) l.Cancelada_Em = 'teste'; }
async function novaLista(ids, quem = 'paulo') {
  liberar();
  S.limparCache();
  const r = await chamar(quem, 'POST', '/api/pagamentos/listas', { ...periodo, ids });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  return r.corpo.id;
}
const detalhe = async (quem, id) => (await chamar(quem, 'GET', `/api/pagamentos/listas/${id}`)).corpo;

test('a lista é gravada em ordem segura (itens primeiro, a lista por último) e nasce de uma leitura nova do OPP', async () => {
  despesas = mk(3); ordemGravacao.length = 0;
  const antes = chamadasOpp;
  await novaLista(['T1', 'T2']);
  assert.ok(chamadasOpp > antes, 'leu o OPP de novo na criação, sem usar o cache');
  const ultimaDaLista = ordemGravacao.lastIndexOf('Pagamentos_Listas');
  assert.ok(ordemGravacao.lastIndexOf('Pagamentos_Itens') < ultimaDaLista, 'a lista só é gravada depois de todos os itens');
  const lista = tabelas.Pagamentos_Listas[0];
  assert.ok(lista.Opp_Lido_Em, 'a lista guarda a hora da leitura do OPP');
});

test('CORRIDA: dois aprovadores votando ao mesmo tempo nos mesmos itens não perdem nenhum voto', async () => {
  despesas = mk(11);
  const id = await novaLista(Array.from({ length: 11 }, (_, i) => 'T' + (i + 1)));
  atrasoDb = 12;
  try {
    const d0 = await detalhe('beto', id);
    const votos = d0.itens.map((i) => ({ idItem: i.id, decisao: 'Aprovado' }));
    const [a, b] = await Promise.all([chamar('beto', 'POST', `/api/pagamentos/listas/${id}/votos`, { votos }), chamar('claudio', 'POST', `/api/pagamentos/listas/${id}/votos`, { votos })]);
    assert.equal(a.status, 200); assert.equal(b.status, 200);
  } finally { atrasoDb = 0; }
  const d = await detalhe('beto', id);
  assert.equal(d.itens.length, 11);
  assert.ok(d.itens.every((i) => i.votos.length === 2), 'os 11 itens têm os 2 votos');
  assert.ok(d.itens.every((i) => i.situacao === 'Aprovado'), 'e todos aprovados');
});

test('QUÓRUM FIXO: desativar um aprovador depois da ciência não aprova o que só o outro votou; quem ganhou a marca depois não vota', async () => {
  despesas = mk(2);
  const id = await novaLista(['T1', 'T2']);
  const d0 = await detalhe('beto', id);
  assert.equal(d0.aprovadoresNecessarios, 2);
  assert.deepEqual([...d0.aprovadoresIds].sort(), ['beto', 'claudio']);
  const claudio = tabelas.USER.find((u) => u.ID === 'claudio');
  claudio.Ativo = 'false';
  try {
    await chamar('beto', 'POST', `/api/pagamentos/listas/${id}/votos`, { votos: d0.itens.map((i) => ({ idItem: i.id, decisao: 'Aprovado' })) });
    const desativado = await chamar('claudio', 'POST', `/api/pagamentos/listas/${id}/votos`, { votos: [{ idItem: d0.itens[0].id, decisao: 'Aprovado' }] });
    assert.ok([403, 404].includes(desativado.status), 'conta desativada não vota (nem enxerga a lista): ' + desativado.status);
    const d1 = await detalhe('beto', id);
    assert.ok(d1.itens.every((i) => i.situacao === 'Pendente'), 'continua exigindo os dois, como na ciência');
    assert.equal(d1.aprovadoresNecessarios, 2);
  } finally { claudio.Ativo = 'true'; }
  const marta = tabelas.USER.find((u) => u.ID === 'marta');
  marta.Aprova_Pagamentos = 'true';
  try {
    assert.equal((await chamar('marta', 'POST', `/api/pagamentos/listas/${id}/votos`, { votos: [{ idItem: d0.itens[0].id, decisao: 'Aprovado' }] })).status, 403, 'não estava no retrato da ciência');
  } finally { delete marta.Aprova_Pagamentos; }
});

test('ninguém liga a própria marca de aprovador; outro diretor liga', async () => {
  assert.equal((await chamar('beto', 'PUT', '/api/auth/usuarios/beto/pagamentos', { aprova: false })).status, 403);
  assert.equal((await chamar('marta', 'PUT', '/api/auth/usuarios/marta/pagamentos', { aprova: true })).status, 403);
  assert.equal((await chamar('paulo', 'PUT', '/api/auth/usuarios/marta/pagamentos', { aprova: true })).status, 200);
  await chamar('paulo', 'PUT', '/api/auth/usuarios/marta/pagamentos', { aprova: false });
  assert.equal((await chamar('beto', 'PUT', '/api/auth/usuarios/paulo/pagamentos', { encaminha: true })).status, 200, 'a própria marca de encaminhar não tem essa trava; só a de aprovar');
});

test('título estornado não é conta em aberto; "Cancelada" segue em aberto como no código antigo', () => {
  const t = [R.normalizarTitulo({ id_conta_pag: '1', vencimento_pag: em(1), valor_pag: '100,00', liquidado_pag: 'Nao', situacao: 'Conta estornada.', lixeira: 'Nao' }, 'pagar'), R.normalizarTitulo({ id_conta_pag: '2', vencimento_pag: em(1), valor_pag: '100,00', liquidado_pag: 'Nao', situacao: 'Cancelada', lixeira: 'Nao' }, 'pagar'), R.normalizarTitulo({ id_conta_pag: '3', vencimento_pag: em(1), valor_pag: '100,00', liquidado_pag: 'Nao', situacao: 'Aberto', lixeira: 'Nao' }, 'pagar')];
  assert.deepEqual(R.emAberto(t).map((x) => x.id), ['2', '3']);
});

test('CORTE DA API: com 5.250 registros o painel avisa e a lista não é montada', async () => {
  despesas = mk(S.LIMITE_LEITURA_OPP);
  liberar();
  S.limparCache();
  const painel = (await chamar('beto', 'GET', '/api/diretoria/reuniao?atualizar=1')).corpo;
  assert.ok(painel.avisos.some((a) => /limite de registros/.test(a)), 'o painel avisa do corte');
  S.limparCache();
  const r = await chamar('paulo', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['T1'] });
  assert.equal(r.status, 409);
  assert.match(r.corpo.error, /limite de registros/);
  despesas = mk(3); S.limparCache();
});

test('painel e saldos: usuário desativado não lê, mesmo com token válido', async () => {
  S.limparCache();
  assert.equal((await chamar('fantasma', 'GET', '/api/diretoria/reuniao')).status, 403);
  assert.equal((await chamar('beto', 'GET', '/api/diretoria/reuniao?atualizar=1')).status, 200);
});

test('alertas: o Admin de TI não lê os alertas de negócio; a Diretoria lê todos', async () => {
  const ti = (await chamar('ti', 'GET', '/api/alertas')).corpo;
  assert.deepEqual(ti.map((a) => a.ID), ['a2'], 'só o que é do setor Admin');
  const dir = (await chamar('beto', 'GET', '/api/alertas')).corpo;
  assert.deepEqual(dir.map((a) => a.ID).sort(), ['a1', 'a2']);
});

// ── segunda revisão (02/12/2026) ──────────────────────────────────────────────
test('sem dois aprovadores ativos não se monta nem se dá ciência a lista (evita quórum de um ou de ninguém)', async () => {
  despesas = mk(2);
  liberar();
  const claudio = tabelas.USER.find((u) => u.ID === 'claudio');
  const marcaAntes = claudio.Aprova_Pagamentos;
  claudio.Aprova_Pagamentos = 'false';
  try {
    S.limparCache();
    const antes = tabelas.Pagamentos_Listas.length; const itensAntes = tabelas.Pagamentos_Itens.length;
    const direta = await chamar('paulo', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['T1'] });
    assert.equal(direta.status, 409);
    assert.match(direta.corpo.error, /pelo menos dois diretores/);
    assert.equal(tabelas.Pagamentos_Listas.length, antes, 'nada gravado');
    assert.equal(tabelas.Pagamentos_Itens.length, itensAntes, 'nem itens órfãos');
    S.limparCache();
    const daRoberta = await chamar('roberta', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['T1'] });
    assert.equal(daRoberta.status, 201, 'a Roberta pode encaminhar: o retrato só é tirado na ciência');
    assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${daRoberta.corpo.id}/ciencia`)).status, 409, 'a ciência também exige dois aprovadores');
    claudio.Aprova_Pagamentos = marcaAntes;
    assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${daRoberta.corpo.id}/ciencia`)).status, 200, 'com as duas marcas ligadas, segue');
  } finally { claudio.Aprova_Pagamentos = marcaAntes; }
});

test('mudar a marca de aprovador de alguém avisa a Diretoria na central de alertas', async () => {
  alertasCriados.length = 0;
  assert.equal((await chamar('paulo', 'PUT', '/api/auth/usuarios/marta/pagamentos', { aprova: true })).status, 200);
  const a = alertasCriados.find((x) => x.tipo === 'MARCA_APROVADOR');
  assert.ok(a);
  assert.match(a.mensagem, /Paulo ligou a marca de aprovador de pagamentos de Marta/);
  alertasCriados.length = 0;
  await chamar('paulo', 'PUT', '/api/auth/usuarios/marta/pagamentos', { aprova: true });
  assert.equal(alertasCriados.length, 0, 'sem mudança, sem aviso');
  await chamar('paulo', 'PUT', '/api/auth/usuarios/marta/pagamentos', { aprova: false });
  assert.match(alertasCriados[0].mensagem, /desligou/);
});

// Desde 05/12/2026 o "limpar" é por pessoa: tira só da lista de quem pediu e não apaga nem resolve nada,
// então o Admin de TI ou o Financeiro limparem a própria lista não escondem o aviso da excepcional do outro diretor.
test('Limpar tudo da minha lista: qualquer perfil pode, porque só mexe na lista de quem pediu', async () => {
  assert.equal((await chamar('ti', 'POST', '/api/alertas/limpar')).status, 200);
  assert.equal((await chamar('roberta', 'POST', '/api/alertas/limpar')).status, 200);
  assert.equal((await chamar('beto', 'POST', '/api/alertas/limpar')).status, 200);
});

test('autorização excepcional liberada só com a lista devolvida para ajuste e até a data limite (09/12/2026)', () => {
  const P = require('../src/utils/pagamentos');
  const devolvida = { Ajustes: JSON.stringify([{ por: 'Paulo', em: 'x', motivo: 'ajuste' }]) }; // sem ciência, ajuste aberto
  const naCiencia = {};
  const naDecisao = { Ciente_Por: 'Paulo' };
  assert.equal(P.statusLista(devolvida), P.STATUS.AJUSTE);
  assert.equal(P.autorizacaoLiberadaComLista(devolvida, '2026-12-10', {}), true);
  assert.equal(P.autorizacaoLiberadaComLista(naCiencia, '2026-12-10', {}), false);
  assert.equal(P.autorizacaoLiberadaComLista(naDecisao, '2026-12-10', {}), false);
  assert.equal(P.autorizacaoLiberadaComLista(devolvida, '2026-12-31', {}), true);
  assert.equal(P.autorizacaoLiberadaComLista(devolvida, '2027-01-01', {}), false, 'em janeiro volta a regra atual');
  assert.equal(P.autorizacaoLiberadaComLista(devolvida, '2027-01-10', { AUTORIZACAO_EM_AJUSTE_ATE: '2027-01-31' }), true);
  assert.equal(P.autorizacaoLiberadaComLista(null, '2026-12-10', {}), false);
});
