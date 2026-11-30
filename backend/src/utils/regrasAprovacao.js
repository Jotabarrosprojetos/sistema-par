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
// Comissão é regra fixa de 7,5% (3 diretores a 2%, PO 1%, líder técnico 0,5%), decisão do Beto em 30/11/2026.
// O servidor grava sempre este valor: nenhum cliente, tela antiga ou chamada direta muda a comissão.
const COMISSAO_FIXA_PERC = 7.5;

function dadosSeguros(corpo, planoExistente) {
  const dados = { ...(corpo || {}) };
  dados.comissaoPerc = COMISSAO_FIXA_PERC;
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

/**
 * Aprovar exige o centro de custo do OPP no plano (decisão do Beto, 25/11/2026; confirmada para publicação em 30/11).
 * A O.S. não é exigida: ela só nasce depois do planejamento financeiro. Olha a coluna do plano e, por segurança, o Dados_JSON.
 */
function temCentroDeCusto(plano) {
  if (!plano) return false;
  const coluna = String(plano.ID_Centro_Custo_OPP == null ? '' : plano.ID_Centro_Custo_OPP).trim();
  if (coluna) return true;
  const dados = lerJson(plano.Dados_JSON);
  return String(dados.idCentroCustoOpp == null ? '' : dados.idCentroCustoOpp).trim() !== '';
}

module.exports = { COMISSAO_FIXA_PERC, STATUS_PERMITIDOS_NO_CORPO, statusPermitidoNoCorpo, dadosSeguros, camposDescartados, bloqueiaAutoAprovacao, temCentroDeCusto };
