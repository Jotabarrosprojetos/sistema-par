/**
 * Regras de aprovação do planejamento que não dependem de banco (decisões do Beto, 30/11/2026, revisão da fase 1):
 * - o corpo do POST /api/planejamento só pode pedir Rascunho, Em Elaboração ou Pendente Aprovação; Aprovado só nasce
 *   em /aprovar, que checa teto, comentário e perfil;
 * - `_autorizacaoTeto` e `_baseline` são gravados só pelo servidor: o que vier do cliente é descartado;
 * - quem criou o plano não o aprova, salvo Diretoria ou Admin cadastrado (usa `perfilCadastro` do token).
 */
const { perfilPodeAutorizarTeto } = require('./justificativaTeto');

const STATUS_PERMITIDOS_NO_CORPO = ['Rascunho', 'Em Elaboração', 'Pendente Aprovação'];

function statusPermitidoNoCorpo(status) {
  return STATUS_PERMITIDOS_NO_CORPO.includes(status || 'Rascunho');
}

function lerJson(texto) {
  try { return typeof texto === 'string' ? JSON.parse(texto || '{}') : (texto || {}); } catch { return {}; }
}

/**
 * Dados que vão para Dados_JSON: o corpo do cliente sem os campos do servidor. `_baseline` é preservado do que já
 * estava gravado (se houver); `_autorizacaoTeto` não passa adiante, porque o plano editado precisa de nova aprovação.
 */
function dadosSeguros(corpo, planoExistente) {
  const dados = { ...(corpo || {}) };
  delete dados._autorizacaoTeto;
  delete dados._baseline;
  const anterior = planoExistente ? lerJson(planoExistente.Dados_JSON) : {};
  if (anterior._baseline !== undefined) dados._baseline = anterior._baseline;
  return dados;
}

/** Campos do servidor que o cliente mandou e que foram descartados (para avisar quem enviou). */
function camposDescartados(corpo) {
  return ['_autorizacaoTeto', '_baseline'].filter((c) => corpo && Object.prototype.hasOwnProperty.call(corpo, c));
}

/** true se o usuário está tentando aprovar o plano que ele mesmo criou e não tem exceção. */
function bloqueiaAutoAprovacao(plano, user) {
  if (!plano || !user) return false;
  if (!plano.Criado_Por || String(plano.Criado_Por) !== String(user.id)) return false;
  return !perfilPodeAutorizarTeto(user);
}

module.exports = { STATUS_PERMITIDOS_NO_CORPO, statusPermitidoNoCorpo, dadosSeguros, camposDescartados, bloqueiaAutoAprovacao };
