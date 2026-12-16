const db = process.env.USE_POSTGRES === 'true' ? require('./postgresService') : require('./googleSheetsService');
const { parseDinheiro, passaDoLimitePercentual } = require('../utils/dinheiro');
const { broadcast, sendToUser } = require('./websocketService');
const { v4: uuidv4 } = require('uuid');
const { calcularMedicoesComOPP } = require('./medicoesService');
const { projetosComTetoJustificado } = require('../utils/justificativaTeto');
const { regrasDoPlano } = require('../utils/regrasPlanejamento');

// ── Constantes PAR (espelha planejamento.js) ──────────────────────────────────
// Terceirizados: soma sobre o valor do contrato, 20% bloqueia e 15% avisa (decisao do Beto, 29/11/2026).
// A regra de 25% e outra: cada item sobre o seu valorRef (planejamento.js).
const TETO_AVISO        = parseFloat(process.env.TETO_TERCEIROS_AVISO    || '15');
const TETO_BLOQUEIO     = 20;   // HARDCODE PAR — nunca muda por .env
// Margem mínima e teto do custo de produção por data de criação do plano: utils/regrasPlanejamento.js (Beto, 10/12/2026)
const MAX_HORAS_TAREFA  = 16;   // HARDCODE PAR — acima exige particionamento
const DIAS_SEM_ATUALIZACAO = parseInt(process.env.ALERTA_DIAS_SEM_ATUALIZACAO || '2');
const DIAS_A_PLANEJAR      = parseInt(process.env.ALERTA_DIAS_A_PLANEJAR      || '7');


// Parser dual-formato pra campos monetários de texto (Valor_Global,
// Valor_Contratado): lê tanto BR ("367.211,45") quanto EN ("367211.45" —
// o que sai de String(numero) quando tem casas decimais). parseFloat() cru
// só lê EN certo; sem isso, projetos com valor em formato BR legítimo
// ficavam com percAlertaTerceiros/isProjetoReal errados. Mesmo parser já
// usado em oppService.js/planejamento.js/relatorios.js.
function pBR(v) {
  return parseDinheiro(v);
}

function diasUteisDesde(date) {
  const now = new Date();
  const start = new Date(date);
  let count = 0;
  const cursor = new Date(start);
  // Cap em 999 para evitar loop infinito em datas muito antigas
  while (cursor < now && count < 999) {
    cursor.setDate(cursor.getDate() + 1);
    if (cursor.getDay() !== 0 && cursor.getDay() !== 6) count++;
  }
  return count;
}

/**
 * Verificação completa: lê tudo 1x, analisa em memória, escreve em lote.
 * Total de chamadas à API: 4 leituras + até 2 escritas em lote.
 */
