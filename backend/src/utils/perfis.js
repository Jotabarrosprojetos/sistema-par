/**
 * Quem pode o que, pelo perfil CADASTRADO (decisão do Beto, 01/12/2026).
 *
 * Com a fase 1 de segurança, Financeiro e Diretoria entram como "Admin" no token (`perfil`), então o perfil do
 * token não distingue quem é quem. O que vale para decisões da Diretoria é o `perfilCadastro`, gravado no token no
 * login. Sem ele (token antigo), vale o `perfil` do token, que para Financeiro e Diretoria é "Admin": por isso um
 * token antigo NÃO aprova nada até a pessoa entrar de novo (falha para o lado seguro).
 */

function perfilCadastroDe(user) {
  return (user && (user.perfilCadastro || user.perfil)) || '';
}

/** Aprovar ou rejeitar planejamento financeiro: só Diretoria cadastrada (Admin de TI, Financeiro, PO e Coordenador não). */
function podeDecidirPlanejamento(user) {
  return perfilCadastroDe(user) === 'Diretoria';
}

/**
 * Responde 403 e devolve true se o usuário não pode decidir o planejamento. Quem chama faz `if (negarSeNaoDiretoria(req, res)) return;`.
 */
function negarSeNaoDiretoria(req, res, texto) {
  if (podeDecidirPlanejamento(req.user)) return false;
  // `texto` ({ mensagem, codigo }) deixa outras rotas só da Diretoria (ex.: correção do centro de custo) dizerem o que de fato negam.
  res.status(403).json({
    error: texto?.mensagem || 'Só a Diretoria aprova ou rejeita planejamento financeiro. Se você é da Diretoria e vê esta mensagem, saia e entre de novo no Par.',
    codigo: texto?.codigo || 'SO_DIRETORIA_DECIDE',
  });
  return true;
}

/**
 * Reabrir plano aprovado para replanejar (acao "replanejamento", ou aprovar/rejeitar sobre plano já Aprovado): PO e Diretoria
 * (decisão do Beto, 01/12/2026; antes valia "qualquer cargo", inclusive Financeiro e Coordenador).
 */
function podeReabrirPlanejamento(user) {
  return ['PO', 'Diretoria'].includes(perfilCadastroDe(user));
}

function negarSeNaoPodeReabrir(req, res) {
  if (podeReabrirPlanejamento(req.user)) return false;
  res.status(403).json({
    error: 'Só o PO ou a Diretoria reabre um planejamento aprovado para replanejar. Se você é uma dessas pessoas e vê esta mensagem, saia e entre de novo no Par.',
    codigo: 'SO_PO_OU_DIRETORIA_REABRE',
  });
  return true;
}

module.exports = { perfilCadastroDe, podeDecidirPlanejamento, negarSeNaoDiretoria, podeReabrirPlanejamento, negarSeNaoPodeReabrir };
