/**
 * Regras do planejamento financeiro por data de criação do plano (Beto, 10/12/2026).
 * O plano guarda `Criado_Em` e o replanejamento preserva esse campo, então um projeto já planejado que volta para
 * replanejamento mantém as regras do planejamento inicial.
 *
 *  - v1 (criados antes de 10/12/2026): margem mínima 23%; custo de produção (terceirizados + equipe + despesas internas + despesas gerais) até 30%;
 *    despesas gerais até 7,5% (conferido só na tela).
 *  - v2 (criados de 10/12/2026 em diante): custos diretos (terceirizados + equipe + despesas internas) até 36%, o que sobra vira lucro;
 *    despesas gerais saem do custo direto e entram na Reserva de Contingência, teto de 2% do contrato; margem mínima 23%.
 *  - v3 (criados de 01/01/2027 em diante): como a v2, com margem mínima de 25%.
 * As datas são constantes para a Diretoria poder mudá-las num só lugar.
 */
const NOVAS_REGRAS_DESDE = '2026-12-10';
const MARGEM_25_DESDE = '2027-01-01';

function diaDe(criadoEm) {
  const s = String(criadoEm || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/** @param criadoEm ISO do plano (Criado_Em). Sem data = plano novo (regras vigentes hoje). */
function regrasDoPlano(criadoEm, hojeISO) {
  const dia = diaDe(criadoEm) || diaDe(hojeISO) || new Date().toISOString().slice(0, 10);
  if (dia < NOVAS_REGRAS_DESDE) {
    return { versao: 'v1', margemMinima: 23, tetoCustoProducao: 30, despesasGeraisNoCustoDireto: true, tetoDespesasGerais: 7.5 };
  }
  return { versao: dia >= MARGEM_25_DESDE ? 'v3' : 'v2', margemMinima: dia >= MARGEM_25_DESDE ? 25 : 23, tetoCustoProducao: 36, despesasGeraisNoCustoDireto: false, tetoDespesasGerais: 2 };
}

module.exports = { regrasDoPlano, NOVAS_REGRAS_DESDE, MARGEM_25_DESDE };
