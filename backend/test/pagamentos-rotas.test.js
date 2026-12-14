// Aprovação de pagamentos da diretoria por chamada HTTP real, com banco em memória, OPP e alertas falsos (Beto, 01/12/2026). node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');
const R = require('../src/utils/reuniaoDiretoria');
const { hojeFortaleza } = require('../src/services/reuniaoDiretoriaService');

const hoje = hojeFortaleza();
const em = (n) => R.somaDias(hoje, n);

// ── banco em memória ──────────────────────────────────────────────────────────
const tabelas = {
  USER: [
    { ID: 'paulo', Nome: 'Paulo', Email: 'paulo@x', Perfil: 'Diretoria', Ativo: 'true', Pode_Encaminhar_Pagamentos: 'true' },
    { ID: 'beto', Nome: 'Beto', Email: 'beto@x', Perfil: 'Diretoria', Ativo: 'true', Aprova_Pagamentos: 'true' },
    { ID: 'claudio', Nome: 'Cláudio', Email: 'claudio@x', Perfil: 'Diretoria', Ativo: 'true', Aprova_Pagamentos: 'true' },
    { ID: 'roberta', Nome: 'Roberta', Email: 'roberta@x', Perfil: 'Financeiro', Ativo: 'true', Pode_Encaminhar_Pagamentos: 'true' },
    { ID: 'gabriela', Nome: 'Gabriela', Email: 'gabriela@x', Perfil: 'Financeiro', Ativo: 'true' },
    { ID: 'ricardo', Nome: 'Ricardo', Email: 'ricardo@x', Perfil: 'Comercial', Ativo: 'true' },
    { ID: 'ti', Nome: 'TI', Email: 'ti@x', Perfil: 'Admin', Ativo: 'true' },
    { ID: 'po', Nome: 'PO', Email: 'po@x', Perfil: 'PO', Ativo: 'true' },
  ],
  Pagamentos_Listas: [], Pagamentos_Itens: [],
  Projetos_Contratos: [{ ID_Projeto: 'P1', Centro_Custo_OPP: 'OBRA ESCOLA X', Cliente: 'Prefeitura A', Setor: 'Arquitetura' }],
};
const auditorias = []; const alertas = [];
const bancoFalso = new Proxy({
  async readSheet(t) { return (tabelas[t] || []).map((l) => ({ ...l })); },
  async findOne(t, pred) { const l = (tabelas[t] || []).find(pred); return l ? { ...l } : null; },
  async insertRow(t, d) { (tabelas[t] = tabelas[t] || []).push({ ...d }); return d; },
  async updateRowById(t, campo, id, d) { const i = tabelas[t].findIndex((l) => String(l[campo]) === String(id)); tabelas[t][i] = { ...tabelas[t][i], ...d }; return true; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
const despesas = Array.from({ length: 10 }, (_, i) => ({
  id_conta_pag: 'T' + (i + 1), vencimento_pag: em((i % 5) + 1), nome_fornecedor: 'FORNECEDOR ' + (i + 1), valor_pag: String((i + 1) * 1000) + ',00',
  liquidado_pag: 'Nao', nome_conta: 'Conta ' + (i + 1), observacoes_pag: 'Ordem nro. ' + (i + 1), lixeira: 'Nao',
}));
despesas.push({ id_conta_pag: 'ATR', vencimento_pag: em(-5), nome_fornecedor: 'ATRASADO', valor_pag: '700,00', liquidado_pag: 'Nao', nome_conta: 'Atrasada', lixeira: 'Nao' });
injetar('src/services/googleSheetsService.js', bancoFalso);
let saldoFalsoReais = null; // null = leitura do saldo falha (OPP fora); número = saldo único que conta
injetar('src/services/oppService.js', { listarDespesas: async () => despesas, listarReceitas: async () => [], oppRequest: async (m, caminho) => { if (saldoFalsoReais === null) throw new Error('OPP fora'); return String(caminho).includes('offset=0') ? { data: [{ id_banco_cad: 'B1', nome_banco_cad: 'Itaú Conta', saldo: String(saldoFalsoReais) }] } : { data: [] }; } });
injetar('src/services/medicoesService.js', { calcularMedicoesComOPP: async () => [] });
const encerrados = [];
injetar('src/services/alertService.js', { createAlert: async (a) => { alertas.push(a); }, checkAllAlerts: async () => {}, encerrarAvisos: async (r) => { encerrados.push(r); } });
injetar('src/middleware/audit.js', { auditMiddleware: () => (q, s, n) => n(), registrarRecusa: () => (q, s, n) => n(), registrarAuditoria: async (a) => { auditorias.push(a); } });

const app = express();
app.use(express.json());
app.use('/api/pagamentos', require('../src/routes/pagamentos'));
app.use('/api/auth', require('../src/routes/auth'));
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
const idsTitulos = (n) => Array.from({ length: n }, (_, i) => 'T' + (i + 1));
const P_aberta = (l) => !l.Cancelada_Em && !l.Encaminhada_Em;
const limparCacheSePossivel = () => require('../src/services/reuniaoDiretoriaService').limparCache();
const periodo = { de: hoje, ate: em(6) };

test('permissões: Paulo e Roberta encaminham; Beto e Cláudio aprovam; Paulo dá a ciência; Gabriela, TI e PO nada', async () => {
  const esperado = { paulo: [true, false, true], roberta: [true, false, false], beto: [false, true, false], claudio: [false, true, false], gabriela: [false, false, false], ricardo: [false, false, false], ti: [false, false, false], po: [false, false, false] };
  for (const [quem, [enc, apr, ciencia]] of Object.entries(esperado)) {
    const r = await chamar(quem, 'GET', '/api/pagamentos/permissoes');
    assert.deepEqual([r.corpo.encaminha, r.corpo.aprova, r.corpo.daCiencia], [enc, apr, ciencia], quem);
  }
});

test('candidatos: só quem encaminha (Gabriela, Beto e TI não)', async () => {
  for (const q of ['gabriela', 'beto', 'ti', 'po', 'ricardo']) assert.equal((await chamar(q, 'GET', '/api/pagamentos/candidatos')).status, 403, q);
  const r = await chamar('roberta', 'GET', '/api/pagamentos/candidatos');
  assert.equal(r.status, 200);
  assert.equal(r.corpo.pagar.totais.qtdNoPeriodo, 10);
  assert.equal(r.corpo.pagar.totais.qtdAtrasadas, 1);
});

let listaDaRoberta;
test('devolver para ajuste: o Paulo devolve à Roberta antes da Diretoria; ela retira um item e reenvia; ninguém mais mexe', async () => {
  const criada = await chamar('roberta', 'POST', '/api/pagamentos/listas', { ...periodo, ids: idsTitulos(3) });
  assert.equal(criada.status, 201);
  const idL = criada.corpo.id;
  const itens = (await chamar('paulo', 'GET', `/api/pagamentos/listas/${idL}`)).corpo.itens.filter((i) => i.encaminhado);
  assert.equal(itens.length, 3);
  // quem não é o Paulo não devolve; motivo curto não vale; ainda não há ajuste aberto para a Roberta mexer
  assert.equal((await chamar('roberta', 'POST', `/api/pagamentos/listas/${idL}/devolver-ajuste`, { motivo: 'retire o item três por favor' })).status, 403);
  assert.equal((await chamar('beto', 'POST', `/api/pagamentos/listas/${idL}/devolver-ajuste`, { motivo: 'retire o item três por favor' })).status, 403, 'o Beto vê a lista na fase de ciência, mas não devolve nem dá ciência');
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/devolver-ajuste`, { motivo: 'curto' })).status, 400);
  assert.equal((await chamar('roberta', 'POST', `/api/pagamentos/listas/${idL}/ajustar`, { retirar: [itens[0].id] })).status, 409);
  const antesAlertas = alertas.length;
  const dev = await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/devolver-ajuste`, { motivo: 'retire o terceiro, não é desta semana', itens: [{ idItem: itens[2].id, texto: 'não é desta semana' }] });
  assert.equal(dev.status, 200);
  assert.ok(alertas.slice(antesAlertas).some((a) => a.tipo === 'PAGAMENTOS_AJUSTE' && a.setorDestino[0] === 'Financeiro' && a.usuariosDestino[0] === 'roberta'), 'o aviso vai a quem montou a lista (a Roberta)');
  const d = (await chamar('roberta', 'GET', `/api/pagamentos/listas/${idL}`)).corpo;
  assert.equal(d.status, 'Devolvida para ajuste');
  assert.equal(d.ajustes.length, 1);
  // devolvida: o Paulo não dá a ciência, o Beto continua sem ver, a Roberta (e só ela) ajusta
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/ciencia`)).status, 409);
  assert.equal((await chamar('beto', 'GET', `/api/pagamentos/listas/${idL}`)).status, 404);
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/ajustar`, { retirar: [itens[2].id] })).status, 403);
  assert.equal((await chamar('roberta', 'POST', `/api/pagamentos/listas/${idL}/ajustar`, { retirar: ['NAO-EXISTE'] })).status, 400);
  assert.equal((await chamar('roberta', 'POST', `/api/pagamentos/listas/${idL}/ajustar`, { retirar: [itens[2].id] })).status, 200);
  assert.equal((await chamar('roberta', 'GET', `/api/pagamentos/listas/${idL}`)).corpo.itens.filter((i) => i.encaminhado).length, 2);
  // reenvio: só a Roberta; volta a "Aguardando ciência"
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/reenviar`)).status, 403);
  assert.equal((await chamar('roberta', 'POST', `/api/pagamentos/listas/${idL}/reenviar`)).status, 200);
  const volta = (await chamar('paulo', 'GET', `/api/pagamentos/listas/${idL}`)).corpo;
  assert.equal(volta.status, 'Aguardando ciência');
  assert.equal(volta.ajustes[0].reenviadoPor, 'Roberta');
  assert.equal((await chamar('roberta', 'POST', `/api/pagamentos/listas/${idL}/ajustar`, { retirar: [itens[1].id] })).status, 409, 'fora do ajuste ninguém edita');
  assert.ok(auditorias.some((x) => x.acao === 'DEVOLVIDA_PARA_AJUSTE') && auditorias.some((x) => x.acao === 'AJUSTE_DE_ITENS') && auditorias.some((x) => x.acao === 'REENVIADA_APOS_AJUSTE'));
  // limpa: cancela para liberar a lista do teste seguinte
  assert.equal((await chamar('roberta', 'POST', `/api/pagamentos/listas/${idL}/cancelar`, { motivo: 'fim do teste de ajuste' })).status, 200);
});

test('criar lista: a Roberta encaminha 8 de 10; o Beto vê só para ler na fase de ciência; os 2 que ficaram fora aparecem à parte', async () => {
  assert.equal((await chamar('gabriela', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['T1'] })).status, 403);
  assert.equal((await chamar('roberta', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['NAO-EXISTE'] })).status, 409);
  const criada = await chamar('roberta', 'POST', '/api/pagamentos/listas', { ...periodo, ids: idsTitulos(8), observacao: 'pagar o que dá' });
  assert.equal(criada.status, 201);
  assert.equal(criada.corpo.status, 'Aguardando ciência');
  listaDaRoberta = criada.corpo.id;
  assert.ok(alertas.some((a) => a.tipo === 'PAGAMENTOS_CIENCIA' && a.usuariosDestino.join() === 'paulo' && String(a.referencia).startsWith('lista:')), 'avisa só quem dá a ciência que há lista esperando');
  // o Beto vê só para ler (10/12/2026): não dá ciência, não vota
  assert.equal((await chamar('beto', 'GET', `/api/pagamentos/listas/${listaDaRoberta}`)).status, 200);
  assert.equal((await chamar('beto', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/ciencia`)).status, 403, 'ver não é dar ciência');
  // a Roberta não dá a ciência de si mesma; o Paulo vê e dá
  assert.equal((await chamar('roberta', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/ciencia`)).status, 403);
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/votos`, { votos: [] })).status, 403, 'o Paulo não aprova');
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/ciencia`)).status, 200);
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/ciencia`)).status, 409, 'só uma ciência');
  const d = await chamar('beto', 'GET', `/api/pagamentos/listas/${listaDaRoberta}`);
  assert.equal(d.status, 200);
  assert.equal(d.corpo.status, 'Aguardando decisão');
  assert.equal(d.corpo.cientePor, 'Paulo');
  assert.equal(d.corpo.itens.filter((i) => i.encaminhado).length, 8);
  assert.deepEqual(d.corpo.itens.filter((i) => !i.encaminhado).map((i) => i.idTitulo).sort(), ['ATR', 'T10', 'T9'], 'os 2 deixados de fora e o atrasado');
  assert.equal(d.corpo.aprovadoresNecessarios, 2);
  assert.equal((await chamar('gabriela', 'GET', `/api/pagamentos/listas/${listaDaRoberta}`)).status, 404, 'quem não tem relação com a lista não vê');
});

