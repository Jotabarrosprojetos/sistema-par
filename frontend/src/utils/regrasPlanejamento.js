// Espelho de backend/src/utils/regrasPlanejamento.js (Beto, 10/12/2026): regras do planejamento por data de criação do plano.
// v1 (antes de 10/12/2026): margem 23%, custo de produção até 30% com as despesas gerais dentro, despesas gerais até 7,5%.
// v2 (a partir de 10/12/2026): custos diretos até 36% sem as despesas gerais, despesas gerais até 2% (Reserva de Contingência), margem 23%.
// v3 (a partir de 01/01/2027): como a v2, margem mínima 25%. O replanejamento mantém a data de criação, então mantém as regras do plano inicial.
export const NOVAS_REGRAS_DESDE = '2026-12-10'
export const MARGEM_25_DESDE = '2027-01-01'

const diaDe = (v) => { const s = String(v || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null }

export function regrasDoPlano(criadoEm, hojeISO) {
  const dia = diaDe(criadoEm) || diaDe(hojeISO) || new Date().toISOString().slice(0, 10)
  if (dia < NOVAS_REGRAS_DESDE) return { versao: 'v1', margemMinima: 23, tetoCustoProducao: 30, despesasGeraisNoCustoDireto: true, tetoDespesasGerais: 7.5 }
  const v3 = dia >= MARGEM_25_DESDE
  return { versao: v3 ? 'v3' : 'v2', margemMinima: v3 ? 25 : 23, tetoCustoProducao: 36, despesasGeraisNoCustoDireto: false, tetoDespesasGerais: 2 }
}
