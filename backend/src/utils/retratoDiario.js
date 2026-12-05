// Retrato diário do relatório da semana (decisão do Beto, 05/12/2026): uma foto por dia do que está atrasado e a vencer,
// para medir a evolução semana a semana (resolvidas, novas, adiadas, persistentes). Funções puras; a gravação fica em
// services/retratoService.js. Não guarda nome de pessoa: a medição é por setor, cliente e projeto.
const { ehProjetoDoPar, ehProjetoDeTeste, diasEntre, cadastro, planejamentos, persistentes } = require('./relatorioSemanal');
const { HIGIENE_DE_CADASTRO } = require('./alertasCentral');

const SEM_SETOR = 'Sem setor';
const JANELA_A_VENCER = 15;
const BLOCO_DO_TIPO = { 'Aprovação': 'aprovacao', 'Medição': 'medicao' };

// Mesma regra de isBacklog do sincronizador: tarefa ainda na fila de planejamento.
const statusEmBacklog = (status) => ['backlog', 'a planejar'].includes(String(status || '').trim().toLowerCase());
const ativo = (p) => ehProjetoDoPar(p) && !ehProjetoDeTeste(p) && !/conclu|arquiv/i.test(p.Status || '');

/**
 * Monta as duas listas que vão para o banco.
 * marcoRows: uma linha por tarefa aberta de Aprovação/Medição (com prazo), no dia.
 * diaRows: números agregados por setor e bloco (inclui zeros: "zerado" também é um dado).
 * tarefasAbertas: { [ID_Projeto]: { abertas, semBacklog } } contado na sincronização (denominador do cadastro).
 */
function montarRetrato({ hoje, projetos, marcos, planejamentos: plans, alertas, tarefasAbertas = {} }) {
  const doPar = projetos.filter(ativo);
  const porId = new Map(doPar.map((p) => [p.ID_Projeto, p]));
  const setorDe = (p) => p.Setor || SEM_SETOR;
  const setores = [...new Set(doPar.map(setorDe))].sort();

  const marcoRows = [];
  const conta = {}; // setor|bloco -> { abertas, atrasadas, a_vencer_15, backlog }
  const chave = (s, b) => `${s}|${b}`;
  for (const s of setores) for (const b of Object.values(BLOCO_DO_TIPO)) conta[chave(s, b)] = { abertas: 0, atrasadas: 0, a_vencer_15: 0, backlog: 0 };

  for (const m of marcos) {
    const p = porId.get(m.ID_Projeto);
    const bloco = BLOCO_DO_TIPO[m.Tipo];
    if (!p || !bloco || !m.Vencimento) continue;
    const dias = diasEntre(hoje, m.Vencimento);
    const backlog = statusEmBacklog(m.Status);
    marcoRows.push({
      ID: `${hoje}|${m.ID}`, Data: hoje, ID_Tarefa: String(m.ID), ID_Projeto: p.ID_Projeto, Setor: setorDe(p), Cliente: p.Cliente || '',
      Tipo: m.Tipo, Nome: m.Nome || '', Vencimento: m.Vencimento, Status: m.Status || '', Dias: String(dias),
      Atrasada: dias < 0 && !backlog ? '1' : '0', Backlog: backlog ? '1' : '0',
    });
    const c = conta[chave(setorDe(p), bloco)];
    if (backlog) { c.backlog++; continue; } // backlog fica fora dos percentuais; a linha da tarefa guarda o resto
    c.abertas++;
    if (dias < 0) c.atrasadas++;
    else if (dias <= JANELA_A_VENCER) c.a_vencer_15++;
  }

  const diaRows = [];
  const poe = (setor, bloco, medida, valor) => diaRows.push({ ID: `${hoje}|${setor}|${bloco}|${medida}`, Data: hoje, Setor: setor, Bloco: bloco, Medida: medida, Valor: String(valor) });

  for (const s of setores) {
    for (const b of Object.values(BLOCO_DO_TIPO)) for (const [medida, valor] of Object.entries(conta[chave(s, b)])) poe(s, b, medida, valor);
  }

  const plan = planejamentos(plans, porId);
  const cad = cadastro(alertas, porId);
  const persist = persistentes(alertas.filter((a) => porId.has(a.ID_Projeto)), porId, hoje, 'Diretoria');
  // Tarefas distintas com alguma pendência de cadastro: o alerta traz o link da tarefa; sem link, conta o próprio alerta.
  const tarefasComPendencia = {};
  const pendenciasPorTipo = {};
  for (const a of alertas) {
    const p = porId.get(a.ID_Projeto);
    if (!p || String(a.Status || '').toLowerCase() !== 'ativo' || !HIGIENE_DE_CADASTRO.includes(a.Tipo_Alerta)) continue;
    const s = setorDe(p);
    (tarefasComPendencia[s] = tarefasComPendencia[s] || new Set()).add(a.Link_ClickUp || a.ID);
    pendenciasPorTipo[s] = pendenciasPorTipo[s] || {};
    pendenciasPorTipo[s][a.Tipo_Alerta] = (pendenciasPorTipo[s][a.Tipo_Alerta] || 0) + 1;
  }

  for (const s of setores) {
    poe(s, 'planejamento', 'pendentes', plan.pendentes.filter((x) => (x.setor || SEM_SETOR) === s).length);
    poe(s, 'planejamento', 'rejeitados', plan.rejeitados.filter((x) => (x.setor || SEM_SETOR) === s).length);
    const cs = cad.filter((c) => c.setor === s);
    poe(s, 'cadastro', 'pendencias', cs.reduce((n, c) => n + c.total, 0));
    poe(s, 'cadastro', 'tarefas_com_pendencia', tarefasComPendencia[s] ? tarefasComPendencia[s].size : 0);
    poe(s, 'cadastro', 'projetos_com_pendencia', cs.length);
    poe(s, 'cadastro', 'projetos_ativos', doPar.filter((p) => setorDe(p) === s).length);
    for (const [tipo, n] of Object.entries(pendenciasPorTipo[s] || {})) poe(s, 'cadastro_tipo', tipo, n);
    const ps = doPar.filter((p) => setorDe(p) === s).map((p) => tarefasAbertas[p.ID_Projeto] || { abertas: 0, semBacklog: 0 });
    poe(s, 'tarefas', 'abertas', ps.reduce((n, t) => n + (t.abertas || 0), 0));
    poe(s, 'tarefas', 'abertas_sem_backlog', ps.reduce((n, t) => n + (t.semBacklog || 0), 0));
    const pe = persist.filter((x) => (x.setor || SEM_SETOR) === s);
    poe(s, 'persistente', 'total', pe.length);
    poe(s, 'persistente', 'maior_idade_semanas', pe.reduce((m, x) => Math.max(m, x.semanas), 0));
  }
  return { marcoRows, diaRows };
}

module.exports = { montarRetrato, statusEmBacklog, SEM_SETOR, JANELA_A_VENCER };
