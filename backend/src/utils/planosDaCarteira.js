/**
 * Planos que formam a "carteira aprovada" (decisão do Beto, 06/12/2026): só projeto ATIVO (fora Concluído e Arquivado) e um plano por
 * projeto, com a mesma regra da lista do Planejamento Financeiro (o plano do projeto é o primeiro da tabela; conta se estiver Aprovado).
 * Antes os painéis contavam todo plano com status Aprovado (74) e a lista contava projetos ativos (63): os números não batiam.
 */
const ENCERRADO = new Set(['Concluído', 'Arquivado']);
/** Mesmo recorte de GET /projetos: só projeto ARQ-, INF- ou SAN- (e a exceção do Centro Especializado de Reabilitação). */
const ehProjetoDaLista = (p) => { const nome = String((p && p.Nome) || ''); return /^(ARQ|INF|SAN)-/i.test(nome) || /CENTRO ESPECIALIZADO DE REABILITA/i.test(nome); };
function planosDaCarteira(planejamentos, projetos) {
  const vistos = new Set();
  const planos = [];
  for (const p of projetos || []) {
    if (!p || !p.ID_Projeto || vistos.has(p.ID_Projeto)) continue;
    vistos.add(p.ID_Projeto);
    if (!ehProjetoDaLista(p)) continue;
    if (ENCERRADO.has(String(p.Status || '').trim())) continue;
    const plano = (planejamentos || []).find((pl) => pl.ID_Projeto === p.ID_Projeto);
    if (plano && plano.Status === 'Aprovado') planos.push(plano);
  }
  return planos;
}
module.exports = { planosDaCarteira };