test('conferência automática: quem vê a lista vê a conferência de cada item (só leitura); quem não vê leva 404', async () => {
  const c = await chamar('beto', 'GET', `/api/pagamentos/listas/${listaDaRoberta}/conferencia`);
  assert.equal(c.status, 200);
  const ids = Object.keys(c.corpo.itens);
  assert.equal(ids.length, 11, 'um resultado por item da lista (8 encaminhados, 2 de fora e o atrasado)');
  assert.equal(Object.values(c.corpo.itens).filter((x) => x.situacao === 'DIVERGE').length, 10, 'as observações "Ordem nro. N" dão a ordem de compra, que não tem contrato no Par');
  assert.equal(c.corpo.totais.semOC, 1, 'só o atrasado não cita ordem de compra');
  assert.equal(c.corpo.totais.diverge, 10);
  assert.equal((await chamar('gabriela', 'GET', `/api/pagamentos/listas/${listaDaRoberta}/conferencia`)).status, 404);
  assert.equal((await chamar('ti', 'GET', `/api/pagamentos/listas/${listaDaRoberta}/conferencia`)).status, 404);
});

test('lista única: com uma lista aberta ninguém abre outra (vale a primeira); cancelar libera', async () => {
  const outra = await chamar('paulo', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['T9'] });
  assert.equal(outra.status, 409);
  assert.equal(outra.corpo.codigo, 'LISTA_ABERTA');
  assert.equal(outra.corpo.idListaAberta, listaDaRoberta);
  assert.equal((await chamar('roberta', 'GET', '/api/pagamentos/candidatos')).corpo.listaAberta.id, listaDaRoberta, 'a tela de encaminhar avisa qual lista está aberta');
  assert.equal((await chamar('gabriela', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/cancelar`, { motivo: 'não posso cancelar' })).status, 404);
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/cancelar`, { motivo: 'curto' })).status, 400);
  // cancela a lista e abre outra: fluxo normal quando algo foi montado errado
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/cancelar`, { motivo: 'montada com o período errado' })).status, 200);
  assert.equal(tabelas.Pagamentos_Listas.find((l) => l.ID === listaDaRoberta).Cancelada_Motivo, 'montada com o período errado');
  const nova = await chamar('paulo', 'POST', '/api/pagamentos/listas', { ...periodo, ids: idsTitulos(8) });
  assert.equal(nova.status, 201, JSON.stringify(nova.corpo));
  listaDaRoberta = nova.corpo.id; // seguimos com a nova, que o Paulo criou (nasce com a ciência dele)
});

test('decisão item a item: adiar exige motivo; concluir exige voto em tudo; os dois concluem e a lista vai para a validação do Paulo', async () => {
  const d0 = (await chamar('beto', 'GET', `/api/pagamentos/listas/${listaDaRoberta}`)).corpo;
  assert.equal(d0.status, 'Aguardando decisão');
  const id = (t) => d0.itens.find((i) => i.idTitulo === t).id;
  const todos = d0.itens.map((i) => i.id);
  assert.equal((await chamar('beto', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/votos`, { votos: [{ idItem: id('T7'), decisao: 'Adiado' }] })).corpo.codigo, 'MOTIVO_OBRIGATORIO', 'adiar sem motivo');
  assert.equal((await chamar('beto', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/votos`, { votos: todos.map((idItem) => ({ idItem, decisao: 'Aprovado' })) })).status, 200);
  // o Cláudio vota só em parte: não consegue concluir
  const parte = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T9'].map((t) => ({ idItem: id(t), decisao: 'Aprovado' }));
  assert.equal((await chamar('claudio', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/votos`, { votos: parte })).status, 200);
  const falta = await chamar('claudio', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/concluir`);
  assert.equal(falta.status, 409);
  assert.equal(falta.corpo.codigo, 'FALTAM_VOTOS');
  // só o que foi encaminhado exige voto (10/12/2026): o resto, sem voto, fica adiado sem pedir decisão
  const idsParte = new Set(parte.map((v) => v.idItem));
  const faltamEnc = d0.itens.filter((i) => i.encaminhado && !idsParte.has(i.id));
  assert.equal(falta.corpo.faltam.length, faltamEnc.length);
  assert.ok(faltamEnc.length > 0 && faltamEnc.length < d0.itens.length - parte.length + 1);
  const resto = ['T7', 'T8', 'T10', 'ATR'].map((t) => ({ idItem: id(t), decisao: 'Adiado', motivo: t === 'T7' ? 'não reconheço esta dívida' : 'pagar na semana que vem' }));
  assert.equal((await chamar('claudio', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/votos`, { votos: resto })).status, 200);
  const d1 = (await chamar('beto', 'GET', `/api/pagamentos/listas/${listaDaRoberta}`)).corpo;
  const sit = Object.fromEntries(d1.itens.map((i) => [i.idTitulo, i.situacao]));
  assert.deepEqual([sit.T1, sit.T6, sit.T7, sit.T8, sit.T9, sit.T10, sit.ATR], ['Aprovado', 'Aprovado', 'Adiado', 'Adiado', 'Aprovado', 'Adiado', 'Adiado']);
  assert.equal(d1.itens.find((i) => i.idTitulo === 'T7').divergencia, true, 'o Beto aprovou e o Cláudio adiou: divergência visível');
  assert.equal(d1.itens.find((i) => i.idTitulo === 'T1').divergencia, false);
  assert.equal(d1.itens.find((i) => i.idTitulo === 'T7').votos.find((v) => v.por === 'Cláudio').motivo, 'não reconheço esta dívida');
  assert.equal(d1.totais.divergencias, 4);
  // Beto conclui; a lista ainda espera o Cláudio; depois que ele conclui, vai para a validação
  assert.equal((await chamar('beto', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/concluir`)).corpo.todosConcluiram, false);
  assert.equal((await chamar('beto', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/concluir`)).status, 409, 'só uma vez');
  assert.equal((await chamar('beto', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/votos`, { votos: [{ idItem: id('T1'), decisao: 'Adiado', motivo: 'mudei de ideia' }] })).status, 409, 'quem concluiu não vota até a devolução');
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/encaminhar`)).status, 409, 'o Paulo só valida depois que os dois concluírem');
  assert.equal((await chamar('claudio', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/concluir`)).corpo.todosConcluiram, true);
  const val = (await chamar('paulo', 'GET', `/api/pagamentos/listas/${listaDaRoberta}`)).corpo;
  assert.equal(val.status, 'Aguardando validação');
  assert.deepEqual(val.concluidos.map((c) => c.por).sort(), ['Beto', 'Cláudio']);
  assert.equal((await chamar('beto', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/encaminhar`)).status, 403, 'quem aprova não valida');
  assert.equal((await chamar('gabriela', 'GET', `/api/pagamentos/listas/${listaDaRoberta}`)).status, 404, 'o Financeiro ainda não vê');
});

