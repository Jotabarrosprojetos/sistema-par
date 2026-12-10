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

/** Despesa da empresa, sem projeto: todos os centros de custo do lançamento são ADMINISTRATIVO. */
function ehCentroAdministrativo(centros) {
  const lista = (centros || []).filter(Boolean);
  return lista.length > 0 && lista.every((c) => /^administrativ/.test(semAcento(c)));
}

function projetoDoCentro(centro, projetos) {
  const c = semAcento(centro);
  if (!c) return null;
  // igualdade vence; senão o cadastro mais longo que aparece no centro (evita "OBRA 1" casar com "OBRA 10"); empate de tamanho sem igualdade = ambíguo, não classifica
  let melhor = null; let tam = 0; let ambiguo = false;
  for (const p of projetos || []) {
    const k = semAcento(p.Centro_Custo_OPP);
    if (!k) continue;
    if (c === k) return p;
    const casa = new RegExp('(^|[^a-z0-9])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])').test(c);
    if (!casa) continue;
    if (k.length > tam) { melhor = p; tam = k.length; ambiguo = false; } else if (k.length === tam && melhor && semAcento(melhor.Centro_Custo_OPP) !== k) ambiguo = true;
  }
  return ambiguo ? null : melhor;
}

/** { centroCusto, cliente, setor } a partir dos centros do lançamento e dos projetos do Par. */
function classificar(centros, projetos) {
  const lista = centros || [];
  if (ehCentroAdministrativo(lista)) return { centroCusto: lista.join(' + '), cliente: 'Empresa (administrativo)', setor: 'Administrativo' };
  const achados = lista.map((c) => projetoDoCentro(c, projetos));
  const unico = (campo) => {
    const valores = [...new Set(achados.map((p) => (p ? String(p[campo] || '').trim() : '')))];
    if (valores.length === 1) return valores[0];
    return lista.length > 1 ? 'Vários' : '';
  };
  return { centroCusto: lista.join(' + '), cliente: unico('Cliente'), setor: unico('Setor') };
}

module.exports = { ehCentroAdministrativo, centrosDoLancamento, classificar, projetoDoCentro };
