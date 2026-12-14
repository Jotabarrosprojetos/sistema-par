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
// Linha de corte mudada pelo Beto em 14/12/2026: de 10/12/2026 para 05/01/2027, junto com a margem de 25%. Com as duas datas iguais,
// os planos são v1 (antes de 05/01/2027) ou v3 (de 05/01/2027 em diante); a v2 só volta se as datas ficarem diferentes. Mudar as DUAS juntas.
const NOVAS_REGRAS_DESDE = '2027-01-05';
const MARGEM_25_DESDE = '2027-01-05';

/** Dia (AAAA-MM-DD) no fuso de Fortaleza. Data com hora é convertida (Criado_Em vem em UTC); só o dia vale como está. */
function diaDe(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/**
 * @param criadoEm Criado_Em do plano. Vazio/nulo = plano novo (vale a regra do dia). Preenchido mas ilegível = plano antigo (v1):
 * um plano que já existe nunca muda de regra por causa de uma data mal gravada.
 */
function regrasDoPlano(criadoEm, hojeISO) {
  const temData = String(criadoEm == null ? '' : criadoEm).trim() !== '';
  const dia = temData ? (diaDe(criadoEm) || '1900-01-01') : (diaDe(hojeISO) || diaDe(new Date().toISOString()));
  if (dia < NOVAS_REGRAS_DESDE) {
    return { versao: 'v1', margemMinima: 23, tetoCustoProducao: 30, despesasGeraisNoCustoDireto: true, tetoDespesasGerais: 7.5 };
  }
  return { versao: dia >= MARGEM_25_DESDE ? 'v3' : 'v2', margemMinima: dia >= MARGEM_25_DESDE ? 25 : 23, tetoCustoProducao: 36, despesasGeraisNoCustoDireto: false, tetoDespesasGerais: 2 };
}

module.exports = { regrasDoPlano, NOVAS_REGRAS_DESDE, MARGEM_25_DESDE };