async function checkAllAlerts() {
  try {
    const now = new Date();

    // ── 1. Leitura única de todas as abas necessárias ──
    const [projects, terceirizados, medicoes, alertasAll] = await Promise.all([
      db.readSheet('Projetos_Contratos'),
      db.readSheet('Terceirizados'),
      db.readSheet('Medicoes'),
      db.readSheet('Alertas'),
    ]);

    const activeAlerts = alertasAll.filter(a => a.Status === 'ativo' || a.Status === 'Ativo');

    // Alertas ignorados manualmente ("Ignorar 30d" na tela): não recriar o
    // MESMO problema por 30 dias. Pra tipos que podem ter mais de uma
    // ocorrência simultânea no mesmo projeto (uma medição/etapa diferente,
    // uma NF diferente), a chave inclui esse identificador — senão, ignorar
    // uma medição atrasada silenciaria também um atraso de outra medição
    // completamente diferente no mesmo projeto.
    // (chaveEspecifica fica no nível do módulo, logo abaixo de nfDoAlertaFatura)
    const IGNORADO_TTL_MS = 30 * 24 * 60 * 60 * 1000;
    const ignoradosRecentes = new Set(
      alertasAll
        .filter(a => a.Status === 'ignorado' && a.Data_Geracao && (now - new Date(a.Data_Geracao)) < IGNORADO_TTL_MS)
        .map(a => `${a.Tipo_Alerta}|${a.ID_Projeto}|${chaveEspecifica(a.Tipo_Alerta, a.Mensagem)}`)
    );

    // Projeto real = tem contrato ou valor global > 0 (exclui iterações de sprint do ClickUp)
    const isProjetoReal = (p) =>
      pBR(p.Valor_Global || 0) > 0 || (p.Nr_Contrato && String(p.Nr_Contrato).trim() !== '');

    // Índices em memória
    const projectMap = {};
    for (const p of projects) projectMap[p.ID_Projeto] = p;

    const tercByProject = {};
    for (const t of terceirizados) {
      if (t.Status === 'Cancelado') continue;
      if (!tercByProject[t.ID_Projeto]) tercByProject[t.ID_Projeto] = [];
      tercByProject[t.ID_Projeto].push(t);
    }

    const medicoesByProject = {};
    for (const m of medicoes) {
      if (!medicoesByProject[m.ID_Projeto]) medicoesByProject[m.ID_Projeto] = [];
      medicoesByProject[m.ID_Projeto].push(m);
    }

    // Índice de alertas ativos por tipo+projeto (para dedup rápido)
    const activeIndex = {}; // `${tipo}|${idProjeto}` -> alert
    for (const a of activeAlerts) {
      activeIndex[`${a.Tipo_Alerta}|${a.ID_Projeto}`] = a;
    }

    const toResolveIds = new Set();
    const toCreate = [];

    // ─────────────────────────────────────────
    // 2a. PAR_PLANEJAMENTO_ATRASADO
    // ─────────────────────────────────────────
    for (const a of activeAlerts) {
      if (a.Tipo_Alerta !== 'PAR_PLANEJAMENTO_ATRASADO') continue;
      const p = projectMap[a.ID_Projeto];
      if (!p || p.Status !== 'A Planejar') { toResolveIds.add(a.ID); continue; }
      const updatedAt = p.Atualizado_Em ? new Date(p.Atualizado_Em) : (p.Criado_Em ? new Date(p.Criado_Em) : null);
      if (!updatedAt) continue;
      if (Math.floor((now - updatedAt) / 86400000) < DIAS_A_PLANEJAR) toResolveIds.add(a.ID);
    }
    for (const p of projects) {
      if (p.Status !== 'A Planejar') continue;
      if (!isProjetoReal(p)) continue;
      const updatedAt = p.Atualizado_Em ? new Date(p.Atualizado_Em) : (p.Criado_Em ? new Date(p.Criado_Em) : null);
      if (!updatedAt) continue;
      const diff = Math.floor((now - updatedAt) / 86400000);
      if (diff < DIAS_A_PLANEJAR) continue;
      if (activeIndex[`PAR_PLANEJAMENTO_ATRASADO|${p.ID_Projeto}`]) continue;
      toCreate.push({
        tipo: 'PAR_PLANEJAMENTO_ATRASADO', idProjeto: p.ID_Projeto,
        mensagem: `Projeto "${p.Nome}" está em "A Planejar" há ${diff} dias sem movimentação.`,
        nivel: 'warning', setorDestino: ['PO', 'Coordenador'],
      });
    }

    // ─────────────────────────────────────────
    // 2b. TETO_TERCEIROS
    // ─────────────────────────────────────────
    const percMap = {};
    for (const p of projects) {
      const vg = pBR(p.Valor_Global || 0);
      if (vg === 0) { percMap[p.ID_Projeto] = 0; continue; }
      const total = (tercByProject[p.ID_Projeto] || []).reduce((s, t) => s + pBR(t.Valor_Contratado || 0), 0);
      percMap[p.ID_Projeto] = (total / vg) * 100;
    }

    // Com justificativa no planejamento (ressalva ou bypass), o teto está justificado: sem alerta (decisão do Beto, 29/11/2026)
    const tetoJustificado = projetosComTetoJustificado(await db.readSheet('Planejamentos'));

    for (const a of activeAlerts) {
      if ((a.Tipo_Alerta === 'TETO_TERCEIROS_BLOQUEIO' || a.Tipo_Alerta === 'TETO_TERCEIROS_AVISO') && tetoJustificado.has(a.ID_Projeto)) { toResolveIds.add(a.ID); continue; }
      if (a.Tipo_Alerta === 'TETO_TERCEIROS_BLOQUEIO') {
        if ((percMap[a.ID_Projeto] ?? 0) <= TETO_BLOQUEIO) toResolveIds.add(a.ID); // exatamente 20% passa, como no planejamento e no módulo Terceirizados
      } else if (a.Tipo_Alerta === 'TETO_TERCEIROS_AVISO') {
        if ((percMap[a.ID_Projeto] ?? 0) < TETO_AVISO) toResolveIds.add(a.ID);
      }
    }
    for (const p of projects) {
      const perc = percMap[p.ID_Projeto] ?? 0;
      if (tetoJustificado.has(p.ID_Projeto)) continue;
      if (perc > TETO_BLOQUEIO && !activeIndex[`TETO_TERCEIROS_BLOQUEIO|${p.ID_Projeto}`]) {
        toCreate.push({
          tipo: 'TETO_TERCEIROS_BLOQUEIO', idProjeto: p.ID_Projeto,
          mensagem: `BLOQUEIO: Terceirizados do projeto "${p.Nome}" atingiram ${perc.toFixed(1)}% do contrato (limite: ${TETO_BLOQUEIO}%).`,
          nivel: 'error', setorDestino: ['PO', 'Comercial', 'Coordenador'],
        });
      } else if (perc >= TETO_AVISO && perc <= TETO_BLOQUEIO && !activeIndex[`TETO_TERCEIROS_AVISO|${p.ID_Projeto}`]) {
        toCreate.push({
          tipo: 'TETO_TERCEIROS_AVISO', idProjeto: p.ID_Projeto,
          mensagem: `AVISO: Terceirizados do projeto "${p.Nome}" em ${perc.toFixed(1)}% do contrato (aviso: ${TETO_AVISO}%).`,
          nivel: 'warning', setorDestino: ['PO', 'Comercial'],
        });
      }
    }

    // ─────────────────────────────────────────
    // 2c. MEDICAO_ATRASADA / MEDICAO_PROXIMA
    // ─────────────────────────────────────────
    // Índice de medições ativas para resolução
    const medicaoIndex = {}; // `${idProjeto}|${etapa}` -> medicao
    for (const m of medicoes) {
      medicaoIndex[`${m.ID_Projeto}|${m.Etapa}`] = m;
    }

    for (const a of activeAlerts) {
      if (a.Tipo_Alerta !== 'MEDICAO_ATRASADA' && a.Tipo_Alerta !== 'MEDICAO_PROXIMA') continue;
      const key = Object.keys(medicaoIndex).find(k => k.startsWith(a.ID_Projeto + '|') && a.Mensagem.includes(k.split('|')[1]));
      if (!key) { toResolveIds.add(a.ID); continue; }
      const m = medicaoIndex[key];
      if (m.Status_Fisico === 'Concluído' || m.Status_Financeiro === 'Recebido' || m.Status_Financeiro === 'Faturado') {
        toResolveIds.add(a.ID); continue;
      }
      if (a.Tipo_Alerta === 'MEDICAO_PROXIMA' && m.Data_Previsao) {
        const diff = Math.floor((new Date(m.Data_Previsao) - now) / 86400000);
        if (diff > 7 || diff < 0) toResolveIds.add(a.ID);
      }
    }

    for (const m of medicoes) {
      if (m.Status_Financeiro === 'Recebido' || m.Status_Financeiro === 'Faturado') continue;
      if (!m.Data_Previsao) continue;
      const project = projectMap[m.ID_Projeto];
      if (!project) continue;
      const dataPrevisao = new Date(m.Data_Previsao);

      const taskLink = m.ID_Tarefa_ClickUp
        ? `https://app.clickup.com/t/${m.ID_Tarefa_ClickUp}`
        : (project.ID_ClickUp ? `https://app.clickup.com/${process.env.CLICKUP_TEAM_ID}/v/li/${project.ID_ClickUp}` : '');

      if (dataPrevisao < now && m.Status_Fisico !== 'Concluído') {
        const existing = activeAlerts.find(a => a.Tipo_Alerta === 'MEDICAO_ATRASADA' && a.ID_Projeto === m.ID_Projeto && a.Mensagem.includes(m.Etapa));
        if (!existing) {
          toCreate.push({
            tipo: 'MEDICAO_ATRASADA', idProjeto: m.ID_Projeto,
            mensagem: `Medição "${m.Etapa}" do projeto "${project.Nome}" está prevista para ${m.Data_Previsao} mas o avanço físico é insuficiente.`,
            nivel: 'error', setorDestino: ['Financeiro', 'PO'],
            linkClickUp: taskLink,
          });
        }
      }

      const diff = Math.floor((dataPrevisao - now) / 86400000);
      if (diff >= 0 && diff <= 7 && m.Status_Fisico !== 'Concluído') {
        const existing = activeAlerts.find(a => a.Tipo_Alerta === 'MEDICAO_PROXIMA' && a.ID_Projeto === m.ID_Projeto && a.Mensagem.includes(m.Etapa));
        if (!existing) {
          toCreate.push({
            tipo: 'MEDICAO_PROXIMA', idProjeto: m.ID_Projeto,
            mensagem: `Medição "${m.Etapa}" do projeto "${project.Nome}" prevista em ${diff} dias. Verifique avanço físico.`,
            nivel: 'info', setorDestino: ['Financeiro', 'Comercial', 'PO'],
            linkClickUp: taskLink,
          });
        }
      }
    }

    // ─────────────────────────────────────────
    // 2d. FATURA_VENCIDA
    //
    // Antes isso lia só a tabela Medicoes crua (m.Nr_NF/m.Data_Vencimento/
    // m.Status_Financeiro) — só que esses campos quase nunca são gravados
    // de volta na linha: são calculados AO VIVO pela tela de Medições e
    // pelo Dashboard Financeiro (via medicoesService.js) a cada carregamento,
    // nunca persistidos na tabela. Resultado: esse alerta ficava cego pra
    // praticamente todo mundo. Agora usa a mesma fonte de verdade das duas
    // telas — calcularMedicoesComOPP — que também cobre O.S. reais do OPP
    // que ainda nem têm linha na tabela Medicoes (ver medicoesService.js).
    // ─────────────────────────────────────────
    let medicoesComOPP = [];
    try {
      medicoesComOPP = await calcularMedicoesComOPP(db, {});
    } catch (e) {
      console.error('[Alertas] Erro ao calcular medições com OPP (FATURA_VENCIDA pulado):', e.message);
    }

    const vencidasPorNF = new Map(); // nota fiscal -> linha (só as vencidas e ainda não recebidas). Usa Nota_Fiscal, não Nr_NF: o "78 - 1" do OPP é documento (O.S. - parcela), não NF (10/12/2026)
    for (const m of medicoesComOPP) {
      if (!m.Nota_Fiscal || !m.Data_Vencimento) continue;
      if (m.Status_Financeiro === 'Recebido') continue;
      if (new Date(m.Data_Vencimento) >= now) continue;
      if (!vencidasPorNF.has(m.Nota_Fiscal)) vencidasPorNF.set(m.Nota_Fiscal, m);
    }

    for (const a of activeAlerts) {
      if (a.Tipo_Alerta !== 'FATURA_VENCIDA') continue;
      const nf = nfDoAlertaFatura(a.Mensagem);
      if (!nf || !vencidasPorNF.has(nf)) toResolveIds.add(a.ID);
    }
    for (const [nf, m] of vencidasPorNF) {
      const project = projectMap[m.ID_Projeto];
      const nomeProjeto = project?.Nome || m.nomeProjeto || m.ID_Projeto;
      const existing = activeAlerts.find(a => a.Tipo_Alerta === 'FATURA_VENCIDA' && a.ID_Projeto === m.ID_Projeto && nfDoAlertaFatura(a.Mensagem) === nf);
      if (!existing) {
        toCreate.push({
          tipo: 'FATURA_VENCIDA', idProjeto: m.ID_Projeto,
          mensagem: `NF ${nf} do projeto "${nomeProjeto}" venceu em ${m.Data_Vencimento} sem recebimento registrado.`,
          nivel: 'error', setorDestino: ['Financeiro'],
        });
      }
    }

    // ─────────────────────────────────────────
    // 2e. DAILY_SCRUM_PENDENTE
    // Aplica apenas a projetos reais (com contrato ou valor > 0)
    // ─────────────────────────────────────────
    const statusAtivos = ['Em Andamento', 'Em Andamento (Atrasado)'];

    for (const a of activeAlerts) {
      if (a.Tipo_Alerta !== 'DAILY_SCRUM_PENDENTE') continue;
      const p = projectMap[a.ID_Projeto];
      if (!p || !statusAtivos.includes(p.Status) || !isProjetoReal(p)) { toResolveIds.add(a.ID); continue; }
      const updatedAt = p.Atualizado_Em ? new Date(p.Atualizado_Em) : null;
      if (!updatedAt) continue;
      if (diasUteisDesde(updatedAt) < DIAS_SEM_ATUALIZACAO) toResolveIds.add(a.ID);
    }
    for (const p of projects) {
      if (!statusAtivos.includes(p.Status)) continue;
      if (!isProjetoReal(p)) continue; // ignora iterações/sprints sem contrato
      const updatedAt = p.Atualizado_Em ? new Date(p.Atualizado_Em) : null;
      if (!updatedAt) continue;
      const diasUteis = diasUteisDesde(updatedAt);
      if (diasUteis < DIAS_SEM_ATUALIZACAO) continue;
      if (activeIndex[`DAILY_SCRUM_PENDENTE|${p.ID_Projeto}`]) continue;
      toCreate.push({
        tipo: 'DAILY_SCRUM_PENDENTE', idProjeto: p.ID_Projeto,
        mensagem: `Projeto "${p.Nome}" sem atualização de status há ${diasUteis} dias úteis. Daily Scrum pendente.`,
        nivel: 'warning', setorDestino: ['PO', 'Coordenador'],
      });
    }

    // SEM_TEMPO_ESTIMADO e TAREFA_SEM_PRAZO agora são gerados por tarefa,
    // direto do ClickUp, em gerarAlertasProjeto (clickupService.js).

    // ─────────────────────────────────────────
    // 2f. PRAZO_NAO_DEFINIDO
    // Projetos do ClickUp Em Andamento sem data de entrega
    // ─────────────────────────────────────────
    for (const a of activeAlerts) {
      if (a.Tipo_Alerta !== 'PRAZO_NAO_DEFINIDO') continue;
      const p = projectMap[a.ID_Projeto];
      if (!p || !statusAtivos.includes(p.Status) || !p.ID_ClickUp) { toResolveIds.add(a.ID); continue; }
      if (p.Data_Entrega_Contrato && String(p.Data_Entrega_Contrato).trim() !== '') toResolveIds.add(a.ID);
    }
    for (const p of projects) {
      if (!statusAtivos.includes(p.Status)) continue;
      if (!p.ID_ClickUp) continue; // só projetos importados do ClickUp
      if (p.Data_Entrega_Contrato && String(p.Data_Entrega_Contrato).trim() !== '') continue;
      if (activeIndex[`PRAZO_NAO_DEFINIDO|${p.ID_Projeto}`]) continue;
      toCreate.push({
        tipo: 'PRAZO_NAO_DEFINIDO', idProjeto: p.ID_Projeto,
        mensagem: `Projeto "${p.Nome}" está em andamento sem data de entrega definida.`,
        nivel: 'warning', setorDestino: ['Comercial', 'PO'],
      });
    }

    // ─────────────────────────────────────────
    // 2g. MARGEM_ABAIXO_MINIMO
    // Planejamentos aprovados onde lucroPerc < 23%
    // ─────────────────────────────────────────
    const parseBR = (v) => parseDinheiro(v);
    const planejamentos = await db.readSheet('Planejamentos');
    const planMap = {};
    for (const pl of planejamentos) planMap[pl.ID_Projeto] = pl;

    for (const a of activeAlerts) {
      if (a.Tipo_Alerta !== 'MARGEM_ABAIXO_MINIMO') continue;
      const pl = planMap[a.ID_Projeto];
      if (!pl) { toResolveIds.add(a.ID); continue; }
      let dados = {};
      try { dados = JSON.parse(pl.Dados_JSON || '{}'); } catch {}
      const V = parseBR(dados.valorContrato || pl.Valor_Contrato);
      if (V === 0) { toResolveIds.add(a.ID); continue; }
      // recalcula margem simplificada
      const ip = Math.max(parseBR(dados.impostosPerc || 16.33), 16.33);
      const ta = Math.max(parseBR(dados.taxaAdmPerc || 12), 5);
      const deductPct = ip + ta + 7.5;
      const recLiq = V * (1 - deductPct / 100);
      const custos = custoProducaoDoPlano(dados);
      const lucroPerc = V > 0 ? ((recLiq - custos) / V) * 100 : 0;
      if (lucroPerc >= regrasDoPlano(pl.Criado_Em || '1900-01-01').margemMinima) toResolveIds.add(a.ID);
    }
    for (const pl of planejamentos) {
      if (!['Aprovado', 'Pendente Aprovação'].includes(pl.Status)) continue;
      if (activeIndex[`MARGEM_ABAIXO_MINIMO|${pl.ID_Projeto}`]) continue;
      let dados = {};
      try { dados = JSON.parse(pl.Dados_JSON || '{}'); } catch {}
      const V = parseBR(dados.valorContrato || pl.Valor_Contrato);
      if (V === 0) continue;
      const ip = Math.max(parseBR(dados.impostosPerc || 16.33), 16.33);
      const ta = Math.max(parseBR(dados.taxaAdmPerc || 12), 5);
      const deductPct = ip + ta + 7.5;
      const recLiq = V * (1 - deductPct / 100);
      const custos = custoProducaoDoPlano(dados);
      const lucroPerc = V > 0 ? ((recLiq - custos) / V) * 100 : 0;
      const margemMinima = regrasDoPlano(pl.Criado_Em || '1900-01-01').margemMinima;
      if (lucroPerc < margemMinima) {
        const proj = projectMap[pl.ID_Projeto];
        toCreate.push({
          tipo: 'MARGEM_ABAIXO_MINIMO', idProjeto: pl.ID_Projeto,
          mensagem: `Margem do projeto "${proj?.Nome || pl.Nome_Projeto}" em ${lucroPerc.toFixed(1)}% — abaixo do mínimo PAR de ${margemMinima}%.`,
          nivel: 'error', setorDestino: ['PO', 'Coordenador', 'Diretoria'],
        });
      }
    }

    // ─────────────────────────────────────────
    // 2h. CUSTO_PRODUCAO_ULTRAPASSOU
    // Custo de produção (terceirizados + equipe + despesas internas + despesas gerais) > 30% do contrato
    // ─────────────────────────────────────────
    for (const a of activeAlerts) {
      if (a.Tipo_Alerta !== 'CUSTO_PRODUCAO_ULTRAPASSOU') continue;
      const pl = planMap[a.ID_Projeto];
      if (!pl) { toResolveIds.add(a.ID); continue; }
      let dados = {};
      try { dados = JSON.parse(pl.Dados_JSON || '{}'); } catch {}
      const V = parseBR(dados.valorContrato || pl.Valor_Contrato);
      if (V === 0) { toResolveIds.add(a.ID); continue; }
      const regrasPl = regrasDoPlano(pl.Criado_Em || '1900-01-01');
      const prod = custoProducaoDoPlano(dados, regrasPl);
      if (!passaDoLimitePercentual(prod, V, regrasPl.tetoCustoProducao)) toResolveIds.add(a.ID);
    }
    for (const pl of planejamentos) {
      if (!['Aprovado', 'Pendente Aprovação'].includes(pl.Status)) continue;
      if (activeIndex[`CUSTO_PRODUCAO_ULTRAPASSOU|${pl.ID_Projeto}`]) continue;
      let dados = {};
      try { dados = JSON.parse(pl.Dados_JSON || '{}'); } catch {}
      const V = parseBR(dados.valorContrato || pl.Valor_Contrato);
      if (V === 0) continue;
      const regrasPl = regrasDoPlano(pl.Criado_Em || '1900-01-01');
      const prod = custoProducaoDoPlano(dados, regrasPl);
      const prodPerc = (prod / V) * 100;
      if (passaDoLimitePercentual(prod, V, regrasPl.tetoCustoProducao)) {
        const proj = projectMap[pl.ID_Projeto];
        toCreate.push({
          tipo: 'CUSTO_PRODUCAO_ULTRAPASSOU', idProjeto: pl.ID_Projeto,
          mensagem: `Custo de produção do projeto "${proj?.Nome || pl.Nome_Projeto}" em ${prodPerc.toFixed(1)}% — acima do teto PAR de ${regrasPl.tetoCustoProducao}%.`,
          nivel: 'error', setorDestino: ['PO', 'Coordenador', 'Diretoria'],
        });
      }
    }

    // ─────────────────────────────────────────
    // 2i. EAP_TAREFA_GRANDE
    // Membros de equipe com > 16h estimadas sem particionamento
    // ─────────────────────────────────────────
    for (const a of activeAlerts) {
      if (a.Tipo_Alerta !== 'EAP_TAREFA_GRANDE') continue;
      // Resolve se o projeto saiu dos status ativos
      const p = projectMap[a.ID_Projeto];
      if (!p || !statusAtivos.includes(p.Status)) { toResolveIds.add(a.ID); continue; }
    }
    for (const pl of planejamentos) {
      if (!['Aprovado', 'Pendente Aprovação'].includes(pl.Status)) continue;
      let dados = {};
      try { dados = JSON.parse(pl.Dados_JSON || '{}'); } catch {}
      const equipe = dados.equipe || [];
      const grandeTarefas = equipe.filter(e => parseFloat(e.horas || e.horas_estimadas || 0) > MAX_HORAS_TAREFA);
      if (grandeTarefas.length > 0 && !activeIndex[`EAP_TAREFA_GRANDE|${pl.ID_Projeto}`]) {
        const proj = projectMap[pl.ID_Projeto];
        const nomes = grandeTarefas.map(e => `${e.colaborador || e.nome || '?'} (${parseFloat(e.horas || 0).toFixed(0)}h)`).join(', ');
        const linkClickUp = proj?.ID_ClickUp
          ? `https://app.clickup.com/${process.env.CLICKUP_TEAM_ID}/v/li/${proj.ID_ClickUp}`
          : '';
        toCreate.push({
          tipo: 'EAP_TAREFA_GRANDE', idProjeto: pl.ID_Projeto,
          mensagem: `Projeto "${proj?.Nome || pl.Nome_Projeto}": ${grandeTarefas.length} tarefa(s) com mais de ${MAX_HORAS_TAREFA}h sem particionamento — ${nomes}.`,
          nivel: 'warning', setorDestino: ['PO', 'Coordenador'],
          linkClickUp,
        });
      }
    }

    // ─────────────────────────────────────────
    // 2j. VINCULO_OPP_INCOMPLETO
    //
    // Projeto Aprovado sem NENHUM vínculo com o OPP (nem ID_OPP_Cliente em
    // Projetos_Contratos, nem ID_Centro_Custo_OPP no Planejamento) nunca vai
    // mostrar Recebido no Dashboard Financeiro/Medições, mesmo que já tenha
    // sido pago no OPP de verdade — o motor de casamento (medicoesService.js)
    // não tem nenhuma via pra achar esse pagamento. Levou um levantamento
    // manual pra achar os 28 projetos (de 61 Aprovados) nessa situação em
    // outubro/2026 — esse alerta pega isso sozinho a partir de agora, logo
    // quando o planejamento é aprovado sem o vínculo.
    // ─────────────────────────────────────────
    for (const a of activeAlerts) {
      if (a.Tipo_Alerta !== 'VINCULO_OPP_INCOMPLETO') continue;
      const pl = planMap[a.ID_Projeto];
      if (!pl || pl.Status !== 'Aprovado') { toResolveIds.add(a.ID); continue; }
      const proj = projectMap[a.ID_Projeto];
      const temCliente = !!(proj?.ID_OPP_Cliente && String(proj.ID_OPP_Cliente).trim());
      const temCC = !!(pl.ID_Centro_Custo_OPP && String(pl.ID_Centro_Custo_OPP).trim());
      if (temCliente || temCC) toResolveIds.add(a.ID);
    }
    for (const pl of planejamentos) {
      if (pl.Status !== 'Aprovado' || !pl.ID_Projeto) continue;
      if (activeIndex[`VINCULO_OPP_INCOMPLETO|${pl.ID_Projeto}`]) continue;
      const proj = projectMap[pl.ID_Projeto];
      const temCliente = !!(proj?.ID_OPP_Cliente && String(proj.ID_OPP_Cliente).trim());
      const temCC = !!(pl.ID_Centro_Custo_OPP && String(pl.ID_Centro_Custo_OPP).trim());
      if (temCliente || temCC) continue;
      toCreate.push({
        tipo: 'VINCULO_OPP_INCOMPLETO', idProjeto: pl.ID_Projeto,
        mensagem: `Projeto "${proj?.Nome || pl.Nome_Projeto}" está Aprovado mas sem nenhum vínculo com o OPP (nem cliente, nem centro de custo) — Recebido nunca vai aparecer aqui até alguém preencher um dos dois.`,
        nivel: 'warning', setorDestino: ['Financeiro', 'PO'],
      });
    }

    // CENTRO_CUSTO_OPP_PENDENTE nasce na aprovação (planejamento.js) e se resolve aqui quando o plano ganha o ID do OPP ou deixa de estar aprovado.
    for (const a of activeAlerts) {
      if (a.Tipo_Alerta !== 'CENTRO_CUSTO_OPP_PENDENTE') continue;
      const pl = planMap[a.ID_Projeto];
      if (!pl || pl.Status !== 'Aprovado' || (pl.ID_Centro_Custo_OPP && String(pl.ID_Centro_Custo_OPP).trim())) toResolveIds.add(a.ID);
    }

    // OS_OPP_NAO_CRIADA nasce na aprovação (planejamento.js, quando o Par não cria nem liga a O.S.) e se resolve aqui quando o plano ganha O.S. ou deixa de estar aprovado.
    for (const a of activeAlerts) {
      if (a.Tipo_Alerta !== 'OS_OPP_NAO_CRIADA') continue;
      const pl = planMap[a.ID_Projeto];
      if (!pl || pl.Status !== 'Aprovado' || (pl.Nr_OS_OPP && String(pl.Nr_OS_OPP).trim())) toResolveIds.add(a.ID);
    }

    // ─────────────────────────────────────────
    // 2k. FISICO_FINANCEIRO_INCONSISTENTE / _VENCIDO (regra do Beto, 02/12/2026)
    // Medições do financeiro x tarefas de Medição do ClickUp, só para plano aprovado a partir de 02/12/2026.
    // Falha aqui (ex.: ClickUp fora do ar) nunca derruba os demais alertas.
    // ─────────────────────────────────────────
    // LIGADO por padrão desde 03/12/2026 (decisão do Beto); desliga com a variável FISICO_FINANCEIRO_ALERTAS=desligado.
    try {
      if (process.env.FISICO_FINANCEIRO_ALERTAS === 'desligado') throw new Error('desligado');
      const { getTasks } = require('./clickupService');
      const { alertasFisicoFinanceiro } = require('./fisicoFinanceiroAlertas');
      const ff = await alertasFisicoFinanceiro({ db, lerTarefas: getTasks, projects, activeIndex });
      toCreate.push(...ff.toCreate);
      for (const id of ff.toResolveIds) toResolveIds.add(id);
    } catch (err) {
      if (err.message !== 'desligado') console.error('[Alertas] Físico x financeiro:', err.message);
    }

    // ─────────────────────────────────────────
    // 2l. MEDICAO_SEM_APROVACAO (regra marco → aprovação → medição, Beto 02/12/2026)
    // DESLIGADO por padrão: só liga com MARCO_APROVACAO_ALERTAS=ligado (validar com um caso real antes). Só lê o ClickUp.
    // ─────────────────────────────────────────
    try {
      if (process.env.MARCO_APROVACAO_ALERTAS !== 'ligado') throw new Error('desligado');
      const { getTaskById } = require('./clickupService');
      const { alertasMedicaoSemAprovacao } = require('./marcoAprovacaoAlertas');
      const ma = await alertasMedicaoSemAprovacao({ db, lerTarefa: getTaskById, projects, activeIndex });
      toCreate.push(...ma.toCreate);
      for (const id of ma.toResolveIds) toResolveIds.add(id);
    } catch (err) {
      if (err.message !== 'desligado') console.error('[Alertas] Medição sem aprovação:', err.message);
    }

    // ─────────────────────────────────────────
    // 3. Escrever em lote (máx 2 chamadas à API)
    // ─────────────────────────────────────────
    if (toResolveIds.size > 0) {
      await db.updateManyRowsWhere('Alertas', a => toResolveIds.has(a.ID), { Status: 'Resolvido' });
    }

    // Não recriar alertas que o usuário ignorou nos últimos 30 dias (mesmo
    // tipo + projeto + ocorrência específica, quando aplicável)
    const toCreateFiltrado = toCreate.filter(a => !ignoradosRecentes.has(`${a.tipo}|${a.idProjeto}|${chaveEspecifica(a.tipo, a.mensagem)}`));

    if (toCreateFiltrado.length > 0) {
      const rows = toCreateFiltrado.map(({ tipo, idProjeto, mensagem, nivel, setorDestino, linkClickUp }) => ({
        ID: uuidv4(),
        Tipo_Alerta: tipo,
        ID_Projeto: idProjeto || '',
        Mensagem: mensagem,
        Data_Geracao: new Date().toISOString(),
        Setor_Destino: Array.isArray(setorDestino) ? setorDestino.join(',') : setorDestino,
        Visto_Por: '',
        Status: 'ativo',
        Nivel: nivel,
        Link_ClickUp: linkClickUp || '',
      }));
      await db.insertManyRows('Alertas', rows);
      for (const r of rows) {
        const setores = r.Setor_Destino.split(',');
        broadcast('alert', r, setores);
      }
    }

    console.log(`[Alertas] Resolvidos: ${toResolveIds.size} | Criados: ${toCreateFiltrado.length} (${toCreate.length - toCreateFiltrado.length} ignorados suprimidos)`);
  } catch (err) {
    console.error('[Alertas] Erro na verificação:', err.message);
  }
}

