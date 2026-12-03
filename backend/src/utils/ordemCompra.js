/** Resumo de uma ordem de compra do OPP a partir do mapa OC -> { total, pago, situacao, fornecedor } (aba OrdensCompra_OPP). */
function resumoDaOC(porOC, oc) {
  const id = String(oc == null ? '' : oc).trim();
  if (!id) return { encontrada: false, oc: '' };
  const x = (porOC || {})[id];
  if (!x) return { encontrada: false, oc: id };
  const total = Number(x.total) || 0; const pago = Number(x.pago) || 0;
  return { encontrada: true, oc: id, total, pago, aPagar: Math.max(0, Math.round((total - pago) * 100) / 100), situacao: x.situacao || '', fornecedor: x.fornecedor || '' };
}
module.exports = { resumoDaOC };
