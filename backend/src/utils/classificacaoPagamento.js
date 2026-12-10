// Classificação de um título a pagar para agrupar e filtrar a lista de pagamentos (Beto, 10/12/2026):
// fornecedor, categoria, centro de custo, cliente e setor. Cliente e setor vêm do projeto cadastrado no Par cujo
// "Centro de custo no OPP" aparece no centro de custo do título. Sem correspondência, o campo fica vazio (a tela mostra "Sem informação").
// Lançamento rateado entre vários centros: o centro de custo lista todos; cliente e setor só se todos apontarem para o mesmo, senão "Vários".

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Centros de custo do lançamento cru do OPP: o array de rateio (desc_centro_custos) ou o campo do cabeçalho. */
function centrosDoLancamento(raw) {
  if (!raw) return [];
  if (Array.isArray(raw.centro_custo) && raw.centro_custo.length) return [...new Set(raw.centro_custo.map((l) => String(l.desc_centro_custos || '').trim()).filter(Boolean))];
  const t = String(raw.centro_custos_pag || '').trim();
  return t ? [t] : [];
}

function projetoDoCentro(centro, projetos) {
  const c = semAcento(centro);
  if (!c) return null;
  return (projetos || []).find((p) => { const k = semAcento(p.Centro_Custo_OPP); return k && (c === k || c.includes(k) || (k.includes(c) && c.length > 4)); }) || null;
}

/** { centroCusto, cliente, setor } a partir dos centros do lançamento e dos projetos do Par. */
function classificar(centros, projetos) {
  const lista = centros || [];
  const achados = lista.map((c) => projetoDoCentro(c, projetos));
  const unico = (campo) => {
    const valores = [...new Set(achados.map((p) => (p ? String(p[campo] || '').trim() : '')))];
    if (valores.length === 1) return valores[0];
    return lista.length > 1 ? 'Vários' : '';
  };
  return { centroCusto: lista.join(' + '), cliente: unico('Cliente'), setor: unico('Setor') };
}

module.exports = { centrosDoLancamento, classificar, projetoDoCentro };
