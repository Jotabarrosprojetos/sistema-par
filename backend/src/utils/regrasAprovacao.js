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

/** Nome do centro de custo digitado no plano (coluna ou Dados_JSON). */
function nomeDoCentroDeCusto(plano) {
  if (!plano) return '';
  const coluna = String(plano.Nr_Contrato_OS == null ? '' : plano.Nr_Contrato_OS).trim();
  if (coluna) return coluna;
  const dados = lerJson(plano.Dados_JSON);
  return String(dados.nrContratoOS == null ? '' : dados.nrContratoOS).trim();
}

function normalizarNomeCC(texto) {
  return String(texto == null ? '' : texto).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
}

/**
 * Liga o nome digitado ao ID do OPP sem exigir clique em sugestão (decisão do Beto, 03/12/2026: o padrão de nome dos PO já existe).
 * Só vale nome IGUAL (sem diferenciar maiúscula, acento e espaço repetido) e único. Nada de "contém": parecido não liga.
 * lista = itens do OPP com id_centro_custos e desc_centro_custos. Devolve { ok:true, id, nome } ou { ok:false, motivo }.
 */
function resolverCentroDeCusto(lista, nome) {
  const alvo = normalizarNomeCC(nome);
  if (!alvo) return { ok: false, motivo: 'SEM_NOME' };
  const iguais = (Array.isArray(lista) ? lista : []).filter((c) => c && normalizarNomeCC(c.desc_centro_custos) === alvo && !['', '0'].includes(String(c.id_centro_custos == null ? '' : c.id_centro_custos).trim()));
  if (iguais.length === 0) return { ok: false, motivo: 'NAO_ENCONTRADO' };
  const ids = new Set(iguais.map((c) => String(c.id_centro_custos)));
  if (ids.size > 1) return { ok: false, motivo: 'AMBIGUO' };
  return { ok: true, id: [...ids][0], nome: iguais[0].desc_centro_custos };
}

/**
 * Centro de custo já ligado ao OPP não muda mais (decisão do Beto, 03/12/2026): devolve os dados com nome e ID do plano
 * existente no lugar do que o cliente mandou. Plano sem ID ligado segue editável. Não altera o objeto recebido.
 */
function aplicarTravaCentroCusto(dados, existente) {
  const saida = { ...(dados || {}) };
  if (!existente || !temCentroDeCusto(existente)) return saida;
  const id = String(existente.ID_Centro_Custo_OPP == null ? '' : existente.ID_Centro_Custo_OPP).trim() || String(lerJson(existente.Dados_JSON).idCentroCustoOpp || '').trim();
  const nome = nomeDoCentroDeCusto(existente);
  if (nome) saida.nrContratoOS = nome;
  if (id) saida.idCentroCustoOpp = id;
  return saida;
}

/**
 * Plano (de outro projeto) que já usa este ID de centro de custo do OPP, ou null. Dois planos no mesmo ID contariam o realizado em dobro
 * em Medições, Baseline x Real e Dashboard (revisão de 03/12/2026). `planos` = lista de planejamentos; ignora o do próprio projeto.
 */
function planoQueUsaOCentroDeCusto(planos, id, idProjetoAtual) {
  const alvo = String(id == null ? '' : id).trim();
  if (!alvo) return null;
  for (const p of Array.isArray(planos) ? planos : []) {
    if (!p || (idProjetoAtual && p.ID_Projeto === idProjetoAtual)) continue;
    const doPlano = String(p.ID_Centro_Custo_OPP == null ? '' : p.ID_Centro_Custo_OPP).trim() || String(lerJson(p.Dados_JSON).idCentroCustoOpp || '').trim();
    if (doPlano === alvo) return p;
  }
  return null;
}

module.exports = { COMISSAO_FIXA_PERC, STATUS_PERMITIDOS_NO_CORPO, statusPermitidoNoCorpo, dadosSeguros, camposDescartados, bloqueiaAutoAprovacao, temCentroDeCusto, nomeDoCentroDeCusto, resolverCentroDeCusto, aplicarTravaCentroCusto, planoQueUsaOCentroDeCusto };
