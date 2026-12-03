/**
 * Terceirizados do financeiro (tabela Terceirizados, que vem da pasta Gestão/Terceirizados do ClickUp) contra as tarefas de
 * Terceirização (tipo 1017) do planejamento físico do projeto. Mesma regra das medições (Beto, 02/12/2026): só tarefa nova ou
 * excluída deixa o projeto inconsistente; mudar fornecedor, valor ou OC não conta; só lê e avisa.
 *
 * O vínculo entre as duas pontas é a "tarefa ligada" do ClickUp: a tarefa de Gestão aponta (linked_tasks) para a tarefa de
 * Terceirização do projeto. O banco não guarda esse vínculo, então ele é descoberto na hora, uma leitura por terceirizado, e só
 * para projeto que está dentro da regra (plano aprovado a partir da linha de corte): são poucos.
 */
const F = require('../utils/fisicoFinanceiro');
const { LINHA_DE_CORTE, dataDoPlanejamento, tarefaSimples } = require('./fisicoFinanceiroService');

/** Terceirizado com valor pago, NF ou data de pagamento já teve movimento: não pode sumir sem aviso. */
function terceirizadoTemMovimento(t) {
  const pago = Number(String(t.Valor_Pago || '0').replace(/\./g, '').replace(',', '.')) || 0;
  return !!(pago > 0 || t.Nr_NF || t.Data_Pagamento);
}

/**
 * @param {{ db: {readSheet: Function}, lerTarefas: (listaId: string) => Promise<object[]>, lerTarefa: (id: string) => Promise<object>, idProjeto: string, soSeRegraVale?: boolean }} p
 */
async function verificarTerceirizadosDoProjeto({ db, lerTarefas, lerTarefa, idProjeto, soSeRegraVale = false, agora = new Date() }) {
  const projetos = await db.readSheet('Projetos_Contratos');
  const projeto = projetos.find((p) => p.ID_Projeto === idProjeto);
  if (!projeto) return { encontrado: false };
  const planejadoEm = dataDoPlanejamento((await db.readSheet('Planejamentos')).filter((p) => p.ID_Projeto === idProjeto));
  const regraVale = !!planejadoEm && planejadoEm >= LINHA_DE_CORTE;
  const base = { encontrado: true, setor: projeto.Setor || '', leituraEm: agora.toISOString(), planejadoEm, regraVale };
  const vazio = { inconsistente: false, alertar: false, novas: [], excluidas: [], semVinculo: [], dataMudou: [], marcadasSemTarefa: [] };
  if (!projeto.ID_ClickUp) return { ...base, semListaNoClickUp: true, ...vazio };
  if (soSeRegraVale && !regraVale) return { ...base, semListaNoClickUp: false, ...vazio, naoLido: true };

  const tarefas = (await lerTarefas(projeto.ID_ClickUp)).map(tarefaSimples);
  const fisicas = new Set(F.tarefasDoTipo(tarefas, F.TIPO_TERCEIRIZACAO).map((t) => String(t.id)));
  const rows = (await db.readSheet('Terceirizados')).filter((t) => t.ID_Projeto === idProjeto && t.Status !== 'Cancelado' && t.ID_Tarefa_ClickUp);

  const linhas = [];
  for (const t of rows) {
    let ligadas = [];
    try { ligadas = ((await lerTarefa(t.ID_Tarefa_ClickUp)) || {}).linked_tasks || []; } catch { /* tarefa de Gestão apagada: fica sem vínculo */ }
    const ids = ligadas.map((l) => String(l.task_id)).filter(Boolean);
    // Prefere a tarefa ligada que é terceirização do físico; se nenhuma é, guarda a primeira (o físico mudou de tipo ou sumiu).
    const idTarefa = ids.find((i) => fisicas.has(i)) || ids[0] || '';
    linhas.push({ id: t.ID, idTarefa, nome: t.Servico || '', data: t.Data_Entrega_Prevista || '', comMovimento: terceirizadoTemMovimento(t) });
  }
  const r = F.compararFisicoComFinanceiro({ tarefas, linhas, tipo: F.TIPO_TERCEIRIZACAO });
  return { ...base, semListaNoClickUp: false, ...r, alertar: regraVale && r.inconsistente };
}

module.exports = { terceirizadoTemMovimento, verificarTerceirizadosDoProjeto };
