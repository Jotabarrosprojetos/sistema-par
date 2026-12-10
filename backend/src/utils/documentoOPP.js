// O n_documento_rec do Contas a Receber do OPP vem como "O.S. - parcela" (ex.: "78 - 1"), não como nota fiscal (dado real, 10/12/2026).
// Regra estreita: só é documento do OPP quando a base antes do hífen é a O.S. (ou OC) da própria linha e a parcela tem 1 a 2 dígitos.
// "503 - 1" numa linha sem O.S. 503 continua valendo como NF, porque o OPP também pode gravar "NF - parcela".
const so = (v) => String(v == null ? '' : v).replace(/\D/g, '').replace(/^0+/, '');

function ehDocumentoOPP(m) {
  const mt = /^(\d+)\s*-\s*(\d{1,2})$/.exec(String((m && m.Nr_NF) || '').trim());
  if (!mt) return false;
  const base = so(mt[1]);
  return !!base && (base === so(m.Nr_OS_OPP) || base === so(m.OC));
}

/** Acrescenta Doc_OPP (documento do OPP) e Nota_Fiscal (só NF de verdade). Nr_NF segue como veio, para quem já o lê. */
function comDocumentoOPP(m) {
  const doc = ehDocumentoOPP(m);
  const nr = String((m && m.Nr_NF) || '').trim();
  return { ...m, Doc_OPP: doc ? nr : '', Nota_Fiscal: doc ? '' : nr };
}

module.exports = { ehDocumentoOPP, comDocumentoOPP };
