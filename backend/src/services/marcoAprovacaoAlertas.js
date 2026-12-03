/**
 * Regra marco → aprovação → medição (Beto, 02/12/2026). Só avisa, não trava e não escreve no ClickUp.
 * Medição ainda pendente, com tarefa do ClickUp ligada e vencendo em até 7 dias (ou já vencida), cuja tarefa de
 * Aprovação (tipo 1018) da qual ela depende ainda não foi concluída: alerta MEDICAO_SEM_APROVACAO para o PO do setor e o Financeiro.
 * A dependência vem do detalhe da tarefa (`dependencies`: { task_id, depends_on }, em que task_id espera por depends_on).
 * Desligado por padrão (MARCO_APROVACAO_ALERTAS=ligado): validar com um caso real antes de ligar. No máximo 40 medições por rodada.
 */
const T_MARCO = 'MEDICAO_SEM_APROVACAO';
const TIPO_APROVACAO = 1018;
const JANELA_DIAS = 7;
const MAX_MEDICOES = 40;

const semAcento = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const dataBR = (iso) => String(iso).split('-').reverse().join('/');
const somarDias = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/** Tarefa do ClickUp concluída: tipo de status 'closed'/'done' ou nome de status de conclusão. */
function tarefaConcluida(t) {
  const tipo = semAcento(t && t.status && t.status.type);
  if (tipo === 'closed' || tipo === 'done') return true;
  return ['concluido', 'concluida', 'complete', 'completed', 'closed', 'aprovado', 'aprovada', 'fechado'].includes(semAcento(t && t.status && t.status.status));
}

/** Ids das tarefas pelas quais a tarefa `id` espera (dependências em que ela é a que espera). */
function prerequisitos(detalhe, id) {
  const deps = (detalhe && detalhe.dependencies) || [];
  return [...new Set(deps.filter((d) => String(d.task_id) === String(id) && d.depends_on).map((d) => String(d.depends_on)))];
}

/** Medição precisa de aviso? Devolve as aprovações anteriores ainda abertas ({ id, nome }) ou []. */
async function aprovacoesAbertas({ idTarefa, lerTarefa }) {
  const detalhe = await lerTarefa(idTarefa);
  const abertas = [];
  for (const pre of prerequisitos(detalhe, idTarefa)) {
    const t = await lerTarefa(pre);
    if (Number(t && t.custom_item_id) === TIPO_APROVACAO && !tarefaConcluida(t)) abertas.push({ id: String(pre), nome: (t && t.name) || pre });
  }
  return abertas;
}

async function alertasMedicaoSemAprovacao({ db, lerTarefa, projects, activeIndex, hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10) }) {
  const toCreate = []; const toResolveIds = new Set();
  const limite = somarDias(hoje, JANELA_DIAS);
  const { projetoEncerrado } = require('../utils/fisicoFinanceiro');
  const ativos = projects.filter((p) => p.ID_ClickUp && !projetoEncerrado(p));
  const medicoes = await db.readSheet('Medicoes');
  const porProjeto = new Map();
  let lidas = 0;
  for (const proj of ativos) {
    const lista = medicoes.filter((m) => m.ID_Projeto === proj.ID_Projeto && m.ID_Tarefa_ClickUp && String(m.Data_Previsao || '').slice(0, 10) && String(m.Data_Previsao).slice(0, 10) <= limite
      && ['', 'pendente'].includes(String(m.Status_Financeiro || '').trim().toLowerCase()) && !m.Nr_NF && !m.Data_Recebimento);
    const emRisco = [];
    let incompleto = false; // leitura que falhou ou foi cortada pelo limite: não dá para dizer que o risco acabou
    for (const m of lista) {
      if (lidas >= MAX_MEDICOES) { incompleto = true; break; }
      lidas += 1;
      try {
        const abertas = await aprovacoesAbertas({ idTarefa: m.ID_Tarefa_ClickUp, lerTarefa });
        if (abertas.length) emRisco.push({ medicao: m, abertas });
      } catch (e) { incompleto = true; console.error(`[Alertas] Medição ${m.ID_Tarefa_ClickUp}:`, e.message); }
    }
    porProjeto.set(proj.ID_Projeto, { proj, emRisco, incompleto });
  }
  for (const { proj, emRisco, incompleto } of porProjeto.values()) {
    const ativo = activeIndex[`${T_MARCO}|${proj.ID_Projeto}`];
    if (!emRisco.length) { if (ativo && !incompleto) toResolveIds.add(ativo.ID); continue; }
    if (ativo) continue;
    const partes = emRisco.slice(0, 3).map(({ medicao, abertas }) => `"${medicao.Etapa || medicao.ID_Tarefa_ClickUp}" (prevista para ${dataBR(String(medicao.Data_Previsao).slice(0, 10))}) espera pela aprovação ${abertas.map((a) => `"${a.nome}"`).join(', ')}`);
    toCreate.push({
      tipo: T_MARCO, idProjeto: proj.ID_Projeto, nivel: 'warning', setorDestino: ['PO', 'Financeiro'],
      mensagem: `Projeto "${proj.Nome || proj.ID_Projeto}": medição sem a aprovação anterior concluída. ${partes.join('; ')}${emRisco.length > 3 ? ` e mais ${emRisco.length - 3}` : ''}. A medição só pode sair depois do envio e da aprovação.`,
    });
  }
  return { toCreate, toResolveIds };
}

module.exports = { T_MARCO, TIPO_APROVACAO, tarefaConcluida, prerequisitos, aprovacoesAbertas, alertasMedicaoSemAprovacao };
