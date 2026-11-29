/**
 * Terceirizar mais de 20% do valor do contrato exige justificativa (decisao do Beto, 29/11/2026). Quando o
 * planejamento do projeto carrega essa justificativa (ressalva ou bypass da Diretoria), o teto esta justificado:
 * nao ha alerta de teto nem bloqueio no modulo Terceirizados. A regra dos 25% do valorRef e outra e fica fora daqui.
 */
function lerDados(plan) {
  try { return typeof plan.Dados_JSON === 'string' ? JSON.parse(plan.Dados_JSON || '{}') : (plan.Dados_JSON || {}); } catch { return {}; }
}

/** O planejamento traz a justificativa de teto? (mesma regra que o servidor usa ao encaminhar para aprovacao) */
function planejamentoJustificado(plan) {
  const d = lerDados(plan);
  const ressalva = d.temRessalva === true && String(d.justificativaRessalva || '').trim().length > 0;
  const bypass = d.bypassDiretoria === true && String(d.justificativaBypass || '').trim().length >= 20;
  return ressalva || bypass;
}

/** Conjunto de ID_Projeto cujo planejamento (de qualquer status, exceto Rejeitado e Arquivado) traz a justificativa. */
function projetosComTetoJustificado(planejamentos) {
  const ids = new Set();
  for (const p of planejamentos || []) {
    if (['Rejeitado', 'Arquivado'].includes(p.Status)) continue;
    if (p.ID_Projeto && planejamentoJustificado(p)) ids.add(p.ID_Projeto);
  }
  return ids;
}

module.exports = { planejamentoJustificado, projetosComTetoJustificado };