test('o Paulo devolve com justificativa (pedido de reavaliação); os dois decidem de novo; ele encaminha ao Financeiro e a lista fica imutável', async () => {
  const d = (await chamar('paulo', 'GET', `/api/pagamentos/listas/${listaDaRoberta}`)).corpo;
  const t7 = d.itens.find((i) => i.idTitulo === 'T7').id;
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/devolver`, { justificativa: 'curta', itens: [] })).status, 400);
  assert.equal((await chamar('beto', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/devolver`, { justificativa: 'quem aprova não devolve a própria lista' })).status, 403);
  alertas.length = 0;
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/devolver`, { justificativa: 'O pagamento ao fornecedor 7 é o do contrato assinado; precisa sair esta semana.', itens: [{ idItem: t7, texto: 'Referente ao contrato assinado em novembro; vence amanhã.' }, { idItem: 'inexistente', texto: 'ignorado' }] })).status, 200);
  assert.ok(alertas.some((a) => a.tipo === 'PAGAMENTOS_REAVALIACAO'), 'avisa a Diretoria do pedido de reavaliação');
  const volta = (await chamar('claudio', 'GET', `/api/pagamentos/listas/${listaDaRoberta}`)).corpo;
  assert.equal(volta.status, 'Aguardando decisão', 'volta para a decisão');
  assert.deepEqual(volta.concluidos, [], 'os dois concluem de novo');
  assert.equal(volta.devolucoes.length, 1);
  assert.match(volta.devolucoes[0].justificativa, /contrato assinado/);
  assert.equal(volta.itens.find((i) => i.id === t7).ressalva, 'Referente ao contrato assinado em novembro; vence amanhã.', 'a ressalva do Paulo aparece no item');
  assert.equal(volta.itens.find((i) => i.idTitulo === 'T7').votos.length, 2, 'os votos anteriores continuam e podem ser mudados');
  // Cláudio reavalia e aprova o T7; ambos concluem de novo
  assert.equal((await chamar('claudio', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/votos`, { votos: [{ idItem: t7, decisao: 'Aprovado' }] })).status, 200);
  // saldo projetado (11/12/2026): com o saldo menor que o aprovado, concluir exige a ciência expressa; ela fica registrada com valores e hora
  saldoFalsoReais = 1000;
  const barrado = await chamar('beto', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/concluir`);
  assert.equal(barrado.status, 409); assert.equal(barrado.corpo.codigo, 'SALDO_NEGATIVO');
  assert.equal(barrado.corpo.saldoCentavos, 100000);
  assert.equal(barrado.corpo.projetadoCentavos, 100000 - barrado.corpo.aprovadoCentavos); assert.ok(barrado.corpo.projetadoCentavos < 0);
  assert.equal((await chamar('beto', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/concluir`, { cienteSaldoNegativo: 'sim' })).status, 409, 'só true vale');
  assert.equal((await chamar('beto', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/concluir`, { cienteSaldoNegativo: true })).status, 200);
  saldoFalsoReais = 1000000; // o Cláudio tem saldo de sobra: conclui sem declaração e nada fica marcado como ciente
  assert.equal((await chamar('claudio', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/concluir`)).status, 200);
  const cc = (await chamar('paulo', 'GET', `/api/pagamentos/listas/${listaDaRoberta}`)).corpo.concluidos;
  const cb = cc.find((x) => x.por === 'Beto'); const ccl = cc.find((x) => x.por === 'Cláudio');
  assert.equal(cb.cienteSaldoNegativo, true); assert.ok(cb.projetadoCentavos < 0); assert.ok(cb.em);
  assert.equal(ccl.cienteSaldoNegativo, false); assert.ok(ccl.projetadoCentavos > 0);
  saldoFalsoReais = null;
  alertas.length = 0;
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/encaminhar`)).status, 200);
  assert.ok(alertas.some((a) => a.tipo === 'PAGAMENTOS_ENCAMINHADA' && a.setorDestino[0] === 'Financeiro'), 'avisa o Financeiro');
  const fim = (await chamar('gabriela', 'GET', `/api/pagamentos/listas/${listaDaRoberta}`)).corpo;
  assert.equal(fim.status, 'Encaminhada ao Financeiro');
  assert.equal(fim.encaminhadaPor, 'Paulo');
  assert.equal(fim.itens.find((i) => i.id === t7).situacao, 'Aprovado');
  assert.deepEqual(fim.itens.filter((i) => i.situacao === 'Adiado').map((i) => i.idTitulo).sort(), ['ATR', 'T10', 'T8'], 'o que não foi aprovado fica adiado');
  assert.equal(fim.conciliacao.emAberto, fim.totais.qtdAprovados, 'o OPP falso ainda não deu baixa em nenhum: todos aparecem "em aberto" para o Financeiro conferir');
  assert.ok(fim.itens.filter((i) => i.situacao === 'Aprovado').every((i) => i.opp === 'EM_ABERTO'));
  assert.equal((await chamar('po', 'GET', `/api/pagamentos/listas/${listaDaRoberta}`)).status, 404, 'PO não vê');
  for (const rota of ['votos', 'concluir', 'ciencia', 'encaminhar', 'devolver']) {
    const r = await chamar('beto', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/${rota}`, { votos: [{ idItem: t7, decisao: 'Adiado', motivo: 'tarde demais' }], idItem: t7, motivo: 'tarde demais para isso' });
    assert.ok([409, 403].includes(r.status), `${rota}: depois de encaminhada a lista não muda (${r.status})`);
  }
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/cancelar`, { motivo: 'depois de encaminhada não cancela' })).status, 409);
  assert.equal((await chamar('beto', 'POST', `/api/pagamentos/listas/${listaDaRoberta}/fechar`)).status, 404, 'a rota antiga de fechar não existe mais');
});

test('título que volta: aprovado e ainda em aberto exige confirmação e leva a marca "já autorizado"; adiado leva a etiqueta com o motivo', async () => {
  limparCacheSePossivel();
  const nova = await chamar('paulo', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['T1', 'T2'] });
  assert.equal(nova.status, 409, 'T1 e T2 foram aprovados na lista anterior e seguem em aberto no OPP');
  assert.equal(nova.corpo.codigo, 'REAPARECE');
  assert.deepEqual(nova.corpo.itens.map((i) => i.idTitulo).sort(), ['T1', 'T2']);
  assert.match(nova.corpo.itens[0].aviso, /JÁ AUTORIZADO/);
  const cand = (await chamar('paulo', 'GET', '/api/pagamentos/candidatos')).corpo;
  assert.equal(cand.avisos.T1.tipo, 'REAPARECE_APROVADO', 'a tela de marcar já mostra a marca');
  assert.equal(cand.avisos.T8.tipo, 'ADIADO_ANTES');
  assert.match(cand.avisos.T8.texto, /Cláudio: pagar na semana que vem/);
  const ok = await chamar('paulo', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['T1', 'T8'], confirmaReaparecidos: true });
  assert.equal(ok.status, 201);
  const det = (await chamar('paulo', 'GET', `/api/pagamentos/listas/${ok.corpo.id}`)).corpo;
  assert.equal(det.status, 'Aguardando decisão', 'o Paulo cria e dá a ciência');
  assert.equal(det.itens.find((i) => i.idTitulo === 'T1').avisoTipo, 'REAPARECE_APROVADO');
  assert.match(det.itens.find((i) => i.idTitulo === 'T8').aviso, /adiado em/);
  assert.match(det.itens.find((i) => i.idTitulo === 'T3').aviso, /JÁ AUTORIZADO/, 'a marca vale também para os não encaminhados que já passaram por uma lista aprovados');
});

test('o excepcional não existe mais dentro da lista (agora é uma autorização avulsa, fora de lista aberta)', async () => {
  const lista = tabelas.Pagamentos_Listas.find((l) => P_aberta(l));
  const det = (await chamar('paulo', 'GET', `/api/pagamentos/listas/${lista.ID}`)).corpo;
  const item = det.itens.find((i) => i.idTitulo === 'T8').id;
  assert.equal((await chamar('claudio', 'POST', `/api/pagamentos/listas/${lista.ID}/excepcional`, { idItem: item, motivo: 'viagem do Beto, fornecedor cobra hoje' })).status, 404);
});

test('auditoria de cada passo e nenhum dado sensível', () => {
  const acoes = auditorias.map((a) => a.acao);
  for (const a of ['CRIACAO', 'CIENCIA', 'VOTO', 'CONCLUSAO_DO_APROVADOR', 'DEVOLVIDA_PARA_REAVALIACAO', 'ENCAMINHADA_AO_FINANCEIRO', 'CANCELAMENTO']) assert.ok(acoes.includes(a), a);
  assert.equal(JSON.stringify(auditorias).toLowerCase().includes('senha'), false);
});

test('marcas dos usuários: só a Diretoria liga e desliga; aprova só em conta de Diretoria; encaminha só em Financeiro, Comercial ou Diretoria; tudo na Auditoria', async () => {
  auditorias.length = 0;
  for (const q of ['ti', 'roberta', 'gabriela', 'po']) assert.equal((await chamar(q, 'PUT', '/api/auth/usuarios/gabriela/pagamentos', { encaminha: true })).status, 403, q);
  assert.equal((await chamar('paulo', 'PUT', '/api/auth/usuarios/gabriela/pagamentos', { aprova: true })).status, 400, 'a Gabriela não é diretora');
  assert.equal((await chamar('paulo', 'PUT', '/api/auth/usuarios/po/pagamentos', { encaminha: true })).status, 400, 'PO não encaminha');
  assert.equal((await chamar('paulo', 'PUT', '/api/auth/usuarios/gabriela/pagamentos', { encaminha: 'sim' })).status, 400);
  assert.equal((await chamar('paulo', 'PUT', '/api/auth/usuarios/gabriela/pagamentos', {})).status, 400);
  assert.equal((await chamar('paulo', 'PUT', '/api/auth/usuarios/ricardo/pagamentos', { encaminha: true })).status, 200, 'Ricardo nas férias da Roberta');
  assert.equal((await chamar('ricardo', 'GET', '/api/pagamentos/permissoes')).corpo.encaminha, true);
  assert.equal((await chamar('beto', 'PUT', '/api/auth/usuarios/ricardo/pagamentos', { encaminha: false })).status, 200, 'qualquer diretor desliga');
  assert.equal((await chamar('ricardo', 'GET', '/api/pagamentos/permissoes')).corpo.encaminha, false);
  assert.equal(auditorias.filter((a) => a.acao === 'PERMISSAO_PAGAMENTOS').length, 2);
  const lista = (await chamar('beto', 'GET', '/api/auth/usuarios')).corpo;
  assert.equal(lista.find((u) => u.id === 'paulo').encaminhaPagamentos, true);
  assert.equal(lista.find((u) => u.id === 'beto').aprovaPagamentos, true);
});

function novosTitulos() {
  if (despesas.some((d) => d.id_conta_pag === 'N1')) return;
  for (let k = 1; k <= 6; k++) despesas.push({ id_conta_pag: 'N' + k, vencimento_pag: em(2), nome_fornecedor: 'NOVO ' + k, valor_pag: String(k * 500) + ',00', liquidado_pag: 'Nao', nome_conta: 'Nova ' + k, observacoes_pag: 'Ordem nro. N' + k, lixeira: 'Nao' });
}
async function limparListasAbertas() {
  novosTitulos();
  for (const l of tabelas.Pagamentos_Listas) { if (P_aberta(l)) { l.Cancelada_Em = new Date().toISOString(); l.Cancelada_Por = 'teste'; } }
  limparCacheSePossivel();
}

test('ciência com seleção (09/12/2026): o Paulo manda só os marcados; os vetados saem dos encaminhados, ficam visíveis à Diretoria e podem ser incluídos', async () => {
  await limparListasAbertas();
  const criada = await chamar('roberta', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['N1', 'N2', 'N3', 'N4'] });
  assert.equal(criada.status, 201);
  const idL = criada.corpo.id;
  const itens = (await chamar('paulo', 'GET', `/api/pagamentos/listas/${idL}`)).corpo.itens.filter((i) => i.encaminhado);
  assert.equal(itens.length, 4);
  // só o Paulo; marcar item fora dos encaminhados ou nenhum item não vale
  assert.equal((await chamar('roberta', 'POST', `/api/pagamentos/listas/${idL}/ciencia`, { marcados: [itens[0].id] })).status, 403);
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/ciencia`, { marcados: ['NAO-EXISTE'] })).status, 400);
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/ciencia`, { marcados: [] })).status, 400);
  assert.equal((await chamar('paulo', 'GET', `/api/pagamentos/listas/${idL}`)).corpo.status, 'Aguardando ciência', 'nada mudou nas tentativas inválidas');
  const seguem = [itens[0].id, itens[1].id];
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/ciencia`, { marcados: seguem })).status, 200);
  const vista = (await chamar('beto', 'GET', `/api/pagamentos/listas/${idL}`)).corpo;
  assert.equal(vista.status, 'Aguardando decisão');
  const enc = vista.itens.filter((i) => i.encaminhado).map((i) => i.id).sort();
  assert.deepEqual(enc, [...seguem].sort());
  const vetados = vista.itens.filter((i) => i.vetadoPor);
  assert.equal(vetados.length, 2);
  assert.ok(vetados.every((i) => i.vetadoPor === 'Paulo' && !i.encaminhado && i.vetadoEm));
  // a Diretoria pode incluir um vetado, aprovando-o (poder que já existia para os não encaminhados)
  assert.equal((await chamar('beto', 'POST', `/api/pagamentos/listas/${idL}/votos`, { votos: [{ idItem: vetados[0].id, decisao: 'Aprovado' }] })).status, 200);
  assert.ok(auditorias.some((x) => x.acao === 'CIENCIA' && x.dadosDepois && x.dadosDepois.vetados === 2 && x.dadosDepois.seguem === 2));
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/cancelar`, { motivo: 'fim do teste da ciência com seleção' })).status, 200);
});

test('seleção fora do período (10/12/2026): título marcado antes de mudar o filtro entra na lista se segue em aberto no OPP', async () => {
  await limparListasAbertas();
  const longe = R.somaDias(hoje, 20); // fora do período da lista (hoje a hoje+6)
  despesas.push({ id_conta_pag: 'FORA1', vencimento_pag: longe, nome_fornecedor: 'FORA DO PERIODO', valor_pag: '321,00', liquidado_pag: 'Nao', nome_conta: 'Fora', observacoes_pag: 'Ordem nro. F1', lixeira: 'Nao' });
  limparCacheSePossivel();
  const criada = await chamar('roberta', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['N1', 'FORA1'] });
  assert.equal(criada.status, 201, JSON.stringify(criada.corpo));
  const itens = (await chamar('paulo', 'GET', `/api/pagamentos/listas/${criada.corpo.id}`)).corpo.itens.filter((i) => i.encaminhado);
  assert.deepEqual(itens.map((i) => i.valorCentavos).sort((a, b) => a - b), [32100, 50000]);
  // um id que não existe continua barrado
  await limparListasAbertas();
  assert.equal((await chamar('roberta', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['N1', 'NAO-EXISTE'] })).status, 409);
  despesas.pop();
  await limparListasAbertas();
});

test('observações do Paulo, classificação e lista devolvida com novos títulos do OPP (10/12/2026)', async () => {
  await limparListasAbertas();
  const marca = despesas.length;
  despesas.push({ id_conta_pag: 'CL1', vencimento_pag: em(3), nome_fornecedor: 'FORN CLASSIFICADO', valor_pag: '700,00', liquidado_pag: 'Nao', nome_conta: 'Conta cl', observacoes_pag: 'Ordem nro. CL1', lixeira: 'Nao', categoria_pag: 'Material', centro_custos_pag: 'OBRA ESCOLA X' });
  limparCacheSePossivel();
  const criada = await chamar('roberta', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['CL1', 'N2'] });
  assert.equal(criada.status, 201, JSON.stringify(criada.corpo));
  const idL = criada.corpo.id;
  const cand = (await chamar('roberta', 'GET', '/api/pagamentos/candidatos')).corpo;
  const lista0 = (await chamar('paulo', 'GET', `/api/pagamentos/listas/${idL}`)).corpo;
  const cl = lista0.itens.find((i) => i.idTitulo === 'CL1');
  assert.deepEqual([cl.categoria, cl.centroCusto, cl.cliente, cl.setor], ['Material', 'OBRA ESCOLA X', 'Prefeitura A', 'Arquitetura'], 'classificação gravada no item');
  void cand;
  // observações: só o Paulo, só na ciência, vários itens de uma vez, texto vazio apaga
  const ids = lista0.itens.filter((i) => i.encaminhado).map((i) => i.id);
  assert.equal((await chamar('roberta', 'POST', `/api/pagamentos/listas/${idL}/observacoes`, { itens: ids, texto: 'x' })).status, 403);
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/observacoes`, { itens: ['NAO-EXISTE'], texto: 'x' })).status, 400);
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/observacoes`, { itens: [], texto: 'x' })).status, 400);
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/observacoes`, { itens: ids, texto: 'negociação ainda em andamento, não localizei o contrato' })).status, 200);
  let v = (await chamar('paulo', 'GET', `/api/pagamentos/listas/${idL}`)).corpo;
  assert.ok(v.itens.filter((i) => i.encaminhado).every((i) => i.obsCiencia.startsWith('negociação') && i.obsPor === 'Paulo' && i.obsEm));
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/observacoes`, { itens: [ids[0]], texto: '' })).status, 200);
  v = (await chamar('paulo', 'GET', `/api/pagamentos/listas/${idL}`)).corpo;
  assert.equal(v.itens.find((i) => i.id === ids[0]).obsCiencia, '');
  assert.ok(!JSON.stringify(auditorias).includes('negociação ainda'), 'o texto da observação não vai para a auditoria');
  // novos do OPP só com a lista devolvida, só para quem criou
  assert.equal((await chamar('roberta', 'GET', `/api/pagamentos/listas/${idL}/novos`)).status, 409);
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/devolver-ajuste`, { motivo: 'incluir o título que fechou hoje no OPP' })).status, 200);
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/observacoes`, { itens: ids, texto: 'depois da devolução' })).status, 409, 'observação só na ciência');
  despesas.push({ id_conta_pag: 'NOVO-OPP', vencimento_pag: em(4), nome_fornecedor: 'FECHADO HOJE', valor_pag: '900,00', liquidado_pag: 'Nao', nome_conta: 'Negociação fechada', observacoes_pag: 'Ordem nro. NN', lixeira: 'Nao' });
  assert.equal((await chamar('paulo', 'GET', `/api/pagamentos/listas/${idL}/novos`)).status, 403);
  const novos = await chamar('roberta', 'GET', `/api/pagamentos/listas/${idL}/novos`);
  assert.equal(novos.status, 200);
  assert.ok(novos.corpo.novos.some((n) => n.id === 'NOVO-OPP' && n.valorCentavos === 90000));
  assert.ok(!novos.corpo.novos.some((n) => n.id === 'CL1'), 'o que já está na lista não é novo');
  // inclusão: título que não é novo ou não existe é recusado; o novo entra encaminhado
  assert.equal((await chamar('roberta', 'POST', `/api/pagamentos/listas/${idL}/ajustar`, { incluirNovos: ['CL1'] })).status, 409);
  assert.equal((await chamar('paulo', 'POST', `/api/pagamentos/listas/${idL}/ajustar`, { incluirNovos: ['NOVO-OPP'] })).status, 403);
  const inc = await chamar('roberta', 'POST', `/api/pagamentos/listas/${idL}/ajustar`, { incluirNovos: ['NOVO-OPP'] });
  assert.equal(inc.status, 200, JSON.stringify(inc.corpo));
  const depois = (await chamar('roberta', 'GET', `/api/pagamentos/listas/${idL}`)).corpo;
  const novo = depois.itens.find((i) => i.idTitulo === 'NOVO-OPP');
  assert.ok(novo && novo.encaminhado && novo.valorCentavos === 90000);
  assert.equal((await chamar('roberta', 'POST', `/api/pagamentos/listas/${idL}/ajustar`, { incluirNovos: ['NOVO-OPP'] })).status, 409, 'não entra duas vezes');
  assert.equal((await chamar('roberta', 'POST', `/api/pagamentos/listas/${idL}/reenviar`)).status, 200);
  despesas.length = marca;
  await limparListasAbertas();
});

test('detalhe da lista: traz os aprovadores com nome e completa a classificação sem mexer no resto da linha', async () => {
  await limparListasAbertas();
  const criada = await chamar('roberta', 'POST', '/api/pagamentos/listas', { ...periodo, ids: ['N1', 'N2'] });
  assert.equal(criada.status, 201);
  const idL = criada.corpo.id;
  const linhas = tabelas.Pagamentos_Itens.filter((i) => String(i.ID_Lista) === String(idL));
  assert.ok(linhas.length >= 2);
  for (const l of linhas) { l.Categoria = ''; l.Centro_Custo = ''; l.Cliente = ''; l.Setor = '' }
  linhas[0].Vetado_Por = 'Paulo'; linhas[0].Observacao_Ciencia = 'texto do Paulo';
  const d = await chamar('paulo', 'GET', `/api/pagamentos/listas/${idL}`);
  assert.equal(d.status, 200);
  assert.ok(Array.isArray(d.corpo.aprovadores));
  assert.ok(d.corpo.aprovadores.every((a) => a.id && a.nome), 'cada aprovador com id e nome');
  assert.deepEqual(d.corpo.aprovadores.map((a) => a.nome).sort(), ['Beto', 'Cláudio']);
  const depois = tabelas.Pagamentos_Itens.find((i) => i.ID === linhas[0].ID);
  assert.equal(depois.Vetado_Por, 'Paulo', 'completar a classificação não apaga veto');
  assert.equal(depois.Observacao_Ciencia, 'texto do Paulo', 'nem a observação');
  await limparListasAbertas();
});
