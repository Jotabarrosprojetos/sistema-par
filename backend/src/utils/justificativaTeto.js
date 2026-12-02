/**
 * Terceirizar mais de 20% do valor do contrato exige justificativa da Diretoria (decisao do Beto, 29/11/2026:
 * "da diretoria, no caso, minha ou do Claudio"). A autorizacao e gravada no planejamento quando a Diretoria o aprova
 * (`_autorizacaoTeto` em Dados_JSON, ver handleAprovar em routes/planejamento.js). Com ela, o teto esta justificado:
 * nao ha alerta de teto nem bloqueio no modulo Terceirizados. Ressalva do planejador sozinha NAO basta: ela deixa
 * o plano seguir para aprovacao, mas quem autoriza e a Diretoria. A regra dos 25% do valorRef e outra e fica fora daqui.
 */
const PERFIS_DIRETORIA = ['Admin', 'Diretoria'];

/**
 * Quem pode autorizar o teto: o perfil CADASTRADO e Diretoria ou Admin. Com a fase 1 de seguranca, Financeiro e Diretoria
 * entram como "Admin" no login (acesso total as telas), entao o perfil efetivo nao distingue quem e Diretoria: usa-se
 * `perfilCadastro`, gravado no token. Sem ele (token antigo), vale o perfil do token.
 */
function perfilPodeAutorizarTeto(user) {
  return ((user && (user.perfilCadastro || user.perfil)) || '') === 'Diretoria'; // Admin de TI não autoriza (Beto, 01/12/2026)
}

function lerDados(plan) {
  try { return typeof plan.Dados_JSON === 'string' ? JSON.parse(plan.Dados_JSON || '{}') : (plan.Dados_JSON || {}); } catch { return {}; }
}

/** O planejamento esta aprovado e traz a autorizacao da Diretoria para o teto? */
function planejamentoJustificado(plan) {
  if (plan.Status !== 'Aprovado') return false;
  const a = lerDados(plan)._autorizacaoTeto;
  return !!a && PERFIS_DIRETORIA.includes(a.perfil) && String(a.justificativa || '').trim().length >= 20;
}

/** Conjunto de ID_Projeto cujo planejamento aprovado traz a autorizacao da Diretoria. */
function projetosComTetoJustificado(planejamentos) {
  const ids = new Set();
  for (const p of planejamentos || []) {
    if (p.ID_Projeto && planejamentoJustificado(p)) ids.add(p.ID_Projeto);
  }
  return ids;
}

module.exports = { perfilPodeAutorizarTeto, planejamentoJustificado, projetosComTetoJustificado, PERFIS_DIRETORIA };
