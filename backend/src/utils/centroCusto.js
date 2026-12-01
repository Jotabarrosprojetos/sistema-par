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
 * Com o ID do centro de custo do plano E a cópia já preenchida com IDs (a sincronização grava ID_Centro_Custo_OPP),
 * liga pelo ID: exato. Enquanto a cópia não tem IDs (antes da primeira sincronização depois da mudança de 30/11/2026)
 * ou o plano não tem o ID, cai para a regra por nome. Devolve também por qual via ligou.
 */
function lancamentosDoProjeto(financeiro, { idCentroCusto, nomeCentroCusto }) {
  const id = String(idCentroCusto || '').trim();
  const copiaTemIds = financeiro.some((r) => String(r.ID_Centro_Custo_OPP || '').trim() !== '');
  if (id && copiaTemIds) {
    return { via: 'id', linhas: financeiro.filter((r) => String(r.ID_Centro_Custo_OPP || '').trim() === id) };
  }
  const nome = String(nomeCentroCusto || '').toLowerCase().trim();
  return { via: 'nome', linhas: !nome ? [] : financeiro.filter((r) => lancamentoDoCentroDeCusto(r.Profissional, nome)) };
}

module.exports = { lancamentoDoCentroDeCusto, lancamentosDoProjeto };
