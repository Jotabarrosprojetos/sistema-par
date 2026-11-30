// Ligação de um lançamento do OPP (campo Profissional = nome do centro de custo) ao centro de custo de um projeto.
// Regra de 30/11/2026: lançamento sem centro de custo (tesouraria, cartão, banco) não pertence a projeto nenhum.
// Antes, o texto vazio "estava contido" em qualquer nome e os mesmos lançamentos apareciam em todos os projetos.
function lancamentoDoCentroDeCusto(profissional, centroCusto) {
  const prof = String(profissional || '').toLowerCase().trim();
  const cc = String(centroCusto || '').toLowerCase().trim();
  if (!prof || !cc) return false;
  return prof === cc || prof.includes(cc) || (prof.length > 4 && cc.includes(prof));
}

module.exports = { lancamentoDoCentroDeCusto };
