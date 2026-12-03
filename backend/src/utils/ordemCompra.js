/** Resumo de uma ordem de compra do OPP a partir do mapa OC -> { total, pago, situacao, fornecedor } (aba OrdensCompra_OPP). */
function resumoDaOC(porOC, oc) {
  const id = String(oc == null ? '' : oc).trim();
  if (!id) return { encontrada: false, oc: '' };
  const x = (porOC || {})[id];
  if (!x) return { encontrada: false, oc: id };
  const total = Number(x.total) || 0; const pago = Number(x.pago) || 0;
  return { encontrada: true, oc: id, total, pago, aPagar: Math.max(0, Math.round((total - pago) * 100) / 100), situacao: x.situacao || '', fornecedor: x.fornecedor || '' };
}
/**
 * O PO só consulta ordem de compra que está gravada num plano APROVADO de projeto do setor dele (idsVisiveis = Set de projetos; null = sem restrição).
 * Só o plano aprovado conta porque o PO não consegue aprovar plano (o corpo do POST não aceita 'Aprovado'): se bastasse gravar rascunho com um número de OC,
 * ele varreria os números sequenciais e leria valores de outros setores.
 */
function ordemCompraPermitida(planos, idsVisiveis, oc) {
  if (!idsVisiveis) return true;
  const id = String(oc == null ? '' : oc).trim();
  if (!id) return false;
  for (const p of planos || []) {
    if (!idsVisiveis.has(p.ID_Projeto)) continue;
    if (String(p.Status || '').trim().toLowerCase() !== 'aprovado') continue;
    let d = {};
    try { d = typeof p.Dados_JSON === 'string' ? JSON.parse(p.Dados_JSON || '{}') : (p.Dados_JSON || {}); } catch { d = {}; }
    if ((d.terceirizados || []).some((t) => String(t && t.ordemCompra != null ? t.ordemCompra : '').trim() === id)) return true;
  }
  return false;
}

module.exports = { resumoDaOC, ordemCompraPermitida };
