// Ligação de um lançamento do OPP (campo Profissional = nome do centro de custo) ao centro de custo de um projeto.
// Regra de 30/11/2026: lançamento sem centro de custo (tesouraria, cartão, banco) não pertence a projeto nenhum.
// Antes, o texto vazio "estava contido" em qualquer nome e os mesmos lançamentos apareciam em todos os projetos.
function lancamentoDoCentroDeCusto(profissional, centroCusto) {
  const prof = String(profissional || '').toLowerCase().trim();
  const cc = String(centroCusto || '').toLowerCase().trim();
  if (!prof || !cc) return false;
  return prof === cc || prof.includes(cc) || (prof.length > 4 && cc.includes(prof));
}

/**
 * Lançamentos de um projeto na cópia local do OPP (Financeiro_OPP).
 * Com o ID do centro de custo no plano e a cópia já com IDs (a sincronização grava ID_Centro_Custo_OPP), liga pelo ID:
 * exato. A decisão é por tipo (Receita e Despesa), para um tipo sem ID não sumir só porque o outro tem.
 * Lançamento sem ID (id 0 no OPP) só entra se o nome do centro de custo for IGUAL ao do plano (nunca por "contém").
 * Enquanto a cópia não tem IDs (antes da primeira sincronização depois de 30/11/2026) ou o plano não tem o ID,
 * vale a regra por nome (sem lançamento vazio). Devolve também por qual via ligou.
 */
function lancamentosDoProjeto(financeiro, { idCentroCusto, nomeCentroCusto }) {
  const id = String(idCentroCusto || '').trim();
  const nome = String(nomeCentroCusto || '').toLowerCase().trim();
  const temId = (r) => String(r.ID_Centro_Custo_OPP || '').trim() !== '';
  const tiposComIds = new Set(financeiro.filter(temId).map((r) => r.Tipo));
  if (!id || tiposComIds.size === 0) {
    return { via: 'nome', linhas: !nome ? [] : financeiro.filter((r) => lancamentoDoCentroDeCusto(r.Profissional, nome)) };
  }
  const linhas = financeiro.filter((r) => {
    if (!tiposComIds.has(r.Tipo)) return !!nome && lancamentoDoCentroDeCusto(r.Profissional, nome); // tipo sem IDs: regra por nome
    if (temId(r)) return String(r.ID_Centro_Custo_OPP).trim() === id;
    return !!nome && String(r.Profissional || '').toLowerCase().trim() === nome; // sem ID: só nome igual
  });
  return { via: 'id', linhas };
}

module.exports = { lancamentoDoCentroDeCusto, lancamentosDoProjeto };
