// Relatório semanal (PO, Diretoria, Financeiro). Funções puras; a leitura do banco fica na rota.
// Decisões do Beto de 05/12/2026: seções de Aprovação e Medição (tarefas em atraso ou que vencem em 15 dias),
// por setor e agrupadas por cliente; problema limpado que continua entra a partir da 2ª semana.
const { CADASTRO_CAMPOS, EXECUCAO } = require('./alertasCentral');

const TIPO_MEDICAO = 1006;
const TIPO_APROVACAO = 1018;
const JANELA_DIAS = 15;
const NOME_TIPO = { [TIPO_APROVACAO]: 'Aprovação', [TIPO_MEDICAO]: 'Medição' };

const DIA_MS = 24 * 60 * 60 * 1000;
const dataFortaleza = (ms) => new Date(Number(ms)).toLocaleDateString('en-CA', { timeZone: 'America/Fortaleza' }); // AAAA-MM-DD
const diasEntre = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DIA_MS); // b - a

/** Tarefas abertas de Aprovação e Medição de um projeto, prontas para gravar em Tarefas_Marco. */
function extrairMarcos(tasks, projeto, { estaFechada = () => false, agora = new Date().toISOString() } = {}) {
  const linhas = [];
  for (const t of tasks || []) {
    const tipo = Number(t && t.custom_item_id);
    if (tipo !== TIPO_APROVACAO && tipo !== TIPO_MEDICAO) continue;
    if (!t.due_date || estaFechada(t)) continue;
    linhas.push({
      ID: String(t.id), ID_Projeto: projeto.ID_Projeto, Tipo: NOME_TIPO[tipo], Nome: t.name || '',
      Vencimento: dataFortaleza(t.due_date), Status: (t.status && t.status.status) || '',
      Responsavel: (t.assignees || []).map((a) => a.username).filter(Boolean).join(', '),
      Link_ClickUp: `https://app.clickup.com/t/${t.id}`, Atualizado_Em: agora,
    });
  }
  return linhas;
}

/** Só projeto do Par: nome começa com ARQ-, INF- ou SAN- (mesma regra da tela de Projetos). Listas do ClickUp que não são projeto ficam de fora. */
const ehProjetoDoPar = (p) => /^(ARQ|INF|SAN)-/i.test(p.Nome || '') || /CENTRO ESPECIALIZADO DE REABILITA/i.test(p.Nome || '');

/** Projeto criado só para testar o sistema (ex.: ARQ-TESTE NOTIFICACAO): não entra em relatório nem em retrato. Decisão do Beto, 05/12/2026. */
const ehProjetoDeTeste = (p) => /(^|[^A-Za-zÀ-ÿ])TESTE([^A-Za-zÀ-ÿ]|$)/i.test(p.Nome || '');

const porNome = (a, b) => String(a).localeCompare(String(b), 'pt-BR');

/** Agrupa por setor e, dentro, por cliente. Cada item traz dias (negativo = atrasado). */
function agruparMarcos(marcos, projetoPorId, hoje, tipo) {
  const porSetor = new Map();
  for (const m of marcos) {
    if (m.Tipo !== tipo) continue;
    const p = projetoPorId.get(m.ID_Projeto);
    if (!p) continue;
    const dias = diasEntre(hoje, m.Vencimento);
    if (dias > JANELA_DIAS) continue; // atrasado (dias < 0) ou vence nos próximos 15 dias
    const setor = p.Setor || 'Sem setor';
    const cliente = p.Cliente || 'Sem cliente';
    if (!porSetor.has(setor)) porSetor.set(setor, new Map());
    const clientes = porSetor.get(setor);
    if (!clientes.has(cliente)) clientes.set(cliente, []);
    clientes.get(cliente).push({ projeto: p.Nome, tarefa: m.Nome, vencimento: m.Vencimento, dias, situacao: dias < 0 ? 'Atrasada' : 'A vencer', status: m.Status, responsavel: m.Responsavel, link: m.Link_ClickUp });
  }
  return [...porSetor.entries()].sort((a, b) => porNome(a[0], b[0])).map(([setor, clientes]) => ({
    setor,
    clientes: [...clientes.entries()].sort((a, b) => porNome(a[0], b[0])).map(([cliente, itens]) => ({
      cliente, itens: itens.sort((x, y) => x.dias - y.dias || porNome(x.projeto, y.projeto)),
    })),
  }));
}

