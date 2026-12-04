/**
 * O que fazer com a O.S. do OPP na hora de aprovar um planejamento (Beto, 04/12/2026, caminho 3).
 *
 * Antes, plano sem O.S. gravada sempre criava uma O.S. nova no OPP, mesmo quando o Financeiro já tinha lançado a O.S. e os
 * títulos no centro de custo do projeto: a O.S. saía duplicada. Agora a cadeia centro de custo -> títulos -> "OS - parcela"
 * (a mesma da tela Vincular O.S.) decide:
 *   - já tem O.S. gravada            -> 'manter';
 *   - títulos do centro apontam UMA  -> 'ligar' essa O.S. (não cria);
 *   - títulos apontam várias, ou existem títulos que não dá para ler com certeza, ou o OPP não respondeu
 *                                     -> 'nao-criar' (não cria e não liga; o Financeiro escolhe no Vincular O.S.);
 *   - centro de custo sem título ou sem centro ligado ainda -> 'criar' (não há O.S. visível no OPP).
 */
const { sugerirPorCentroDeCusto } = require('./sugestaoOS');

const SEM_O_QUE_LER = ['Projeto sem centro de custo ligado', 'Nenhum título no OPP neste centro de custo'];

/**
 * @param plan      planejamento (com ID_Centro_Custo_OPP já ligado, se houver)
 * @param titulos   contas a receber do OPP (array) ou null se o OPP não respondeu
 */
function decidirOSNaAprovacao(plan, titulos) {
  const gravada = String(plan.Nr_OS_OPP == null ? '' : plan.Nr_OS_OPP).trim();
  if (gravada) return { acao: 'manter', os: gravada };
  if (!Array.isArray(titulos)) return { acao: 'nao-criar', motivo: 'OPP indisponível: não dá para saber se a O.S. já existe' };
  const s = sugerirPorCentroDeCusto([plan], titulos)[plan.ID] || {};
  if (Array.isArray(s.os)) {
    if (s.os.length === 1) return { acao: 'ligar', os: s.os[0], titulos: s.titulos };
    return { acao: 'nao-criar', motivo: `Os títulos do centro de custo apontam várias O.S. (${s.os.join(', ')})` };
  }
  if (SEM_O_QUE_LER.includes(s.semSugestao)) return { acao: 'criar' };
  return { acao: 'nao-criar', motivo: s.semSugestao || 'Títulos do centro de custo sem leitura segura' };
}

/**
 * Lê as contas a receber do OPP para decidir a O.S. Devolve a lista, ou null quando não dá para ter certeza
 * (OPP com erro, demora além do prazo ou mais títulos que o limite de páginas): nesses casos a decisão é 'nao-criar'.
 */
async function lerTitulosParaDecidir(oppRequest, { timeoutMs = 25000, tamanhoPagina = 250, maxPaginas = 21 } = {}) {
  let relogio;
  const prazo = new Promise((_, rej) => { relogio = setTimeout(() => rej(new Error(`OPP não respondeu em ${Math.round(timeoutMs / 1000)}s`)), timeoutMs); });
  const ler = (async () => {
    const todos = [];
    for (let pagina = 0; pagina < maxPaginas; pagina++) {
      const r = await oppRequest('GET', `/contas-receber?limit=${tamanhoPagina}&offset=${pagina * tamanhoPagina}&lixeira=Nao`);
      const lista = Array.isArray(r) ? r : (r?.data || []);
      todos.push(...lista);
      if (lista.length < tamanhoPagina) return todos;
    }
    throw new Error(`mais de ${maxPaginas * tamanhoPagina} títulos no OPP: leitura incompleta`);
  })();
  ler.catch(() => {}); // se o prazo vencer primeiro, o erro tardio da leitura não vira exceção solta
  try { return await Promise.race([ler, prazo]); } finally { clearTimeout(relogio); }
}

module.exports = { decidirOSNaAprovacao, lerTitulosParaDecidir };
