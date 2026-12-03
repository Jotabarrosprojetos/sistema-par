/**
 * Planejamento físico (ClickUp) contra o plano financeiro do Par, para terceirizações (tipo 1017) e medições (tipo 1006).
 * Mesma regra nos dois (Beto, 02/12/2026): só tarefa nova ou excluída deixa o projeto inconsistente; mudar fornecedor, valor
 * ou OC não conta; só mudar a data é normal (vai para a lista de mudança de data); só lê e avisa.
 *
 * Terceirizados e medições planejados ficam dentro do plano (Planejamentos.Dados_JSON.terceirizados e .medicoes) e cada item guarda
 * a tarefa do físico em `idTarefa` (campo dentro do JSON: não há coluna nova). Item sem `idTarefa` (plano antigo) não prova nada:
 * vai para "sem vínculo".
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

/** Itens de uma lista do plano ('terceirizados' ou 'medicoes'), tolerando Dados_JSON quebrado ou ausente. */
function itensDoPlano(plano, chave) {
  if (!plano) return [];
  let dados = {};
  try { dados = JSON.parse(plano.Dados_JSON || '{}'); } catch { dados = {}; }
  return Array.isArray(dados[chave]) ? dados[chave] : [];
}
const terceirizadosDoPlano = (plano) => itensDoPlano(plano, 'terceirizados');
const medicoesDoPlano = (plano) => itensDoPlano(plano, 'medicoes');

function linhaDoItem(item, i) {
  return { id: `item-${i + 1}`, idTarefa: item.idTarefa ? String(item.idTarefa) : '', nome: item.servico || item.descricao || item.nome || '', data: '', comMovimento: false };
}
function linhaDaMedicaoDoPlano(item, i) {
  return { id: `item-${i + 1}`, idTarefa: item.idTarefa ? String(item.idTarefa) : '', nome: item.etapa || item.nome || '', data: item.dataPrevisao || item.data_previsao || '', comMovimento: false };
}

const VAZIO = { inconsistente: false, alertar: false, novas: [], excluidas: [], semVinculo: [], dataMudou: [], marcadasSemTarefa: [] };

async function verificarItensDoPlano({ db, lerTarefas, idProjeto, soSeRegraVale = false, agora = new Date(), chave, tipo, linha }) {
  const projetos = await db.readSheet('Projetos_Contratos');
  const projeto = projetos.find((p) => p.ID_Projeto === idProjeto);
  if (!projeto) return { encontrado: false };
  const planos = (await db.readSheet('Planejamentos')).filter((p) => p.ID_Projeto === idProjeto);
  const planejadoEm = dataDoPlanejamento(planos);
  const regraVale = !!planejadoEm && planejadoEm >= LINHA_DE_CORTE;
  const base = { encontrado: true, setor: projeto.Setor || '', leituraEm: agora.toISOString(), planejadoEm, regraVale };
  if (!projeto.ID_ClickUp) return { ...base, semListaNoClickUp: true, ...VAZIO };
  // Projeto concluído ou arquivado não é lido no ClickUp: sem conferência e sem alerta (os alertas abertos se resolvem sozinhos).
  if (F.projetoEncerrado(projeto)) return { ...base, semListaNoClickUp: false, ...VAZIO, naoLido: true, encerrado: true };
  if (soSeRegraVale && !regraVale) return { ...base, semListaNoClickUp: false, ...VAZIO, naoLido: true };

  const tarefas = (await lerTarefas(projeto.ID_ClickUp)).map(tarefaSimples);
  const linhas = itensDoPlano(planoAprovadoMaisRecente(planos), chave).map(linha);
  const r = F.compararFisicoComFinanceiro({ tarefas, linhas, tipo });
  return { ...base, semListaNoClickUp: false, ...r, alertar: regraVale && r.inconsistente };
}

/** Terceirizações do físico x terceirizados planejados no plano. */
const verificarTerceirizadosDoProjeto = (p) => verificarItensDoPlano({ ...p, chave: 'terceirizados', tipo: F.TIPO_TERCEIRIZACAO, linha: linhaDoItem });
/** Medições do físico x medições (cronograma) do plano. */
const verificarMedicoesDoPlano = (p) => verificarItensDoPlano({ ...p, chave: 'medicoes', tipo: F.TIPO_MEDICAO, linha: linhaDaMedicaoDoPlano });

/** Tarefas do físico que o plano pode escolher (para o PO ligar cada item planejado à sua tarefa). */
async function tarefasDoFisico({ db, lerTarefas, idProjeto, tipo }) {
  const projeto = (await db.readSheet('Projetos_Contratos')).find((p) => p.ID_Projeto === idProjeto);
  if (!projeto) return { encontrado: false };
  if (!projeto.ID_ClickUp) return { encontrado: true, semListaNoClickUp: true, tarefas: [] };
  if (F.projetoEncerrado(projeto)) return { encontrado: true, semListaNoClickUp: false, encerrado: true, setor: projeto.Setor || '', tarefas: [] };
  const tarefas = F.tarefasDoTipo((await lerTarefas(projeto.ID_ClickUp)).map(tarefaSimples), tipo)
    .map((t) => ({ id: t.id, nome: t.nome, data: t.data, status: t.status }));
  return { encontrado: true, semListaNoClickUp: false, setor: projeto.Setor || '', tarefas };
}

module.exports = {
  planoAprovadoMaisRecente, itensDoPlano, terceirizadosDoPlano, medicoesDoPlano, linhaDoItem, linhaDaMedicaoDoPlano,
  verificarTerceirizadosDoProjeto, verificarMedicoesDoPlano, tarefasDoFisico,
};
