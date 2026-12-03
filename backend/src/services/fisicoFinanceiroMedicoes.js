/**
 * "Trazer medições do físico" (Beto, 02/12/2026: toda tarefa de Medição do ClickUp é uma medição; o financeiro só preenche valores).
 * Só ACRESCENTA: nunca altera valor, NF nem data de medição que já existe e nunca apaga nada.
 *  - medição já existente sem ID de tarefa, com a mesma Etapa do nome de uma tarefa de Medição: só recebe o ID (vínculo);
 *  - tarefa de Medição sem nenhuma medição: com permitirCriar (DESLIGADO por padrão), vira uma medição nova com Valor e Percentual zerados.
 *    Desligado porque a linha zerada tira da tela a prévia do cronograma do projeto e o Financeiro ainda não tem tela para preencher valor.
 * A função só decide (planeja); quem chama grava. Dependências entram por parâmetro.
 */
const { v4: uuidv4 } = require('uuid');
const F = require('../utils/fisicoFinanceiro');
const { LINHA_DE_CORTE, dataDoPlanejamento, tarefaSimples } = require('./fisicoFinanceiroService');

const normaliza = (x) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * @returns {Promise<{encontrado: boolean, regraVale?: boolean, criar?: object[], vincular?: {linha: object, tarefa: object}[], jaLigadas?: number}>}
 */
// permitirCriar fica desligado: criar medição com valor zerado tira a prévia do cronograma do projeto, e hoje o Financeiro não tem tela para preencher valor.
async function planejarTrazerMedicoes({ db, lerTarefas, idProjeto, permitirCriar = false }) {
  const projeto = (await db.readSheet('Projetos_Contratos')).find((p) => p.ID_Projeto === idProjeto);
  if (!projeto) return { encontrado: false };
  if (!projeto.ID_ClickUp) return { encontrado: true, semListaNoClickUp: true, regraVale: false, criar: [], vincular: [], jaLigadas: 0 };
  const planejadoEm = dataDoPlanejamento((await db.readSheet('Planejamentos')).filter((p) => p.ID_Projeto === idProjeto));
  const regraVale = !!planejadoEm && planejadoEm >= LINHA_DE_CORTE;

  const tarefas = F.tarefasDoTipo((await lerTarefas(projeto.ID_ClickUp)).map(tarefaSimples), F.TIPO_MEDICAO);
  const medicoes = (await db.readSheet('Medicoes')).filter((m) => m.ID_Projeto === idProjeto);
  const idsLigados = new Set(medicoes.map((m) => String(m.ID_Tarefa_ClickUp || '')).filter(Boolean));
  const semId = medicoes.filter((m) => !m.ID_Tarefa_ClickUp);

  const vincular = []; const criar = []; let jaLigadas = 0;
  const usadas = new Set();
  for (const t of tarefas) {
    if (idsLigados.has(String(t.id))) { jaLigadas++; continue; }
    const par = semId.find((m) => !usadas.has(m.ID_Medicao) && normaliza(m.Etapa) === normaliza(t.nome));
    if (par) { usadas.add(par.ID_Medicao); vincular.push({ linha: par, tarefa: t }); continue; }
    if (regraVale && permitirCriar) criar.push({ tarefa: t, medicao: medicaoNova(idProjeto, t) });
  }
  return { encontrado: true, semListaNoClickUp: false, regraVale, criar, vincular, jaLigadas };
}

function medicaoNova(idProjeto, t) {
  return {
    ID_Medicao: uuidv4(), ID_Projeto: idProjeto, Etapa: t.nome, Percentual: '0', Valor: '0,00',
    Data_Previsao: t.data || '', Data_Realizacao: '', Status_Fisico: 'Pendente', Status_Financeiro: 'Pendente',
    ID_Tarefa_ClickUp: String(t.id), Nr_NF: '', Data_Emissao_NF: '', Data_Vencimento: '', Data_Recebimento: '',
    Observacao: 'Trazida do planejamento físico (ClickUp). Falta preencher valor e percentual.',
  };
}

/** Resumo para a tela (sem as linhas inteiras). */
function resumo(plano) {
  return {
    regraVale: plano.regraVale,
    criar: plano.criar.map((c) => ({ id: c.tarefa.id, nome: c.tarefa.nome, data: c.tarefa.data })),
    vincular: plano.vincular.map((v) => ({ id: v.tarefa.id, nome: v.tarefa.nome, medicao: v.linha.ID_Medicao })),
    jaLigadas: plano.jaLigadas,
  };
}

/** Aplica o plano: grava as linhas novas e põe o ID nas existentes. Devolve a contagem. */
async function aplicarTrazerMedicoes({ db, plano }) {
  for (const v of plano.vincular) await db.updateRowById('Medicoes', 'ID_Medicao', v.linha.ID_Medicao, { ID_Tarefa_ClickUp: String(v.tarefa.id) }); // só o ID: o resto da linha não é tocado
  for (const c of plano.criar) await db.insertRow('Medicoes', c.medicao);
  return { criadas: plano.criar.length, vinculadas: plano.vincular.length };
}

module.exports = { normaliza, planejarTrazerMedicoes, resumo, aplicarTrazerMedicoes };
