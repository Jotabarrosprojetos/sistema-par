/**
 * Terceirizações do planejamento físico (ClickUp, tipo 1017) contra os terceirizados planejados no plano financeiro do Par.
 * Mesma regra das medições (Beto, 02/12/2026): só tarefa nova ou excluída deixa o projeto inconsistente; mudar fornecedor, valor
 * ou OC não conta; só lê e avisa.
 *
 * Os terceirizados planejados ficam dentro do plano (Planejamentos.Dados_JSON.terceirizados) e cada item guarda a tarefa do físico
 * em `idTarefa` (campo dentro do JSON: não há coluna nova). Item sem `idTarefa` (plano antigo) não prova nada: vai para "sem vínculo".
 *
 * ATENÇÃO: a tarefa COMERCIAL do terceirizado (pasta Terceirizados do espaço Gestão, tipo Demanda) é outra coisa e não entra aqui.
 * Terceirização do físico ainda sem tarefa comercial é só um serviço ainda não solicitado, e não um erro
 * (ver Memoria/transformacao-digital/2026-12-02-terceirizacao-duas-tarefas-fisica-e-comercial.md).
 */
const F = require('../utils/fisicoFinanceiro');
const { LINHA_DE_CORTE, dataDoPlanejamento, tarefaSimples } = require('./fisicoFinanceiroService');

/** Plano aprovado mais recente do projeto (é o que o financeiro está seguindo). */
function planoAprovadoMaisRecente(planos) {
  const aprovados = (planos || []).filter((p) => p.Status === 'Aprovado');
  aprovados.sort((a, b) => String(a.Aprovado_Em || a.Criado_Em || '').localeCompare(String(b.Aprovado_Em || b.Criado_Em || '')));
  return aprovados.length ? aprovados[aprovados.length - 1] : null;
}

function terceirizadosDoPlano(plano) {
  if (!plano) return [];
  let dados = {};
  try { dados = JSON.parse(plano.Dados_JSON || '{}'); } catch { dados = {}; }
  return Array.isArray(dados.terceirizados) ? dados.terceirizados : [];
}

function linhaDoItem(item, i) {
  return { id: `item-${i + 1}`, idTarefa: item.idTarefa ? String(item.idTarefa) : '', nome: item.servico || item.descricao || item.nome || '', data: '', comMovimento: false };
}

/**
 * @param {{ db: {readSheet: Function}, lerTarefas: (listaId: string) => Promise<object[]>, idProjeto: string, soSeRegraVale?: boolean }} p
 */
async function verificarTerceirizadosDoProjeto({ db, lerTarefas, idProjeto, soSeRegraVale = false, agora = new Date() }) {
  const projetos = await db.readSheet('Projetos_Contratos');
  const projeto = projetos.find((p) => p.ID_Projeto === idProjeto);
  if (!projeto) return { encontrado: false };
  const planos = (await db.readSheet('Planejamentos')).filter((p) => p.ID_Projeto === idProjeto);
  const planejadoEm = dataDoPlanejamento(planos);
  const regraVale = !!planejadoEm && planejadoEm >= LINHA_DE_CORTE;
  const base = { encontrado: true, setor: projeto.Setor || '', leituraEm: agora.toISOString(), planejadoEm, regraVale };
  const vazio = { inconsistente: false, alertar: false, novas: [], excluidas: [], semVinculo: [], dataMudou: [], marcadasSemTarefa: [] };
  if (!projeto.ID_ClickUp) return { ...base, semListaNoClickUp: true, ...vazio };
  if (soSeRegraVale && !regraVale) return { ...base, semListaNoClickUp: false, ...vazio, naoLido: true };

  const tarefas = (await lerTarefas(projeto.ID_ClickUp)).map(tarefaSimples);
  const linhas = terceirizadosDoPlano(planoAprovadoMaisRecente(planos)).map(linhaDoItem);
  const r = F.compararFisicoComFinanceiro({ tarefas, linhas, tipo: F.TIPO_TERCEIRIZACAO });
  return { ...base, semListaNoClickUp: false, ...r, alertar: regraVale && r.inconsistente };
}

/** Tarefas do físico que o plano pode escolher (para o PO ligar cada terceirizado planejado à sua tarefa). */
async function tarefasDoFisico({ db, lerTarefas, idProjeto, tipo }) {
  const projeto = (await db.readSheet('Projetos_Contratos')).find((p) => p.ID_Projeto === idProjeto);
  if (!projeto) return { encontrado: false };
  if (!projeto.ID_ClickUp) return { encontrado: true, semListaNoClickUp: true, tarefas: [] };
  const tarefas = F.tarefasDoTipo((await lerTarefas(projeto.ID_ClickUp)).map(tarefaSimples), tipo)
    .map((t) => ({ id: t.id, nome: t.nome, data: t.data, status: t.status }));
  return { encontrado: true, semListaNoClickUp: false, setor: projeto.Setor || '', tarefas };
}

module.exports = { planoAprovadoMaisRecente, terceirizadosDoPlano, linhaDoItem, verificarTerceirizadosDoProjeto, tarefasDoFisico };
