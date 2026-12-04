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

module.exports = { decidirOSNaAprovacao };