// Número da NF na mensagem do FATURA_VENCIDA ("NF 503 - 1 do projeto ..."). A NF real pode ter espaço e hífen: antes lia só "503",
// e o alerta da NF "503 - 1" era resolvido e recriado a cada rodada (14/12/2026). Mensagem antiga sem "do projeto": a primeira palavra.
function nfDoAlertaFatura(mensagem) {
  const t = String(mensagem || '');
  const m = t.match(/NF\s+(.+?)\s+do projeto\s/) || t.match(/NF\s+(\S+)/);
  return m ? m[1].trim() : '';
}

// Chave do "Ignorar 30d": tipo + projeto + a ocorrência (medição ou NF). A NF é lida inteira, como no FATURA_VENCIDA
// ("503 - 1"); antes lia só "503", e ignorar a NF "503 - 1" calava também a NF "503" do mesmo projeto, e vice-versa (16/12/2026).
function chaveEspecifica(tipo, mensagem) {
  if (tipo === 'MEDICAO_ATRASADA' || tipo === 'MEDICAO_PROXIMA') {
    const m = (mensagem || '').match(/Medição "([^"]+)"/);
    return m ? m[1] : '';
  }
  if (tipo === 'FATURA_VENCIDA') return nfDoAlertaFatura(mensagem);
  return '';
}

