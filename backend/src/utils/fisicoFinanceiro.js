/**
 * Planejamento físico (ClickUp) x financeiro (Par): regras decididas pelo Beto em 02/12/2026
 * (Memoria/transformacao-digital/2026-12-02-medicoes-do-fisico-para-o-financeiro-REGRAS.md). Funções puras, sem banco nem rede:
 * quem lê o ClickUp e o banco passa os dados; aqui só se decide o que bate, o que é novo, o que sumiu e quando o prazo estoura.
 *
 * - O tipo da tarefa vem do ClickUp (`custom_item_id`): Medição = 1006, Terceirização = 1017. O nome da tarefa não vale.
 * - Subtarefa nunca é medição nem terceirização (pendência é subtarefa da terceirização).
 * - Só mudou a data: normal (vai para a lista de mudança de data). Tarefa nova ou excluída: inconsistente, replanejamento obrigatório.
 * - Medição/terceirizado já faturado ou pago cuja tarefa sumiu: a linha fica, marcada "sem tarefa no físico".
 * - Prazo do replanejamento: o PO tem 3 dias úteis; passou, o alerta sobe para a Diretoria. Inconsistência só avisa, não trava nada.
 */
const TIPO_MEDICAO = 1006;
const TIPO_TERCEIRIZACAO = 1017;
const TIPO_DEMANDA = 1010; // tarefa comercial do terceirizado (pasta Terceirizados do espaço Gestão)
const PRAZO_REPLANEJAMENTO_DIAS_UTEIS = 3;

const semAcento = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/** Projeto concluído ou arquivado não é lido no ClickUp (decisão do Beto, 03/12/2026): menos tarefas, página mais rápida, sem histórico velho. Voltou a andar, volta a ser lido. */
const STATUS_ENCERRADOS = ['concluido', 'arquivado'];
const projetoEncerrado = (projeto) => STATUS_ENCERRADOS.includes(semAcento(projeto && projeto.Status));

/** Tarefa comercial já concluída ou arquivada (status da lista do comercial): fica fora da conferência. */
const tarefaComercialEncerrada = (t) => ['concluido', 'arquivada', 'arquivado'].includes(semAcento(t && t.status));

/** Tarefas do físico que contam para o financeiro: do tipo pedido, que não são subtarefa nem estão arquivadas. */
function tarefasDoTipo(tarefas, tipo) {
  return (tarefas || []).filter((t) => Number(t.tipo) === tipo && !t.pai && !t.arquivada);
}

/**
 * Compara as tarefas do físico com as linhas do financeiro (medições ou terceirizados).
 * tarefas: [{ id, nome, data, tipo, pai, arquivada }]   (como o ClickUp devolve, já em formato simples)
 * linhas:  [{ id, idTarefa, nome, data, comMovimento }]  comMovimento = já faturada ou paga
 * Devolve { inconsistente, novas, excluidas, semVinculo, dataMudou, marcadasSemTarefa }.
 */
function compararFisicoComFinanceiro({ tarefas, linhas, tipo }) {
  const doTipo = tarefasDoTipo(tarefas, tipo);
  const porId = new Map(doTipo.map((t) => [String(t.id), t]));
  const vinculadas = new Set();
  const excluidas = []; const semVinculo = []; const dataMudou = []; const marcadasSemTarefa = [];

  for (const l of linhas || []) {
    if (!l.idTarefa) { semVinculo.push(l); continue; }
    const t = porId.get(String(l.idTarefa));
    if (!t) {
      excluidas.push(l);
      if (l.comMovimento) marcadasSemTarefa.push(l);
      continue;
    }
    vinculadas.add(String(t.id));
    if (t.data && l.data && String(t.data).slice(0, 10) !== String(l.data).slice(0, 10)) dataMudou.push({ linha: l, tarefa: t });
  }
  const novas = doTipo.filter((t) => !vinculadas.has(String(t.id)));
  // Linha sem ID de tarefa não prova inconsistência (é o caso das medições de antes desta regra): só é listada à parte.
  return { inconsistente: novas.length > 0 || excluidas.length > 0, novas, excluidas, semVinculo, dataMudou, marcadasSemTarefa };
}

const ehDiaUtil = (d) => d.getUTCDay() !== 0 && d.getUTCDay() !== 6;

/** Soma dias úteis (sábado e domingo não contam; feriado ainda não entra) a uma data "AAAA-MM-DD". */
function somarDiasUteis(isoData, dias) {
  const d = new Date(String(isoData).slice(0, 10) + 'T00:00:00Z');
  let falta = dias;
  while (falta > 0) { d.setUTCDate(d.getUTCDate() + 1); if (ehDiaUtil(d)) falta--; }
  return d.toISOString().slice(0, 10);
}

/** Prazo do replanejamento a partir do dia em que a inconsistência apareceu, e se já estourou em `hoje` (aí avisa a Diretoria). */
function prazoDoReplanejamento(detectadaEm, hoje) {
  const limite = somarDiasUteis(detectadaEm, PRAZO_REPLANEJAMENTO_DIAS_UTEIS);
  const vencido = String(hoje).slice(0, 10) > limite;
  return { limite, vencido, avisaDiretoria: vencido };
}

/**
 * Tarefa comercial (Demanda, tipo 1010) x terceirização do físico (tipo 1017), ligadas por tarefa ligada do ClickUp.
 * comerciais: tarefas das 3 listas do comercial; fisicas: tarefas dos projetos (opcional: sem elas só vale 'tem alguma tarefa ligada'). Cada tarefa traz `ligadas` (ids ligados, dos dois lados).
 * - comercialSemFisica: tarefa comercial sem nenhuma terceirização do físico ligada (o vínculo tem que existir; não se casa por nome).
 * - fisicaSemComercial: terceirização do físico sem tarefa comercial ligada: só informação (serviço ainda não solicitado), nunca erro.
 */
function compararComercialComFisico({ comerciais, fisicas }) {
  const fis = tarefasDoTipo(fisicas || [], TIPO_TERCEIRIZACAO);
  const idsFis = new Set(fis.map((t) => String(t.id)));
  const com = (comerciais || []).filter((t) => Number(t.tipo) === TIPO_DEMANDA && !t.pai && !t.arquivada && !tarefaComercialEncerrada(t));
  const idsCom = new Set(com.map((t) => String(t.id)));
  const ligadaA = (t, ids) => (t.ligadas || []).some((id) => ids.has(String(id)));
  const fisLigadasPorCom = new Set();
  for (const c of com) for (const id of c.ligadas || []) if (idsFis.has(String(id))) fisLigadasPorCom.add(String(id));
  const semLeituraDoFisico = !fisicas;
  const comercialSemFisica = com.filter((c) => (semLeituraDoFisico ? !(c.ligadas || []).length : !ligadaA(c, idsFis) && !fis.some((f) => (f.ligadas || []).map(String).includes(String(c.id)))));
  const fisicaSemComercial = fis.filter((f) => !fisLigadasPorCom.has(String(f.id)) && !ligadaA(f, idsCom));
  return { comercialSemFisica, fisicaSemComercial, inconsistente: comercialSemFisica.length > 0 };
}

module.exports = { TIPO_MEDICAO, TIPO_TERCEIRIZACAO, TIPO_DEMANDA, compararComercialComFisico, projetoEncerrado, tarefaComercialEncerrada, STATUS_ENCERRADOS, PRAZO_REPLANEJAMENTO_DIAS_UTEIS, tarefasDoTipo, compararFisicoComFinanceiro, somarDiasUteis, prazoDoReplanejamento };
