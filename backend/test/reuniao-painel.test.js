// Painel da reunião da diretoria (Beto, 01/12/2026) por chamada HTTP real, com OPP, banco e medições falsos. node --test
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

// OPP falso, no formato que a API devolve
let oppFalha = false; let chamadasOpp = 0;
const despesas = [
  { id_conta_pag: '1', vencimento_pag: em(1), nome_fornecedor: 'CARTÃO DE CRÉDITO', valor_pag: '21.152,94', liquidado_pag: 'Nao', nome_conta: 'Cartão', observacoes_pag: 'Ordem nro. 1236', lixeira: 'Nao' },
  { id_conta_pag: '2', vencimento_pag: em(3), nome_fornecedor: 'FOLHA DE PAGAMENTO', valor_pag: '66.457,31', liquidado_pag: 'Nao', nome_conta: 'Folha', observacoes_pag: 'Ordem nro. 1237', lixeira: 'Nao' },
  { id_conta_pag: '3', vencimento_pag: em(-3), nome_fornecedor: 'TOK LIMP', valor_pag: '205,50', liquidado_pag: 'Nao', nome_conta: 'Café', observacoes_pag: '', lixeira: 'Nao' },
  { id_conta_pag: '4', vencimento_pag: em(2), nome_fornecedor: 'ITAÚ INVESTIMENTO', valor_pag: '50.000,00', liquidado_pag: 'Nao', nome_conta: 'Aplicação', observacoes_pag: '', lixeira: 'Nao' },
];
const receitas = [
  { id_conta_rec: '10', vencimento_rec: em(-680), nome_cliente: 'PREFEITURA GENERAL SAMPAIO', valor_rec: '49.412,00', liquidado_rec: 'Nao', nome_conta: 'NF 224', observacoes_rec: 'OS nro. 67', lixeira: 'Nao' },
  { id_conta_rec: '11', vencimento_rec: em(2), nome_cliente: 'PREFEITURA CARIDADE', valor_rec: '7.840,00', liquidado_rec: 'Nao', nome_conta: 'NF 555', observacoes_rec: '', lixeira: 'Nao' },
];
const medicoes = [
  { nomeProjeto: 'Obra A', Etapa: '3ª medição', Data_Previsao: em(2), Valor: '10.000,00', Status_Fisico: 'Em andamento', Status_Financeiro: 'A Faturar' },
  { nomeProjeto: 'Obra B', Etapa: '1ª medição', Data_Previsao: em(-10), Valor: '5.000,00', Status_Fisico: 'Em andamento', Status_Financeiro: 'A Faturar' },
  { nomeProjeto: 'Obra C', Etapa: '2ª medição', Data_Previsao: em(1), Valor: '3.000,00', Status_Fisico: 'Concluído', Status_Financeiro: 'A Faturar' },
];
const bancos = [
  { id_banco_cad: '1', nome_banco_cad: 'Itaú', saldo: '10.000,50', saldo_atual: '999', lixeira: 'Nao' },
  { id_banco_cad: '2', nome_banco_cad: 'Caixa', saldo: null, lixeira: 'Nao' },
  { id_banco_cad: '3', nome_banco_cad: 'Banco velho', saldo: '777,00', lixeira: 'Sim' },
  { id_banco_cad: '4', nome_banco_cad: 'Bradesco', saldo: '-1.200,25', lixeira: 'Nao' },
  { id_banco_cad: '5', nome_banco_cad: 'Cartão de crédito Itaú', saldo: '-79.674,79', lixeira: 'Nao' },
];
const saldosGravados = []; const auditorias = [];
const bancoFalso = new Proxy({
  async readSheet(t) { return t === 'Reuniao_Saldos' ? saldosGravados : []; },
  async insertRow(t, d) { if (t === 'Reuniao_Saldos') saldosGravados.push(d); return d; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/oppService.js', {
  listarDespesas: async () => { chamadasOpp++; if (oppFalha) throw new Error('OPP fora do ar'); return despesas; },
  listarReceitas: async () => { chamadasOpp++; if (oppFalha) throw new Error('OPP fora do ar'); return receitas; },
  oppRequest: async (m, url) => { if (oppFalha) throw new Error('OPP fora do ar'); assert.equal(m, 'GET'); assert.equal(url, "/saldo-bancos?limit=250&offset=0"); return { data: bancos }; },
});
injetar('src/services/medicoesService.js', { calcularMedicoesComOPP: async () => medicoes });
injetar('src/middleware/audit.js', { auditMiddleware: () => (q, s, n) => n(), registrarRecusa: () => (q, s, n) => n(), registrarAuditoria: async (a) => { auditorias.push(a); } });

const app = express();
app.use(express.json());
app.use('/api/diretoria', require('../src/routes/diretoria'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

async function chamar(perfil, metodo, caminho, corpo) {
  const token = jwt.sign({ id: 'u-' + perfil, nome: perfil, email: perfil + '@x', perfil, perfilCadastro: perfil }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/diretoria' + caminho, { method: metodo, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: corpo ? JSON.stringify(corpo) : undefined });
  let json = {}; try { json = await r.json(); } catch { json = {}; }
  return { status: r.status, corpo: json, cache: r.headers.get('cache-control') };
}

test('só Diretoria e Financeiro leem o painel (Financeiro só lê): todos os outros perfis levam 403', async () => {
  for (const p of ['Comercial', 'PO', 'Coordenador', 'Admin', 'Leitura-Financeiro', 'Leitura-Comercial', 'Visualizador']) {
    assert.equal((await chamar(p, 'GET', '/reuniao')).status, 403, p);
  }
  assert.equal((await chamar('Diretoria', 'GET', '/reuniao?atualizar=1')).status, 200);
});

test('painel: a pagar no período, atrasado, a receber por cliente, entregas da semana; investimento fora; sem cache no navegador', async () => {
  const r = await chamar('Diretoria', 'GET', '/reuniao?atualizar=1');
  assert.equal(r.status, 200);
  assert.match(r.cache, /no-store/);
  const p = r.corpo;
  assert.deepEqual(p.avisos, []);
  assert.deepEqual(p.periodo, { de: hoje, ate: em(6) });
  assert.deepEqual(p.pagar.noPeriodo.map((t) => t.id), ['1', '2'], 'o Itaú Investimento não entra na lista de pagamentos');
  assert.equal(p.pagar.totais.noPeriodo, 2115294 + 6645731);
  assert.deepEqual(p.pagar.atrasadas.map((t) => t.id), ['3']);
  assert.equal(p.receber.atrasadoPorCliente[0].cliente, 'PREFEITURA GENERAL SAMPAIO');
  assert.equal(p.receber.atrasadoPorCliente[0].maisAntigoDias, 680);
  assert.deepEqual(p.receber.noPeriodo.map((t) => t.id), ['11']);
  assert.deepEqual(p.entregas.naSemana.map((m) => m.projeto), ['Obra A'], 'a medição concluída não é entrega pendente');
  assert.deepEqual(p.entregas.atrasadas.map((m) => m.projeto), ['Obra B']);
  assert.equal(p.fonte.opp.aPagarLidos, 4);
  assert.equal(p.fonte.opp.aReceberLidos, 2);
});

test('período escolhido (duas semanas) e validações', async () => {
  const ok = await chamar('Diretoria', 'GET', `/reuniao?de=${hoje}&ate=${em(13)}`);
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.corpo.periodo, { de: hoje, ate: em(13) });
  assert.equal((await chamar('Diretoria', 'GET', '/reuniao?de=2026-13-45')).status, 400);
  assert.equal((await chamar('Diretoria', 'GET', `/reuniao?de=${em(5)}&ate=${em(1)}`)).status, 400);
  assert.equal((await chamar('Diretoria', 'GET', `/reuniao?de=${hoje}&ate=${em(100)}`)).status, 400);
});

test('cache de 5 minutos: a segunda chamada não vai ao OPP; "atualizar" força', async () => {
  await chamar('Diretoria', 'GET', '/reuniao?atualizar=1');
  const antes = chamadasOpp;
  await chamar('Diretoria', 'GET', '/reuniao');
  assert.equal(chamadasOpp, antes, 'segunda leitura veio do cache');
  await chamar('Diretoria', 'GET', '/reuniao?atualizar=1');
  assert.equal(chamadasOpp, antes + 3, 'atualizar leu de novo (a pagar, a receber e os financiamentos)');
});

test('OPP fora do ar: o painel avisa e deixa os blocos vazios, sem inventar número', async () => {
  oppFalha = true;
  try {
    const r = await chamar('Diretoria', 'GET', '/reuniao?atualizar=1');
    assert.equal(r.status, 200);
    assert.equal(r.corpo.pagar, null);
    assert.equal(r.corpo.receber, null);
    assert.match(r.corpo.avisos[0], /Não consegui ler o OPP/);
    assert.ok(r.corpo.entregas, 'as medições (do Par) seguem');
  } finally { oppFalha = false; }
});

test('vale o perfil cadastrado, não o do token: o Financeiro com token "Admin" lê pelo cadastro; token sem perfilCadastro e outros perfis não leem', async () => {
  const chamarToken = async (payload, caminho) => {
    const token = jwt.sign({ id: 'x', nome: 'x', email: 'x@x', ...payload }, process.env.JWT_SECRET, { expiresIn: '1h' });
    return (await fetch(base + '/api/diretoria' + caminho, { headers: { authorization: 'Bearer ' + token } })).status;
  };
  assert.equal(await chamarToken({ perfil: 'Admin', perfilCadastro: 'Financeiro' }, '/reuniao'), 200, 'Financeiro cadastrado lê (a Roberta prepara a reunião)');
  assert.equal(await chamarToken({ perfil: 'Admin', perfilCadastro: 'Comercial' }, '/reuniao'), 403);
  assert.equal(await chamarToken({ perfil: 'Admin' }, '/reuniao'), 403, 'sessão antiga sem perfilCadastro');
  assert.equal(await chamarToken({ perfil: 'Admin', perfilCadastro: 'Admin' }, '/reuniao'), 403);
  assert.equal(await chamarToken({ perfil: 'Admin', perfilCadastro: 'Diretoria' }, '/reuniao?atualizar=1'), 200);
});

test('saldos das contas vêm do OPP: usa "saldo", vazio vale 0, lixeira fica fora, total em centavos', async () => {
  const r = await chamar('Diretoria', 'GET', '/reuniao?atualizar=1');
  const so = r.corpo.saldosOpp;
  assert.deepEqual(so.contas.map((c) => [c.nome, c.saldoCentavos]), [['Bradesco', -120025], ['Caixa', 0], ['Cartão de crédito Itaú', -7967479], ['Itaú', 1000050]]);
  assert.equal(so.totalCentavos, 880025, 'o total disponível não subtrai o cartão de crédito');
  assert.equal(so.cartoesCentavos, -7967479);
  assert.deepEqual(so.contas.filter((c) => c.cartao).map((c) => c.nome), ['Cartão de crédito Itaú']);
  assert.ok(so.lidoEm);
});

test('OPP fora do ar: saldosOpp fica nulo e o aviso diz que não estimou', async () => {
  oppFalha = true;
  try {
    const r = await chamar('Diretoria', 'GET', '/reuniao?atualizar=1');
    assert.equal(r.corpo.saldosOpp, null);
    assert.ok(r.corpo.avisos.some((a) => /saldos das contas no OPP/.test(a)));
  } finally { oppFalha = false; }
});

test('ninguém lança saldo no Par: as rotas de saldo à mão não existem mais (regra de 02/12/2026)', async () => {
  for (const p of ['Diretoria', 'Financeiro']) {
    assert.equal((await chamar(p, 'POST', '/saldos', { data: hoje, contas: [{ conta: 'Itaú', saldo: '1,00' }] })).status, 404, p);
    assert.equal((await chamar(p, 'GET', '/saldos')).status, 404, p);
  }
  assert.equal(saldosGravados.length, 0);
  const painel = (await chamar('Diretoria', 'GET', '/reuniao?atualizar=1')).corpo;
  assert.equal(painel.saldos, undefined);
});

test('caixas fora da soma da reunião: Inter, Fundo Fixo, BNB Veículos/Investimento, Investimento Itaú e cartão; Itaú comum e BNB comum ficam', () => {
  const { motivoForaDaSoma } = require('../src/services/reuniaoDiretoriaService');
  for (const n of ['Inter', 'BANCO INTER', 'Fundo Fixo', 'BNB Veículos', 'BNB INVESTIMENTO', 'Investimento Itaú', 'Itau Investimento', 'Cartão de crédito Itaú']) assert.ok(motivoForaDaSoma(n, {}), n + ' deveria sair da soma');
  for (const n of ['Itaú', 'BNB', 'Bradesco', 'Caixa', 'Banco Interamericano']) assert.equal(motivoForaDaSoma(n, {}), '', n + ' deveria ficar na soma');
  assert.ok(motivoForaDaSoma('Poupança X', { SALDO_FORA_DA_SOMA: 'poupanca' }), 'nome extra por variável, sem acento');
});

test('empréstimos e financiamentos: parcelas que faltam, saldo, próxima parcela e categorias vistas', () => {
  const R = require('../src/utils/reuniaoDiretoria');
  const t = (id, venc, valor, cat, parte = 'Banco X', extra = {}) => R.normalizarTitulo({ id_conta_pag: id, vencimento_pag: venc, valor_pag: valor, nome_fornecedor: parte, categoria_pag: cat, liquidado_pag: 'Nao', lixeira: 'Nao', ...extra }, 'pagar');
  const titulos = [
    t(1, '2026-12-05', '1000,00', '2.9 Financiamento de veículos'),
    t(2, '2027-01-05', '1000,00', '2.9 Financiamento de veículos'),
    t(3, '2027-02-05', '1000,00', '2.9 Financiamento de veículos'),
    t(4, '2026-12-10', '500,00', '3.1 Empréstimo bancário', 'Banco Y'),
    t(5, '2026-12-10', '300,00', '3.5 Material de escritório', 'Papelaria'),
    t(6, '2026-11-05', '1000,00', '2.9 Financiamento de veículos', 'Banco X', { liquidado_pag: 'Sim' }),
  ];
  const f = R.montarFinanciamentos(titulos, { hoje: '2026-12-08', termos: ['financiamento', 'emprestimo'] });
  assert.equal(f.totais.dividas, 2);
  assert.equal(f.totais.parcelasFaltando, 4);
  assert.equal(f.totais.saldo, 350000);
  const x = f.lista.find((g) => g.credor === 'Banco X');
  assert.equal(x.parcelasFaltando, 3); assert.equal(x.saldo, 300000); assert.equal(x.atrasadas, 1);
  assert.equal(x.proximoVencimento, '2027-01-05'); assert.equal(x.ultimoVencimento, '2027-02-05');
  assert.ok(f.categoriasVistas.some((c) => c.categoria === '3.5 Material de escritório'), 'mostra categoria que não entrou, para conferir o filtro');
  assert.equal(R.montarFinanciamentos(titulos, { hoje: '2026-12-08', termos: [] }).lista.length, 0);
});

test('saldo-total: só o total que conta, lido do OPP; Diretoria e Financeiro leem, os outros não; sem rota de saldo à mão', async () => {
  const ler = async (payload) => {
    const token = jwt.sign({ id: 'x', nome: 'x', email: 'x@x', ...payload }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const r = await fetch(base + '/api/diretoria/saldo-total', { headers: { authorization: 'Bearer ' + token } });
    return { status: r.status, corpo: await r.json().catch(() => null) };
  };
  const dir = await ler({ perfil: 'Admin', perfilCadastro: 'Diretoria' });
  assert.equal(dir.status, 200);
  const painel = (await chamar('Diretoria', 'GET', '/reuniao')).corpo;
  assert.equal(dir.corpo.totalCentavos, painel.saldosOpp.totalCentavos, 'o mesmo número do bloco Saldos da reunião');
  assert.deepEqual(Object.keys(dir.corpo).sort(), ['contasNaSoma', 'lidoEm', 'totalCentavos'], 'não devolve conta por conta');
  assert.equal((await ler({ perfil: 'Admin', perfilCadastro: 'Financeiro' })).status, 200);
  assert.equal((await ler({ perfil: 'Admin', perfilCadastro: 'Comercial' })).status, 403);
  assert.equal((await ler({ perfil: 'Admin' })).status, 403);
});
