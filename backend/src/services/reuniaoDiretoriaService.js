/**
 * Painel da reunião da diretoria (Beto, 01/12/2026). Junta o que o OPP devolve (a pagar e a receber), as medições do Par e os
 * saldos das contas, nos blocos que a diretoria olha toda semana. A lógica está em utils/reuniaoDiretoria.js (pura e testada);
 * aqui só se busca e se junta. Quando uma fonte falha, o painel diz qual (em `avisos`) em vez de mostrar número errado.
 */
const R = require('../utils/reuniaoDiretoria');

const CACHE_MS = 5 * 60 * 1000;
// listarComPaginacao (oppService) para em 5.250 registros por chamada: se a leitura chegar nisso, pode haver título de fora.
const LIMITE_LEITURA_OPP = 5250;
let cacheTitulos = { expiraEm: 0, dados: null };

/** Data de hoje em Fortaleza (UTC-3), "AAAA-MM-DD". */
function hojeFortaleza(agora = Date.now()) {
  return new Date(agora - 3 * 3600 * 1000).toISOString().slice(0, 10);
}

function lista(r) { return Array.isArray(r) ? r : (r && r.data) || []; }

/** Termos de categoria que valem como empréstimo/financiamento (sem acento). Mude em DIRETORIA_CATEGORIAS_FINANCIAMENTO se a Roberta usar outro nome no OPP. */
function termosFinanciamento(env = process.env) {
  const bruto = env.DIRETORIA_CATEGORIAS_FINANCIAMENTO;
  return (bruto === undefined ? 'financiamento,emprestimo,consorcio,leasing' : bruto).split(',').map((s) => s.trim()).filter(Boolean);
}

let cacheFinanc = { expiraEm: 0, dados: null };
/** Parcelas de financiamento chegam a anos à frente: leitura própria (só GET), da hoje-400 até 10 anos, com cache curto. */
async function carregarTitulosFinanciamento(opp, hoje, forcar = false) {
  if (!forcar && cacheFinanc.dados && cacheFinanc.expiraEm > Date.now()) return cacheFinanc.dados;
  const desp = await opp.listarDespesas({ data_inicio: R.somaDias(hoje, -400), data_fim: R.somaDias(hoje, 3650) });
  const dados = { pagar: lista(desp).map((r) => R.normalizarTitulo(r, 'pagar')), truncado: lista(desp).length >= LIMITE_LEITURA_OPP };
  cacheFinanc = { expiraEm: Date.now() + CACHE_MS, dados };
  return dados;
}

function ignorarFornecedores(env = process.env) {
  const bruto = env.DIRETORIA_IGNORAR_FORNECEDORES;
  return (bruto === undefined ? 'itau investimento' : bruto).split(',').map((s) => s.trim()).filter(Boolean);
}

/** Títulos em aberto do OPP, com cache curto. As janelas são largas para pegar o atrasado antigo (ex.: NF de 2025). */
async function carregarTitulos(opp, hoje, forcar = false) {
  if (!forcar && cacheTitulos.dados && cacheTitulos.expiraEm > Date.now()) return cacheTitulos.dados;
  const dePagar = R.somaDias(hoje, -400); const atePagar = R.somaDias(hoje, 200);
  const deReceber = R.somaDias(hoje, -1500); const ateReceber = R.somaDias(hoje, 400);
  const [desp, rece] = await Promise.all([
    opp.listarDespesas({ data_inicio: dePagar, data_fim: atePagar }),
    opp.listarReceitas({ data_inicio: deReceber, data_fim: ateReceber }),
  ]);
  const pagar = lista(desp).map((r) => R.normalizarTitulo(r, 'pagar'));
  const receber = lista(rece).map((r) => R.normalizarTitulo(r, 'receber'));
  const truncado = lista(desp).length >= LIMITE_LEITURA_OPP || lista(rece).length >= LIMITE_LEITURA_OPP;
  const dados = { pagar, receber, truncado, lidoEm: new Date().toISOString(), janelas: { pagar: [dePagar, atePagar], receber: [deReceber, ateReceber] } };
  cacheTitulos = { expiraEm: Date.now() + CACHE_MS, dados };
  return dados;
}

