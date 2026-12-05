// Grava o retrato diário depois da sincronização com o ClickUp. Uma vez por dia (a primeira sincronização depois da
// meia-noite de Fortaleza: a foto de começo do dia, que é a que a reunião de segunda de manhã compara com a da segunda anterior).
// Nunca derruba a sincronização: quem chama trata o erro. Repetir no mesmo dia não regrava nada.
const { dataFortaleza } = require('../utils/relatorioSemanal');
const { montarRetrato } = require('../utils/retratoDiario');
const { reconstruirPassado } = require('../utils/retratoPassado');

const DOIS_DIAS_MS = 2 * 24 * 60 * 60 * 1000;

async function gravarRetratoDiario({ db, tarefasAbertas = {}, completa = true, agora = new Date() }) {
  const hoje = dataFortaleza(agora.getTime());
  const controle = await db.readSheet('Retrato_Controle');
  if (controle.some((c) => c.Data === hoje)) return { gravado: false, motivo: 'ja_existe', data: hoje };
  // Lista do ClickUp que falhou deixaria o projeto com zero tarefas na foto e distorceria os percentuais: espera a próxima sincronização.
  if (!completa) return { gravado: false, motivo: 'sincronizacao_incompleta', data: hoje };

  const [projetos, marcos, plans, alertas] = await Promise.all([
    db.readSheet('Projetos_Contratos'), db.readSheet('Tarefas_Marco'), db.readSheet('Planejamentos'), db.readSheet('Alertas'),
  ]);
  // Mesma regra do relatório: marco que a sincronização não renova há mais de 2 dias não vale (evita foto com atraso fantasma).
  const limite = new Date(agora.getTime() - DOIS_DIAS_MS).toISOString();
  const recentes = marcos.filter((m) => m.Atualizado_Em && m.Atualizado_Em >= limite);
  if (!recentes.length) return { gravado: false, motivo: 'sincronizacao_velha', data: hoje };

  const { marcoRows, diaRows } = montarRetrato({ hoje, projetos, marcos: recentes, planejamentos: plans, alertas, tarefasAbertas });
  if (marcoRows.length) await db.insertManyRows('Retrato_Marco', marcoRows);
  await db.insertManyRows('Retrato_Dia', diaRows);
  // O controle vai por último: se algo falhou antes, a próxima sincronização tenta de novo (as linhas têm chave única do dia).
  await db.insertRow('Retrato_Controle', { Data: hoje, Gerado_Em: agora.toISOString(), Marcos: String(marcoRows.length), Linhas: String(diaRows.length) });
  return { gravado: true, data: hoje, marcos: marcoRows.length, linhas: diaRows.length };
}

const MARCA_RECONSTRUCAO = 'RECONSTRUCAO';

/**
 * Uma vez só: reconstrói as segundas-feiras passadas das Aprovações e Medições a partir das tarefas lidas na sincronização
 * (inclusive as fechadas). Marcada como "reconstruido"; não sobrescreve foto verdadeira. Só roda com a sincronização completa.
 */
async function gravarReconstrucao({ db, tarefas, projetos = null, completa = true, agora = new Date(), semanas = 12 }) {
  const controle = await db.readSheet('Retrato_Controle');
  if (controle.some((c) => c.Data === MARCA_RECONSTRUCAO)) return { gravado: false, motivo: 'ja_existe' };
  if (!completa) return { gravado: false, motivo: 'sincronizacao_incompleta' };
  if (!tarefas || !tarefas.length) return { gravado: false, motivo: 'sem_tarefas' };
  const hoje = dataFortaleza(agora.getTime());
  const lista = projetos || await db.readSheet('Projetos_Contratos');
  const datasComFotoReal = new Set(controle.map((c) => c.Data));
  const { marcoRows, diaRows, datas } = reconstruirPassado({ hoje, semanas, tarefas, projetos: lista, datasComFotoReal });
  if (marcoRows.length) await db.insertManyRows('Retrato_Marco', marcoRows);
  if (diaRows.length) await db.insertManyRows('Retrato_Dia', diaRows);
  await db.insertRow('Retrato_Controle', { Data: MARCA_RECONSTRUCAO, Gerado_Em: agora.toISOString(), Marcos: String(marcoRows.length), Linhas: String(diaRows.length) });
  return { gravado: true, datas, marcos: marcoRows.length, linhas: diaRows.length };
}

module.exports = { gravarRetratoDiario, gravarReconstrucao, MARCA_RECONSTRUCAO };
