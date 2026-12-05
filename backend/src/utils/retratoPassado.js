// Reconstrução do passado das Aprovações e Medições (decisão do Beto, 05/12/2026), para a evolução ter curva já na
// primeira reunião. Usa o que o ClickUp guarda de cada tarefa: criação, prazo atual e fechamento. Só vale para estas duas
// medidas (abertas, atrasadas, a vencer) e sai marcada como "reconstruido".
// LIMITES, que a tela deve dizer: só se conhece o PRAZO ATUAL (tarefa com prazo empurrado parece nunca ter atrasado, então
// o passado aparece melhor do que foi); tarefa apagada ou arquivada não aparece; tarefa hoje em backlog conta como as demais (decisão do Beto, 05/12/2026).
const { dataFortaleza, TIPO_APROVACAO, TIPO_MEDICAO } = require('./relatorioSemanal');
const { montarRetrato } = require('./retratoDiario');

const NOME_TIPO = { [TIPO_APROVACAO]: 'Aprovação', [TIPO_MEDICAO]: 'Medição' };
const BLOCOS_RECONSTRUIDOS = new Set(['aprovacao', 'medicao']);
const DIA_MS = 24 * 60 * 60 * 1000;
const FORTALEZA_UTC_MS = 3 * 60 * 60 * 1000; // 00:00 em Fortaleza = 03:00 em UTC

/** O que interessa guardar de cada tarefa de Aprovação/Medição (inclusive as fechadas) enquanto a sincronização as lê. */
function extrairHistorico(tasks, projeto, { estaFechada = () => false, emBacklog = () => false } = {}) {
  const saida = [];
  for (const t of tasks || []) {
    const tipo = Number(t && t.custom_item_id);
    if (tipo !== TIPO_APROVACAO && tipo !== TIPO_MEDICAO) continue;
    const venc = Number(t.due_date);
    const criada = Number(t.date_created);
    if (!venc || !criada) continue;
    let fechada = null;
    if (estaFechada(t)) {
      fechada = Number(t.date_closed) || Number(t.date_done) || Number(t.date_updated) || null;
      if (!fechada) continue; // fechada sem nenhuma data: não dá para saber desde quando está fechada
    }
    saida.push({ ID: String(t.id), ID_Projeto: projeto.ID_Projeto, Tipo: NOME_TIPO[tipo], Nome: t.name || '', Vencimento: dataFortaleza(venc),
      Status: (t.status && t.status.status) || '', criada, fechada, backlog: !!emBacklog(t) });
  }
  return saida;
}

/** As segundas-feiras (dia da reunião) das últimas `semanas` semanas, antes de hoje, da mais antiga para a mais nova. */
function segundasRecentes(hoje, semanas = 12) {
  const base = Date.parse(hoje + 'T12:00:00Z');
  const dow = new Date(base).getUTCDay(); // 0 domingo, 1 segunda
  const ultima = base - ((dow + 6) % 7) * DIA_MS; // segunda da semana corrente (pode ser hoje)
  const lista = [];
  for (let i = 0; i < semanas + 1; i++) lista.push(new Date(ultima - i * 7 * DIA_MS).toISOString().slice(0, 10));
  return lista.filter((d) => d < hoje).slice(0, semanas).reverse();
}

/**
 * Para cada segunda: a tarefa estava aberta se foi criada antes das 00:00 de Fortaleza daquele dia e só foi fechada depois.
 * datasComFotoReal: dias que já têm retrato verdadeiro (não se sobrescreve nem se duplica).
 */
function reconstruirPassado({ hoje, semanas = 12, tarefas, projetos, datasComFotoReal = new Set() }) {
  const marcoRows = []; const diaRows = []; const datas = [];
  for (const D of segundasRecentes(hoje, semanas)) {
    if (datasComFotoReal.has(D)) continue;
    const limite = Date.parse(D + 'T00:00:00Z') + FORTALEZA_UTC_MS;
    const abertas = tarefas.filter((t) => t.criada < limite && (t.fechada === null || t.fechada >= limite));
    const r = montarRetrato({ hoje: D, projetos, marcos: abertas, planejamentos: [], alertas: [], origem: 'reconstruido' });
    marcoRows.push(...r.marcoRows);
    // Só as medidas que o ClickUp permite reconstruir; cadastro, planejamento e tarefas ficam sem dado (não viram zero falso).
    diaRows.push(...r.diaRows.filter((x) => BLOCOS_RECONSTRUIDOS.has(x.Bloco)));
    datas.push(D);
  }
  return { marcoRows, diaRows, datas };
}

module.exports = { extrairHistorico, segundasRecentes, reconstruirPassado };
