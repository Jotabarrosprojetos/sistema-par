/**
 * Confere, por projeto, as medições do financeiro (tabela Medicoes) contra as tarefas de Medição do planejamento físico (ClickUp).
 * Regras do Beto de 02/12/2026 (Memoria/transformacao-digital/2026-12-02-medicoes-do-fisico-para-o-financeiro-REGRAS.md): só lê e avisa, não grava nada
 * e não trava ninguém. A comparação em si está em utils/fisicoFinanceiro.js (funções puras); aqui só se juntam os dados.
 * As dependências (db, leitor de tarefas) entram por parâmetro para o teste não precisar de banco nem de rede.
 */
const F = require('../utils/fisicoFinanceiro');

// Linha de corte (Beto, 02/12/2026): a regra vale para todo planejamento novo a partir desta data. Os projetos em andamento
// são ajustados pela auditoria; para eles a comparação sai só como informação (alertar = false).
const LINHA_DE_CORTE = '2026-12-02';

const diaDoClickUp = (ms) => (ms ? new Date(Number(ms)).toISOString().slice(0, 10) : '');

/** Tarefa do ClickUp, como a API devolve, no formato simples que a comparação usa. */
function tarefaSimples(t) {
  return {
    id: String(t.id),
    nome: t.name || '',
    data: diaDoClickUp(t.due_date),
    tipo: t.custom_item_id == null ? null : Number(t.custom_item_id),
    pai: t.parent || null,
    arquivada: !!t.archived,
    ligadas: (t.linked_tasks || []).map((l) => String(l.task_id === String(t.id) ? l.link_id : l.task_id)),
    status: t.status && t.status.status ? t.status.status : '',
  };
}

/** Medição com NF, recebimento ou status financeiro que não seja Pendente já teve movimento: não pode sumir sem aviso. */
function medicaoTemMovimento(m) {
  const st = String(m.Status_Financeiro || '').trim().toLowerCase();
  return !!(m.Nr_NF || m.Data_Recebimento || (st && st !== 'pendente'));
}

function linhaDaMedicao(m) {
  return { id: m.ID_Medicao, idTarefa: m.ID_Tarefa_ClickUp || '', nome: m.Etapa || '', data: m.Data_Previsao || '', comMovimento: medicaoTemMovimento(m) };
}

/** Data (AAAA-MM-DD) em que o plano do projeto foi CRIADO (a aprovação só serve de reserva se faltar a criação): é ela que diz se o projeto nasceu depois da linha de corte.
 * Só existe uma linha de Planejamentos por projeto e a aprovação regrava Aprovado_Em por cima, então Aprovado_Em mudaria a cada reaprovação.
 * Plano criado antes de 02/12/2026 e aprovado ou reaprovado depois continua antigo. Plano ainda em aprovação não conta. Vazio se não há plano aprovado. */
function dataDoPlanejamento(planos) {
  const datas = (planos || []).filter((p) => p.Status === 'Aprovado').map((p) => String(p.Criado_Em || p.Aprovado_Em || '').slice(0, 10)).filter(Boolean).sort();
  return datas.length ? datas[0] : '';
}

/**
 * @param {{ db: {readSheet: Function}, lerTarefas: (listaId: string) => Promise<object[]>, idProjeto: string }} p
 * Devolve { encontrado, semListaNoClickUp, inconsistente, novas, excluidas, semVinculo, dataMudou, marcadasSemTarefa, leituraEm }.
 */
// soSeRegraVale: usado pelos alertas, que rodam em todos os projetos; projeto fora da regra não gasta leitura no ClickUp.
async function verificarMedicoesDoProjeto({ db, lerTarefas, idProjeto, agora = new Date(), soSeRegraVale = false }) {
  const projetos = await db.readSheet('Projetos_Contratos');
  const projeto = projetos.find((p) => p.ID_Projeto === idProjeto);
  if (!projeto) return { encontrado: false };
  const planejadoEm = dataDoPlanejamento((await db.readSheet('Planejamentos')).filter((p) => p.ID_Projeto === idProjeto));
  // Sem data de plano não se pode provar que é novo: fica de fora da regra (só informação).
  const regraVale = !!planejadoEm && planejadoEm >= LINHA_DE_CORTE;
  const base = { encontrado: true, setor: projeto.Setor || '', leituraEm: agora.toISOString(), planejadoEm, regraVale };
  if (soSeRegraVale && !regraVale) return { ...base, semListaNoClickUp: false, inconsistente: false, alertar: false, novas: [], excluidas: [], semVinculo: [], dataMudou: [], marcadasSemTarefa: [], naoLido: true };
  if (!projeto.ID_ClickUp) return { ...base, semListaNoClickUp: true, inconsistente: false, alertar: false, novas: [], excluidas: [], semVinculo: [], dataMudou: [], marcadasSemTarefa: [] };
  // Projeto concluído ou arquivado não é lido no ClickUp (decisão do Beto, 03/12/2026).
  if (F.projetoEncerrado(projeto)) return { ...base, semListaNoClickUp: false, inconsistente: false, alertar: false, novas: [], excluidas: [], semVinculo: [], dataMudou: [], marcadasSemTarefa: [], naoLido: true, encerrado: true };

  const tarefas = (await lerTarefas(projeto.ID_ClickUp)).map(tarefaSimples);
  const medicoes = (await db.readSheet('Medicoes')).filter((m) => m.ID_Projeto === idProjeto);
  const r = F.compararFisicoComFinanceiro({ tarefas, linhas: medicoes.map(linhaDaMedicao), tipo: F.TIPO_MEDICAO });
  return { ...base, semListaNoClickUp: false, ...r, alertar: regraVale && r.inconsistente };
}

/**
 * Guarda em Configuracoes (sem coluna nova) quando o projeto foi encerrado: chave PROJETO_ENCERRADO|<projeto>, valor 'AAAA-MM-DD|Status'.
 * Quando o projeto volta a andar, o valor é esvaziado. Quem muda o status é a sincronização com o ClickUp.
 */
async function registrarEncerramento({ db, projeto, novoStatus, agora = new Date() }) {
  const { projetoEncerrado } = require('../utils/fisicoFinanceiro');
  const chave = `PROJETO_ENCERRADO|${projeto.ID_Projeto}`;
  const encerrou = projetoEncerrado({ Status: novoStatus });
  const marca = (await db.readSheet('Configuracoes')).find((c) => c.Chave === chave);
  if (encerrou) {
    const linha = { Chave: chave, Valor: `${agora.toISOString().slice(0, 10)}|${novoStatus}`, Descricao: `Projeto ${projeto.Nome || ''} encerrado (status ${novoStatus}); detectado na sincronização com o ClickUp.` };
    if (marca) await db.updateRowById('Configuracoes', 'Chave', chave, { ...marca, ...linha }); else await db.insertRow('Configuracoes', linha);
  } else if (marca && marca.Valor) {
    await db.updateRowById('Configuracoes', 'Chave', chave, { ...marca, Valor: '' });
  }
}

module.exports = {
  registrarEncerramento, LINHA_DE_CORTE, dataDoPlanejamento, tarefaSimples, medicaoTemMovimento, linhaDaMedicao, verificarMedicoesDoProjeto };