/**
 * Saldo de cada conta bancária direto do OPP (GET /saldo-bancos, só leitura). Usa o campo "saldo" (entradas menos saídas lançadas);
 * "saldo_atual" só existe com Open Finance e não é usado. Saldo vazio vale 0 e conta na lixeira fica fora. Com cache curto.
 */
const ehCartaoDeCredito = (nome) => /cart[aã]o|cart[oõ]es/i.test(String(nome || ''));
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/**
 * Caixa que não conta como dinheiro de decisão da reunião (Beto, 08/12/2026): cartão de crédito, Inter, Fundo Fixo, BNB Veículos/Investimento
 * e Investimento Itaú. Devolve o motivo ou '' (fica na soma). Casa pelo NOME, que vem do OPP a cada leitura; se a Roberta renomear um caixa
 * fora destes nomes, ele volta para a soma. Pedaços extras de nome em SALDO_FORA_DA_SOMA (separados por vírgula).
 */
function motivoForaDaSoma(nome, env = process.env) {
  const n = semAcento(nome);
  if (ehCartaoDeCredito(nome)) return 'a fatura já está nas contas a pagar';
  if (/\binter\b/.test(n) || /fundo fixo/.test(n) || /bnb.*(veiculo|investimento)/.test(n) || /(investimento.*itau|itau.*investimento)/.test(n)) return 'não conta como financeiro para decidir';
  const extras = String(env.SALDO_FORA_DA_SOMA || '').split(',').map((x) => semAcento(x).trim()).filter(Boolean);
  if (extras.some((x) => n.includes(x))) return 'não conta como financeiro para decidir';
  return '';
}
let cacheSaldosOpp = { expiraEm: 0, dados: null };
async function carregarSaldosOpp(opp, forcar = false) {
  if (!forcar && cacheSaldosOpp.dados && cacheSaldosOpp.expiraEm > Date.now()) return cacheSaldosOpp.dados;
  const contas = [];
  for (let offset = 0, pagina = 0; pagina < 20; pagina++, offset += 250) {
    const r = await opp.oppRequest('GET', `/saldo-bancos?limit=250&offset=${offset}`);
    const itens = lista(r);
    for (const b of itens) {
      if (String(b.lixeira || '').toLowerCase().startsWith('s')) continue;
      const nome = String(b.nome_banco_cad || '').trim() || '(sem nome)';
      // Cartão de crédito é saldo de conta do OPP, mas não é dinheiro disponível: a fatura já está diluída nas contas a pagar (Beto, 06/12/2026).
      const motivoFora = motivoForaDaSoma(nome);
      contas.push({ id: String(b.id_banco_cad || ''), nome, cartao: ehCartaoDeCredito(nome), fora: !!motivoFora, motivoFora, saldoCentavos: R.centavos(b.saldo == null || b.saldo === '' ? 0 : b.saldo), atualizadoEm: b.data_mod_banco || '' });
    }
    if (itens.length < 250) break;
  }
  contas.sort((a, b) => a.nome.localeCompare(b.nome));
  const dados = {
    lidoEm: new Date().toISOString(), contas,
    totalCentavos: contas.filter((c) => !c.fora).reduce((t, c) => t + c.saldoCentavos, 0), // dinheiro que conta: sem cartões, investimentos, Inter e Fundo Fixo
    foraCentavos: contas.filter((c) => c.fora && !c.cartao).reduce((t, c) => t + c.saldoCentavos, 0), // fora da soma, só informado
    cartoesCentavos: contas.filter((c) => c.cartao).reduce((t, c) => t + c.saldoCentavos, 0), // fora da soma, só informado
  };
  cacheSaldosOpp = { expiraEm: Date.now() + CACHE_MS, dados };
  return dados;
}

