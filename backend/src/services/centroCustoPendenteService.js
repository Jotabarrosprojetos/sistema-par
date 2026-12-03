/**
 * Liga ao ID do OPP os planejamentos que foram aprovados só com o nome do centro de custo (decisão do Beto, 03/12/2026:
 * o Financeiro cria o centro de custo no OPP depois da aprovação). Roda na conferência diária (06h30 de Fortaleza).
 * Só liga com nome igual e único; nome ausente, parecido ou repetido continua pendente. Nunca troca um ID já gravado.
 */
const { nomeDoCentroDeCusto, resolverCentroDeCusto, temCentroDeCusto } = require('../utils/regrasAprovacao');

async function ligarCentrosPendentes(db, oppRequest) {
  const pendentes = await db.findRows('Planejamentos', (p) => p.Status === 'Aprovado' && !temCentroDeCusto(p) && nomeDoCentroDeCusto(p));
  if (!pendentes.length) return { pendentes: 0, ligados: 0, aindaPendentes: 0 };
  const r = await oppRequest('GET', '/centros-custo?limit=500');
  const lista = Array.isArray(r) ? r : (r?.data || []);
  let ligados = 0;
  for (const plan of pendentes) {
    const achado = resolverCentroDeCusto(lista, nomeDoCentroDeCusto(plan));
    if (!achado.ok) continue;
    await db.updateRowById('Planejamentos', 'ID', plan.ID, { ...plan, ID_Centro_Custo_OPP: achado.id });
    ligados += 1;
  }
  return { pendentes: pendentes.length, ligados, aindaPendentes: pendentes.length - ligados };
}

module.exports = { ligarCentrosPendentes };