// Aviso a pessoas certas (Beto, 14/12/2026): `usuariosDestino` (ids) faz o aviso aparecer só para essas pessoas, mesmo na Diretoria;
// vazio, vale o perfil (`setorDestino`), como sempre. `referencia` (ex.: "lista:<id>", "aut:<id>") liga os avisos de um mesmo processo,
// para encerrar o da etapa anterior quando a etapa anda (encerrarAvisos).
async function createAlert({ tipo, idProjeto, mensagem, nivel = 'warning', setorDestino, linkClickUp = '', usuariosDestino, referencia }) {
  const alerta = {
    ID: uuidv4(),
    Tipo_Alerta: tipo,
    ID_Projeto: idProjeto || '',
    Mensagem: mensagem,
    Data_Geracao: new Date().toISOString(),
    Setor_Destino: Array.isArray(setorDestino) ? setorDestino.join(',') : setorDestino,
    Visto_Por: '',
    Status: 'ativo',
    Nivel: nivel,
    Link_ClickUp: linkClickUp,
    Usuario_Destino: (usuariosDestino || []).map(String).filter(Boolean).join(','),
    Referencia: referencia || '',
  };
  await db.insertRow('Alertas', alerta);
  // Aviso individual vai em tempo real só a essas pessoas; antes ia ao perfil todo (16/12/2026).
  const ids = alerta.Usuario_Destino ? alerta.Usuario_Destino.split(',').map(s => s.trim()).filter(Boolean) : [];
  if (ids.length) ids.forEach(id => sendToUser(id, 'alert', alerta));
  else broadcast('alert', alerta, Array.isArray(setorDestino) ? setorDestino : [setorDestino]);
  return alerta;
}