/** Medições da semana e as atrasadas, do cálculo que o Par já faz com o OPP (mesma fonte das telas de Medições). */
function medicoesDaSemana(medicoes, { hoje, de, ate }) {
  const aberta = (m) => !['Recebido', 'Faturado'].includes(m.Status_Financeiro) && m.Status_Fisico !== 'Concluído';
  const dataM = (m) => R.dataISO(m.Data_Previsao);
  const linha = (m) => ({
    projeto: m.nomeProjeto || '', setor: m.setor || '', etapa: m.Etapa || '', previsao: dataM(m),
    valorCentavos: R.centavos(m.Valor), statusFisico: m.Status_Fisico || '', statusFinanceiro: m.Status_Financeiro || '',
    diasAtraso: dataM(m) && dataM(m) < hoje ? R.diasEntre(dataM(m), hoje) : 0,
  });
  const todas = (medicoes || []).filter((m) => dataM(m) && aberta(m)).map(linha);
  return {
    naSemana: todas.filter((m) => m.previsao >= de && m.previsao <= ate).sort((a, b) => a.previsao.localeCompare(b.previsao)),
    atrasadas: todas.filter((m) => m.previsao < hoje).sort((a, b) => a.previsao.localeCompare(b.previsao)),
  };
}

/**
 * Monta o painel. `deps` existe para teste: { db, opp, medicoes (função), agora }.
 */
async function montarPainel({ de, ate, forcar = false }, deps) {
  const { db, opp } = deps;
  const hoje = hojeFortaleza(deps.agora);
  const periodo = { de: de || R.periodoPadrao(hoje).de, ate: ate || R.periodoPadrao(hoje).ate };
  const avisos = [];
  const painel = { hoje, periodo, geradoEm: new Date().toISOString(), avisos, pagar: null, receber: null, proximoMes: null, entregas: null, saldosOpp: null, fonte: {} };

  let titulos = null;
  try {
    titulos = await carregarTitulos(opp, hoje, forcar);
    const ign = ignorarFornecedores(deps.env);
    painel.pagar = R.montarPagar(titulos.pagar, { hoje, ...periodo, ignorarFornecedores: ign });
    painel.receber = R.montarReceber(titulos.receber, { hoje, ...periodo });
    painel.ultimaReuniaoDoMes = R.ultimaReuniaoDoMes(hoje);
    painel.proximoMes = R.proximoMes(titulos.pagar, titulos.receber, hoje, { ignorarFornecedores: ign });
    if (titulos.truncado) avisos.push('A leitura do OPP chegou ao limite de registros por chamada (5.250): pode haver títulos fora deste painel. Avise o desenvolvimento antes de decidir com estes números.');
    painel.fonte.opp = { lidoEm: titulos.lidoEm, aPagarLidos: titulos.pagar.length, aReceberLidos: titulos.receber.length, janelas: titulos.janelas, ignorados: ign };
  } catch (e) {
    avisos.push(`Não consegui ler o OPP (${e.message}). Os blocos de contas a pagar e a receber ficam vazios: nada aqui foi estimado.`);
  }

  try {
    const fin = await carregarTitulosFinanciamento(opp, hoje, forcar);
    painel.financiamentos = R.montarFinanciamentos(fin.pagar, { hoje, termos: termosFinanciamento(deps.env) });
    painel.financiamentos.truncado = fin.truncado;
    if (fin.truncado) avisos.push('A leitura de empréstimos e financiamentos chegou ao limite de 5.250 registros: pode faltar parcela distante. Confira no OPP.');
  } catch (e) {
    avisos.push(`Não consegui ler os empréstimos e financiamentos no OPP (${e.message}). Nada foi estimado.`);
  }

  try {
    const medicoes = await deps.medicoes(db, {});
    painel.entregas = medicoesDaSemana(medicoes, { hoje, ...periodo });
  } catch (e) {
    avisos.push(`Não consegui calcular as medições da semana (${e.message}).`);
  }

  try {
    painel.saldosOpp = await carregarSaldosOpp(opp, forcar);
  } catch (e) {
    avisos.push(`Não consegui ler os saldos das contas no OPP (${e.message}). Nada foi estimado: confira no OPP.`);
  }

  return painel;
}

function limparCache() { cacheFinanc = { expiraEm: 0, dados: null }; cacheTitulos = { expiraEm: 0, dados: null }; cacheSaldosOpp = { expiraEm: 0, dados: null }; }

module.exports = { ehCartaoDeCredito, motivoForaDaSoma, LIMITE_LEITURA_OPP, montarPainel, hojeFortaleza, medicoesDaSemana, ignorarFornecedores, carregarTitulos, carregarSaldosOpp, limparCache };