/** Alerta ativo que alguém limpou e que continua: semanas = a partir da 1ª limpeza (1ª semana = até 6 dias). */
function persistentes(alertas, projetoPorId, hoje, perfil) {
  const saida = [];
  for (const a of alertas) {
    if (String(a.Status || '').toLowerCase() !== 'ativo' || !a.Visto_Registro) continue;
    // Mesma regra da central: só o que é destinado ao perfil de quem lê (a Diretoria vê todos).
    if (perfil && perfil !== 'Diretoria' && !(a.Setor_Destino || '').split(',').some((s) => s.trim() === perfil || s.trim() === 'Todos')) continue;
    let reg = [];
    try { reg = JSON.parse(a.Visto_Registro) || []; } catch { reg = []; }
    const primeiro = reg.map((r) => r.em).filter(Boolean).sort()[0];
    if (!primeiro) continue;
    const dias = diasEntre(dataFortaleza(Date.parse(primeiro)), hoje);
    const semanas = Math.floor(dias / 7) + 1;
    if (semanas < 2) continue; // a partir da 2ª semana
    const p = projetoPorId.get(a.ID_Projeto);
    saida.push({ tipo: a.Tipo_Alerta, projeto: p ? p.Nome : '', setor: p ? p.Setor : '', mensagem: a.Mensagem, limpadoDesde: dataFortaleza(Date.parse(primeiro)), semanas, limpadoPor: [...new Set(reg.map((r) => r.nome).filter(Boolean))].join(', ') });
  }
  return saida.sort((x, y) => y.semanas - x.semanas || porNome(x.projeto, y.projeto));
}

/** Quantos alertas ativos de cada tipo (da lista `tipos`) por projeto. Cadastro = campo faltando; execução = atraso e rotina da tarefa. */
function contarPorProjeto(alertas, projetoPorId, tipos) {
  const mapa = new Map();
  for (const a of alertas) {
    if (String(a.Status || '').toLowerCase() !== 'ativo' || !tipos.includes(a.Tipo_Alerta)) continue;
    const p = projetoPorId.get(a.ID_Projeto);
    if (!p) continue;
    if (!mapa.has(p.ID_Projeto)) mapa.set(p.ID_Projeto, { setor: p.Setor || 'Sem setor', cliente: p.Cliente || '', projeto: p.Nome, total: 0, porTipo: {} });
    const l = mapa.get(p.ID_Projeto);
    l.total++;
    l.porTipo[a.Tipo_Alerta] = (l.porTipo[a.Tipo_Alerta] || 0) + 1;
  }
  return [...mapa.values()].sort((x, y) => porNome(x.setor, y.setor) || y.total - x.total);
}
const cadastro = (alertas, projetoPorId) => contarPorProjeto(alertas, projetoPorId, CADASTRO_CAMPOS);
const execucao = (alertas, projetoPorId) => contarPorProjeto(alertas, projetoPorId, EXECUCAO);

function planejamentos(plans, projetoPorId) {
  const pega = (status) => plans.filter((p) => p.Status === status && projetoPorId.has(p.ID_Projeto))
    .map((p) => ({ projeto: p.Nome_Projeto, cliente: p.Cliente, setor: p.Setor, aprovador: p.Resp_Aprovacao, criadoEm: p.Criado_Em }))
    .sort((a, b) => porNome(a.setor, b.setor) || porNome(a.projeto, b.projeto));
  return { pendentes: pega('Pendente Aprovação'), rejeitados: pega('Rejeitado') };
}

/** `projetos` já filtrados pelo que o usuário pode ver. */
function montarRelatorio({ hoje, projetos, marcos, planejamentos: plans, alertas, perfil, sincronizadoEm = null }) {
  const projetoPorId = new Map(projetos.map((p) => [p.ID_Projeto, p]));
  const visiveis = (lista) => lista.filter((x) => projetoPorId.has(x.ID_Projeto));
  return {
    geradoEm: new Date().toISOString(), referencia: hoje, janelaDias: JANELA_DIAS, sincronizadoEm,
    aprovacoes: agruparMarcos(visiveis(marcos), projetoPorId, hoje, 'Aprovação'),
    medicoes: agruparMarcos(visiveis(marcos), projetoPorId, hoje, 'Medição'),
    planejamentos: planejamentos(plans, projetoPorId),
    persistentes: persistentes(visiveis(alertas), projetoPorId, hoje, perfil),
    cadastro: cadastro(alertas, projetoPorId),
    execucao: execucao(alertas, projetoPorId),
  };
}

module.exports = { ehProjetoDoPar, ehProjetoDeTeste, TIPO_MEDICAO, TIPO_APROVACAO, JANELA_DIAS, dataFortaleza, diasEntre, extrairMarcos, agruparMarcos, persistentes, cadastro, execucao, planejamentos, montarRelatorio };
