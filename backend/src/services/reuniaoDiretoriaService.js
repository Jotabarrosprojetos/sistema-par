/**
 * Painel da reunião da diretoria (Beto, 01/12/2026). Junta o que o OPP devolve (a pagar e a receber), as medições do Par e os
 * saldos lançados à mão, nos blocos que a diretoria olha toda semana. A lógica está em utils/reuniaoDiretoria.js (pura e testada);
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
let cacheSaldosOpp = { expiraEm: 0, dados: null };
async function carregarSaldosOpp(opp, forcar = false) {
  if (!forcar && cacheSaldosOpp.dados && cacheSaldosOpp.expiraEm > Date.now()) return cacheSaldosOpp.dados;
  const contas = [];
  for (let offset = 0, pagina = 0; pagina < 20; pagina++, offset += 250) {
    const r = await opp.oppRequest('GET', `/saldo-bancos?limit=250&offset=${offset}`);
    const itens = lista(r);
    for (const b of itens) {
      if (String(b.lixeira || '').toLowerCase().startsWith('s')) continue;
      contas.push({ id: String(b.id_banco_cad || ''), nome: String(b.nome_banco_cad || '').trim() || '(sem nome)', saldoCentavos: R.centavos(b.saldo == null || b.saldo === '' ? 0 : b.saldo), atualizadoEm: b.data_mod_banco || '' });
    }
    if (itens.length < 250) break;
  }
  contas.sort((a, b) => a.nome.localeCompare(b.nome));
  const dados = { lidoEm: new Date().toISOString(), contas, totalCentavos: contas.reduce((t, c) => t + c.saldoCentavos, 0) };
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

/** Último saldo lançado de cada conta (e a data do lançamento). */
function ultimosSaldos(linhas) {
  const porConta = new Map();
  for (const l of linhas || []) {
    const conta = String(l.Conta || '').trim();
    if (!conta) continue;
    const atual = porConta.get(conta);
    if (!atual || String(l.Lancado_Em || '') > String(atual.Lancado_Em || '')) porConta.set(conta, l);
  }
  return [...porConta.values()]
    .map((l) => ({ conta: l.Conta, data: l.Data || '', saldoCentavos: Number(l.Saldo_Centavos) || 0, observacao: l.Observacao || '', lancadoPor: l.Lancado_Por || '', lancadoEm: l.Lancado_Em || '' }))
    .sort((a, b) => a.conta.localeCompare(b.conta));
}

/**
 * Monta o painel. `deps` existe para teste: { db, opp, medicoes (função), agora }.
 */
async function montarPainel({ de, ate, forcar = false }, deps) {
  const { db, opp } = deps;
  const hoje = hojeFortaleza(deps.agora);
  const periodo = { de: de || R.periodoPadrao(hoje).de, ate: ate || R.periodoPadrao(hoje).ate };
  const avisos = [];
  const painel = { hoje, periodo, geradoEm: new Date().toISOString(), avisos, pagar: null, receber: null, proximoMes: null, entregas: null, saldos: [], saldosOpp: null, fonte: {} };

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

  try {
    painel.saldos = ultimosSaldos(await db.readSheet('Reuniao_Saldos'));
  } catch (e) {
    avisos.push('Saldos lançados à mão ainda não disponíveis (tabela não criada).');
  }
  return painel;
}

function limparCache() { cacheTitulos = { expiraEm: 0, dados: null }; cacheSaldosOpp = { expiraEm: 0, dados: null }; }

module.exports = { LIMITE_LEITURA_OPP, montarPainel, hojeFortaleza, medicoesDaSemana, ultimosSaldos, ignorarFornecedores, carregarTitulos, carregarSaldosOpp, limparCache };