// Custo de produção (Custo Direto), regra do Beto de 08/12/2026: terceirizados + equipe + despesas internas + despesas gerais.
// Mesma conta de calcularTotais em routes/planejamento.js (hora da equipe = mediaHora do plano, ou R$ 36,40 se vazia).
// Sem `regras` devolve o CUSTO TOTAL (inclui despesas gerais), que é o que entra na margem; com `regras` das versões v2/v3 as despesas gerais ficam de fora (Reserva de Contingência).
function custoProducaoDoPlano(dados, regras) {
  const num = (v) => parseDinheiro(v);
  return (dados.terceirizados || []).reduce((s, t) => s + num(t.custo), 0)
    + (dados.equipe || []).reduce((s, e) => s + num(e.horas) * (num(e.mediaHora) || 36.4), 0)
    + (dados.despesasInternas || []).reduce((s, d) => s + num(d.custo), 0)
    + (!regras || regras.despesasGeraisNoCustoDireto ? (dados.despesas || []).reduce((s, d) => s + num(d.valor), 0) : 0);
}

/** Encerra (Status = Resolvido) os avisos ativos de um processo: a etapa andou, o aviso anterior não espera mais ninguém. Nada é apagado. */
async function encerrarAvisos(referencia) {
  if (!referencia) return;
  await db.updateManyRowsWhere('Alertas', (a) => a.Referencia === referencia && String(a.Status || '').toLowerCase() === 'ativo', { Status: 'Resolvido' });
}

module.exports = { createAlert, checkAllAlerts, custoProducaoDoPlano, nfDoAlertaFatura, chaveEspecifica, encerrarAvisos };
