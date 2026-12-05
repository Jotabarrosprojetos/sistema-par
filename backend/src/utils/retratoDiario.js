// Retrato diário do relatório da semana (decisão do Beto, 05/12/2026): uma foto por dia do que está atrasado e a vencer,
// para medir a evolução semana a semana (resolvidas, novas, adiadas, persistentes). Funções puras; a gravação fica em
// services/retratoService.js. Não guarda nome de pessoa: a medição é por setor, cliente e projeto.
const { ehProjetoDoPar, ehProjetoDeTeste, diasEntre, cadastro, execucao, planejamentos, persistentes } = require('./relatorioSemanal');
const { CADASTRO_CAMPOS, EXECUCAO } = require('./alertasCentral');

const SEM_SETOR = 'Sem setor';
const JANELA_A_VENCER = 15;
const BLOCO_DO_TIPO = { 'Aprovação': 'aprovacao', 'Medição': 'medicao' };
// Metas do Beto (05/12/2026), sempre em percentual do total do setor: no máximo 5% de atrasadas (Aprovação e Medição) e de
// tarefas com pendência de cadastro; planejamentos parados e execução em atraso, a meta é zerar.
const META = { atrasadas_pct_max: 5, cadastro_pct_max: 5, planejamentos_parados: 0 };

// Mesma regra de isBacklog do sincronizador: tarefa ainda na fila de planejamento.
const statusEmBacklog = (status) => ['backlog', 'a planejar'].includes(String(status || '').trim().toLowerCase());
const ativo = (p) => ehProjetoDoPar(p) && !ehProjetoDeTeste(p) && !/conclu|arquiv/i.test(p.Status || '');

/**
 * Monta as duas listas que vão para o banco.
 * marcoRows: uma linha por tarefa aberta de Aprovação/Medição (com prazo), no dia.
 * diaRows: números agregados por setor e bloco (inclui zeros: "zerado" também é um dado).
 * tarefasAbertas: { [ID_Projeto]: { abertas, semBacklog } } contado na sincronização (denominador do cadastro).
 */
function montarRetrato({ hoje, projetos, marcos, planejamentos: plans, alertas, tarefasAbertas = {}, origem = 'real' }) {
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
      Atrasada: dias < 0 ? '1' : '0', Backlog: backlog ? '1' : '0', Origem: origem,
    });
    const c = conta[chave(setorDe(p), bloco)];
    if (backlog) c.backlog++; // decisão do Beto (05/12/2026): backlog com prazo vencido continua atrasada; a contagem só informa quantas são
    c.abertas++;
    if (dias < 0) c.atrasadas++;
    else if (dias <= JANELA_A_VENCER) c.a_vencer_15++;
  }

  const diaRows = [];
  const poe = (setor, bloco, medida, valor) => diaRows.push({ ID: `${hoje}|${setor}|${bloco}|${medida}`, Data: hoje, Setor: setor, Bloco: bloco, Medida: medida, Valor: String(valor), Origem: origem });

  for (const s of setores) {
    for (const b of Object.values(BLOCO_DO_TIPO)) for (const [medida, valor] of Object.entries(conta[chave(s, b)])) poe(s, b, medida, valor);
  }

  const plan = planejamentos(plans, porId);
  const persist = persistentes(alertas.filter((a) => porId.has(a.ID_Projeto)), porId, hoje, 'Diretoria');
  // Tarefas distintas com alguma pendência: o alerta traz o link da tarefa; sem link, conta o próprio alerta.
  const porTipo = (tipos) => {
    const tarefas = {}; const tipoN = {};
    for (const a of alertas) {
      const p = porId.get(a.ID_Projeto);
      if (!p || String(a.Status || '').toLowerCase() !== 'ativo' || !tipos.includes(a.Tipo_Alerta)) continue;
      const s = setorDe(p);
      (tarefas[s] = tarefas[s] || new Set()).add(a.Link_ClickUp || a.ID);
      tipoN[s] = tipoN[s] || {};
      tipoN[s][a.Tipo_Alerta] = (tipoN[s][a.Tipo_Alerta] || 0) + 1;
    }
    return { tarefas, tipoN };
  };
  const cad = porTipo(CADASTRO_CAMPOS);
  const exe = porTipo(EXECUCAO);
  const cadProj = cadastro(alertas, porId);
  const exeProj = execucao(alertas, porId);

  for (const s of setores) {
    poe(s, 'planejamento', 'pendentes', plan.pendentes.filter((x) => (x.setor || SEM_SETOR) === s).length);
    poe(s, 'planejamento', 'rejeitados', plan.rejeitados.filter((x) => (x.setor || SEM_SETOR) === s).length);
    for (const [bloco, grupo, projs] of [['cadastro', cad, cadProj], ['execucao', exe, exeProj]]) {
      const cs = projs.filter((c) => c.setor === s);
      poe(s, bloco, 'pendencias', cs.reduce((n, c) => n + c.total, 0));
      poe(s, bloco, 'tarefas_com_pendencia', grupo.tarefas[s] ? grupo.tarefas[s].size : 0);
      poe(s, bloco, 'projetos_com_pendencia', cs.length);
      for (const [tipo, n] of Object.entries(grupo.tipoN[s] || {})) poe(s, `${bloco}_tipo`, tipo, n);
    }
    poe(s, 'cadastro', 'projetos_ativos', doPar.filter((p) => setorDe(p) === s).length);
    const ps = doPar.filter((p) => setorDe(p) === s).map((p) => tarefasAbertas[p.ID_Projeto] || { abertas: 0, semBacklog: 0 });
    poe(s, 'tarefas', 'abertas', ps.reduce((n, t) => n + (t.abertas || 0), 0));
    poe(s, 'tarefas', 'abertas_sem_backlog', ps.reduce((n, t) => n + (t.semBacklog || 0), 0));
    const pe = persist.filter((x) => (x.setor || SEM_SETOR) === s);
    poe(s, 'persistente', 'total', pe.length);
    poe(s, 'persistente', 'maior_idade_semanas', pe.reduce((m, x) => Math.max(m, x.semanas), 0));
  }
  return { marcoRows, diaRows };
}

const pct = (parte, total) => (total > 0 ? Math.round((parte / total) * 1000) / 10 : null);

/**
 * Indicadores simples para o cartão: número, percentual do total e a meta. `diaRows` vem de montarRetrato;
 * `denominadores` ({ [setor]: tarefas abertas sem backlog }) substitui o total de tarefas quando só se tem a última foto.
 * Devolve { porSetor, total, meta }; percentual nulo quando não há total para dividir.
 */
function indicadoresDe(diaRows, denominadores = null) {
  const v = (s, b, m) => { const r = diaRows.find((x) => x.Setor === s && x.Bloco === b && x.Medida === m); return r ? Number(r.Valor) : 0; };
  const setores = [...new Set(diaRows.map((r) => r.Setor))];
  const um = (s) => {
    const tarefas = denominadores ? (denominadores[s] || 0) : v(s, 'tarefas', 'abertas_sem_backlog');
    const marco = (b) => ({ abertas: v(s, b, 'abertas'), atrasadas: v(s, b, 'atrasadas'), aVencer: v(s, b, 'a_vencer_15'), pct: pct(v(s, b, 'atrasadas'), v(s, b, 'abertas')) });
    return {
      aprovacao: marco('aprovacao'), medicao: marco('medicao'),
      planejamento: { parados: v(s, 'planejamento', 'pendentes') + v(s, 'planejamento', 'rejeitados'), rejeitados: v(s, 'planejamento', 'rejeitados') },
      cadastro: { tarefasComPendencia: v(s, 'cadastro', 'tarefas_com_pendencia'), projetos: v(s, 'cadastro', 'projetos_com_pendencia'), projetosAtivos: v(s, 'cadastro', 'projetos_ativos'), tarefasAbertas: tarefas, pct: pct(v(s, 'cadastro', 'tarefas_com_pendencia'), tarefas) },
      execucao: { tarefasComPendencia: v(s, 'execucao', 'tarefas_com_pendencia'), projetos: v(s, 'execucao', 'projetos_com_pendencia'), tarefasAbertas: tarefas, pct: pct(v(s, 'execucao', 'tarefas_com_pendencia'), tarefas) },
    };
  };
  const porSetor = Object.fromEntries(setores.map((s) => [s, um(s)]));
  const soma = (f) => Object.values(porSetor).reduce((n, x) => n + f(x), 0);
  const marcoTotal = (b) => { const abertas = soma((x) => x[b].abertas); const atrasadas = soma((x) => x[b].atrasadas); return { abertas, atrasadas, aVencer: soma((x) => x[b].aVencer), pct: pct(atrasadas, abertas) }; };
  const tarefasAbertas = soma((x) => x.cadastro.tarefasAbertas);
  const total = {
    aprovacao: marcoTotal('aprovacao'), medicao: marcoTotal('medicao'),
    planejamento: { parados: soma((x) => x.planejamento.parados), rejeitados: soma((x) => x.planejamento.rejeitados) },
    cadastro: { tarefasComPendencia: soma((x) => x.cadastro.tarefasComPendencia), projetos: soma((x) => x.cadastro.projetos), projetosAtivos: soma((x) => x.cadastro.projetosAtivos), tarefasAbertas, pct: pct(soma((x) => x.cadastro.tarefasComPendencia), tarefasAbertas) },
    execucao: { tarefasComPendencia: soma((x) => x.execucao.tarefasComPendencia), projetos: soma((x) => x.execucao.projetos), tarefasAbertas, pct: pct(soma((x) => x.execucao.tarefasComPendencia), tarefasAbertas) },
  };
  return { porSetor, total, meta: META };
}

module.exports = { montarRetrato, indicadoresDe, statusEmBacklog, SEM_SETOR, JANELA_A_VENCER, META };
