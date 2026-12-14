const express = require('express');
const { parseDinheiro } = require('../utils/dinheiro');
const { regrasDoPlano } = require('../utils/regrasPlanejamento');
const { perfilCadastroDe } = require('../utils/perfis');
const { v4: uuidv4 } = require('uuid');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const { authMiddleware, authorize, PERFIS } = require('../middleware/auth');
const { auditMiddleware } = require('../middleware/audit');
const { filtrarPorSetor, podeVerSetor, negarSeOutroSetor, idsProjetosVisiveis, restricaoDeSetor } = require('../utils/setorDoPO');

const router = express.Router();
router.use(authMiddleware);
const audit = auditMiddleware('Projetos_Contratos');

// Parser numérico BR: "43.000,00" (milhar+decimal BR) e "43000.00" (decimal US).
// Sem isso, um Valor_Global digitado no formato BR sai muito menor do que o real.
const pBR = (v) => {
  return parseDinheiro(v);
};

// GET /api/projetos — lista todos os projetos com filtros
router.get('/', async (req, res, next) => {
  try {
    const { status, setor, cliente, busca, incluirTodos } = req.query;
    let projects = (await db.readSheet('Projetos_Contratos')).filter((p) => {
      const nome = p.Nome || '';
      const temPrefixo = /^(ARQ|INF|SAN)-/i.test(nome);
      const excecao = /CENTRO ESPECIALIZADO DE REABILITA/i.test(nome);
      if (!temPrefixo && !excecao) return false;
      if (incluirTodos === 'true') return true;
      return p.Status !== 'Concluído' && p.Status !== 'Arquivado';
    });

    projects = filtrarPorSetor(req.user, projects, (p) => p.Setor); // PO só do seu setor
    if (status) {
      const statusArr = status.split(',');
      projects = projects.filter((p) => statusArr.some((s) => p.Status?.includes(s)));
    }
    if (setor) projects = projects.filter((p) => (p.Setor || '').trim().toLowerCase() === setor.trim().toLowerCase());
    if (cliente) projects = projects.filter((p) => p.Cliente?.toLowerCase().includes(cliente.toLowerCase()));
    if (busca) {
      const q = busca.toLowerCase().trim();
      projects = projects.filter((p) =>
        p.Nome?.toLowerCase().includes(q) ||
        p.Cliente?.toLowerCase().includes(q) ||
        p.Centro_Custo_OPP?.toLowerCase().includes(q)
      );
    }

    // Enriquece com dados de planejamento
    const planejamentos = await db.readSheet('Planejamentos');
    const medicoes = await db.readSheet('Medicoes');
    const terceirizados = await db.readSheet('Terceirizados');
    const logHoras = await db.readSheet('Log_Horas');
    const alertasAtivos = await db.readSheet('Alertas');

    const enriched = projects.map((p) => {
      const plan = planejamentos.find((pl) => pl.ID_Projeto === p.ID_Projeto);
      const meds = medicoes.filter((m) => m.ID_Projeto === p.ID_Projeto);
      const tercs = terceirizados.filter((t) => t.ID_Projeto === p.ID_Projeto && t.Status !== 'Cancelado');
      const horas = logHoras.filter((l) => l.ID_Projeto === p.ID_Projeto);

      const valorGlobal = pBR(p.Valor_Global || 0);
      const totalTerceiros = tercs.reduce((s, t) => s + parseDinheiro(t.Valor_Contratado), 0);
      const percTerceiros = valorGlobal > 0 ? (totalTerceiros / valorGlobal) * 100 : 0;

      const medicoesConcluidas = meds.filter((m) => m.Status_Financeiro === 'Recebido').length;
      const totalMedicoes = meds.length;

      // Prefere entradas reais da API (ID numérico) sobre timespent_xxx para evitar dupla contagem
      const horasReais = horas.filter(l => !String(l.ID_TimeEntry_ClickUp || '').startsWith('timespent_'));
      const horasParaSomar = horasReais.length > 0 ? horasReais : horas;
      const horasLogadas = horasParaSomar.reduce((s, l) => s + parseFloat(l.Horas_Logadas || 0), 0);
      const horasEstimadas = plan ? (horasParaSomar.reduce((s, l) => s + parseFloat(l.Horas_Estimadas || 0), 0)) : 0;

      const alertasProj = alertasAtivos.filter(
        (a) => a.ID_Projeto === p.ID_Projeto && a.Status?.toLowerCase() === 'ativo'
      );

      // Tipos que aparecem no badge ALERTAS (laranja)
      const TIPOS_ALERTA = new Set(['VENCE_HOJE', 'VENCE_AMANHA', 'PROJETO_VENCE_EM_BREVE', 'TAREFA_NAO_INICIADA', 'PLANEJAMENTO_REPROVADO']);
      const alertasBadge = alertasProj.filter(a => TIPOS_ALERTA.has(a.Tipo_Alerta));
      const totalAlertas = alertasBadge.length;

      // Tipos que aparecem nos erros de AUDITORIA
      const temSemResponsavel = alertasProj.some((a) => a.Tipo_Alerta === 'SEM_RESPONSAVEL');
      const temAtrasada = alertasProj.some((a) => a.Tipo_Alerta === 'TAREFA_ATRASADA');
      const temSemDataInicial = alertasProj.some((a) => a.Tipo_Alerta === 'DATA_INICIAL_NAO_DEFINIDA');
      const temTarefaSemPrazo = alertasProj.some((a) => a.Tipo_Alerta === 'TAREFA_SEM_PRAZO');
      const temSemEstimativa = alertasProj.some((a) => a.Tipo_Alerta === 'SEM_TEMPO_ESTIMADO');
      const temSemFase = alertasProj.some((a) => a.Tipo_Alerta === 'SEM_FASE');
      const temSemCliente = alertasProj.some((a) => a.Tipo_Alerta === 'SEM_CLIENTE');

      // Auditoria resumida
      const hoje2 = new Date(); hoje2.setHours(0, 0, 0, 0);
      const vencData = p.Data_Entrega_Contrato ? new Date(p.Data_Entrega_Contrato) : null;
      const projetoVencido = vencData && vencData < hoje2 && p.Status !== 'Concluído';
      const statusAtrasado = (p.Status || '').toLowerCase().includes('atrasado');
      const tercPendentes = tercs.filter(t => !['Pago', 'Concluído'].includes(t.Status)).length;
      const planData = p.Data_Entrega_Planejada ? new Date(p.Data_Entrega_Planejada) : null;
      const diasEstourado = planData && p.Status !== 'Concluído' && planData < hoje2
        ? Math.floor((hoje2 - planData) / 86400000) : 0;
      // Erros críticos → ERRO (exigem ação imediata)
      const errosCriticos = [
        projetoVencido && 'Prazo de entrega do contrato vencido',
        statusAtrasado && !projetoVencido && 'Projeto com status Atrasado',
        temAtrasada && 'Tarefas com prazo vencido',
        diasEstourado > 0 && `Prazo do planejamento estourado (${diasEstourado} dia${diasEstourado > 1 ? 's' : ''})`,
      ].filter(Boolean);
      // Avisos menores → AVISO (qualidade de dados, não bloqueantes)
      const avisosAuditoria = [
        temSemResponsavel && 'Há tarefas sem responsável atribuído',
        temSemDataInicial && 'Há tarefas sem data inicial',
        temTarefaSemPrazo && 'Há tarefas sem data de vencimento',
        temSemEstimativa && 'Há tarefas sem estimativa de tempo',
        temSemFase && 'Há tarefas sem indicação de fase',
        temSemCliente && 'Há tarefas sem indicação de cliente',
      ].filter(Boolean);
      const errosAuditoriaLista = [...errosCriticos, ...avisosAuditoria];
      const errosAuditoria = errosAuditoriaLista.length;
      const statusAuditoria = errosCriticos.length > 0 ? 'ERRO' : avisosAuditoria.length > 0 ? 'AVISO' : 'OK';

      // Detalhes dos alertas (só os do badge laranja)
      const alertasDetalhes = alertasBadge.map(a => ({
        tipo: a.Tipo_Alerta || '',
        mensagem: a.Mensagem || a.Tipo_Alerta || '',
        nivel: a.Nivel || 'warning',
        link: a.Link_ClickUp || '',
      }));

      const setorNorm = (() => {
        const nome = (p.Nome || '').toUpperCase()
        const setor = (p.Setor || '').toUpperCase()
        if (/^SAN-/.test(nome) || setor === 'SANEAMENTO') return 'Saneamento'
        if (/^ARQ-/.test(nome) || setor === 'ARQUITETURA') return 'Arquitetura'
        if (/^INF-/.test(nome) || setor === 'INFRAESTRUTURA') return 'Infraestrutura'
        return p.Setor || ''
      })()

      // Margem do plano pela mesma conta do servidor (calcularTotais), com as regras da data de criação (Beto, 14/12/2026).
      // Plano sem valor do contrato fica sem margem. Só quem lê o planejamento recebe a margem (não TI, Visualizador nem Leitura-Comercial).
      let margemPerc = null; let margemMinima = null; let regrasVersao = null;
      if (plan && PERFIS.LEITURA_FINANCEIRA.includes(perfilCadastroDe(req.user))) {
        try {
          const dadosPlan = JSON.parse(plan.Dados_JSON || '{}') || {};
          if (!dadosPlan.valorContrato && plan.Valor_Contrato) dadosPlan.valorContrato = plan.Valor_Contrato; // mesma ordem da tela: o JSON, senão a coluna
          if (parseDinheiro(dadosPlan.valorContrato) > 0) {
            const regrasPlan = regrasDoPlano(plan.Criado_Em || '1900-01-01');
            const { calcularTotais } = require('./planejamento');
            margemPerc = Math.round(calcularTotais(dadosPlan, regrasPlan).lucroPerc * 10) / 10;
            margemMinima = regrasPlan.margemMinima;
            regrasVersao = regrasPlan.versao;
          }
        } catch { /* Dados_JSON ilegível: a coluna fica vazia */ }
      }

      const valorPlanejamento = pBR(plan?.Valor_Contrato);
      const valorExibido = valorPlanejamento > 0 ? valorPlanejamento : pBR(p.Valor_Global);

      return {
        ...p,
        Valor_Global: String(valorExibido),
        Setor: setorNorm,
        temPlanejamento: !!plan,
        statusPlanejamento: plan?.Status || null,
        planoCriadoEm: plan?.Criado_Em || null,
        margemPerc,
        margemMinima,
        regrasVersao,
        percTerceiros: percTerceiros.toFixed(1),
        medicoesConcluidas,
        totalMedicoes,
        horasLogadas: parseFloat(horasLogadas.toFixed(1)),
        horasEstimadas: parseFloat(horasEstimadas.toFixed(1)),
        temSemResponsavel,
        temAtrasada,
        totalAlertas,
        statusAuditoria,
        errosAuditoria,
        errosAuditoriaLista,
        alertasDetalhes,
      };
    });

    const limit = req.query.limit ? parseInt(req.query.limit) : null;
    const limited = limit ? enriched.slice(0, limit) : enriched;

    res.json({ projetos: limited, total: enriched.length });
  } catch (err) {
    next(err);
  }
});

// GET /api/projetos/stats/dashboard — KPIs para o dashboard
router.get('/stats/dashboard', async (req, res, next) => {
  try {
    const allProjects = await db.readSheet('Projetos_Contratos');
    // Apenas projetos do espaço PROJETOS 2025 (prefixo ARQ, INF ou SAN no nome)
    const projects = allProjects.filter((p) => /^(ARQ|INF|SAN)-/i.test(p.Nome || '') && p.Status !== 'Concluído' && p.Status !== 'Arquivado' && podeVerSetor(req.user, p.Setor));
    const idsVis = idsProjetosVisiveis(req.user, allProjects); // PO: só alertas e medições do seu setor
    const alertas = (await db.findRows('Alertas', (a) => a.Status?.toLowerCase() === 'ativo')).filter((a) => !idsVis || idsVis.has(a.ID_Projeto));
    const medicoes = (await db.readSheet('Medicoes')).filter((m) => !idsVis || idsVis.has(m.ID_Projeto));

    const stats = {
      total: projects.length,
      emAndamento: projects.filter((p) => p.Status?.includes('Em Andamento') || p.Status === 'Backlog').length,
      aguardando: projects.filter((p) => p.Status === 'Aguardando').length,
      paralisado: projects.filter((p) => p.Status === 'Paralisado').length,
      concluido: projects.filter((p) => p.Status === 'Concluído').length,
      aPlanejar: projects.filter((p) => p.Status === 'A Planejar').length,
      alertasAtivos: alertas.length,
      alertasErro: alertas.filter((a) => a.Nivel === 'error').length,
      medicoesPendentes: medicoes.filter((m) => m.Status_Financeiro === 'Pendente').length,
      medicoesAtrasadas: medicoes.filter((m) => {
        if (!m.Data_Previsao || m.Status_Financeiro === 'Recebido') return false;
        return new Date(m.Data_Previsao) < new Date();
      }).length,
    };

    res.json(stats);
  } catch (err) {
    next(err);
  }
});

// GET /api/projetos/:id/tarefas — tarefas do projeto via ClickUp
router.get('/:id/tarefas', async (req, res, next) => {
  try {
    const project = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === req.params.id)
    if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' })
    if (negarSeOutroSetor(req, res, project.Setor)) return
    if (!project.ID_ClickUp) return res.json([])
    const { getTasks } = require('../services/clickupService')
    const todasTasks = await getTasks(project.ID_ClickUp)
    const tasks = todasTasks.filter(t => !t.parent) // exclui subtarefas — só tarefas principais
    const hoje = new Date(); hoje.setHours(0,0,0,0)
    const resultado = tasks.map(t => {
      const due = t.due_date ? new Date(parseInt(t.due_date)) : null
      return {
        id: t.id,
        nome: t.name,
        status: (t.status?.status || '').toUpperCase(),
        responsaveis: (t.assignees || []).map(a => a.username || a.email || '').filter(Boolean),
        etiquetas: (t.tags || []).map(tag => tag.name).filter(Boolean),
        vencimento: due ? due.toISOString().slice(0,10) : null,
        vencido: due ? due < hoje : false,
        url: t.url,
      }
    }).sort((a, b) => {
      // Vencimento decrescente (mais distante primeiro); sem data vai pro fim
      if (!a.vencimento && !b.vencimento) return 0
      if (!a.vencimento) return 1
      if (!b.vencimento) return -1
      return b.vencimento.localeCompare(a.vencimento)
    })
    res.json(resultado)
  } catch (err) {
    next(err)
  }
})

// GET /api/projetos/:id — detalhe de um projeto
router.get('/:id', async (req, res, next) => {
  try {
    const project = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === req.params.id);
    if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' });
    if (negarSeOutroSetor(req, res, project.Setor)) return;

    const medicoes = await db.findRows('Medicoes', (m) => m.ID_Projeto === project.ID_Projeto);
    const terceirizados = await db.findRows('Terceirizados', (t) => t.ID_Projeto === project.ID_Projeto);
    const planejamento = await db.findOne('Planejamentos', (p) => p.ID_Projeto === project.ID_Projeto);
    const alertas = await db.findRows('Alertas', (a) => a.ID_Projeto === project.ID_Projeto && a.Status?.toLowerCase() === 'ativo');

    // Horas logadas (prefere entradas reais da API sobre timespent_xxx)
    const logHoras = await db.findRows('Log_Horas', (l) => l.ID_Projeto === project.ID_Projeto);
    const logHorasReais = logHoras.filter(l => !String(l.ID_TimeEntry_ClickUp || '').startsWith('timespent_'));
    const logHorasParaSomar = logHorasReais.length > 0 ? logHorasReais : logHoras;
    const totalHorasLogadas = logHorasParaSomar.reduce((s, l) => s + parseFloat(l.Horas_Logadas || 0), 0);

    // Custos reais (Opportune)
    const custosOPP = await db.findRows('Custos_OPP', (c) => c.ID_Projeto === project.ID_Projeto);
    const totalCustosReais = custosOPP
      .filter((c) => c.Tipo?.toLowerCase().includes('pago') || c.Tipo?.toLowerCase().includes('realizado'))
      .reduce((s, c) => s + pBR(c.Valor_Lancado || 0), 0);

    res.json({
      ...project,
      medicoes,
      terceirizados,
      planejamento,
      alertas,
      totalHorasLogadas: totalHorasLogadas.toFixed(2),
      totalCustosReais: totalCustosReais.toFixed(2),
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/projetos — cria novo projeto
router.post('/', authorize(PERFIS.ESCRITA), audit, async (req, res, next) => {
  try {
    const { nome, cliente, valorGlobal, centroCusto, idClickUp, setor, tipologia, empresa, dataInicio, dataEntregaContrato, dataEntregaPlanejada, linkClickUp } = req.body;

    if (!nome || !cliente) {
      return res.status(400).json({ error: 'Nome e cliente são obrigatórios.' });
    }
    // PO só cria projeto no seu setor
    if (restricaoDeSetor(req.user) !== null && !podeVerSetor(req.user, setor)) {
      return res.status(403).json({ error: 'Você só cadastra projeto do seu setor.' });
    }

    if (idClickUp) {
      const existentes = await db.readSheet('Projetos_Contratos');
      const duplicado = existentes.find((p) => p.ID_ClickUp === idClickUp);
      if (duplicado) {
        return res.status(400).json({ error: `Esse ID do ClickUp já está vinculado ao projeto "${duplicado.Nome}".` });
      }
    }

    const valor = pBR(valorGlobal || 0);
    const tetoPerc = parseFloat(process.env.TETO_TERCEIROS_BLOQUEIO || '20');

    const project = {
      ID_Projeto: uuidv4(),
      Nome: nome,
      Cliente: cliente,
      Valor_Global: String(valor),
      Teto_Terc_Perc: String(tetoPerc),
      Teto_Terc_Valor: String(valor * tetoPerc / 100),
      ID_ClickUp: idClickUp || '',
      Centro_Custo_OPP: centroCusto || '',
      Status: 'A Planejar',
      Data_Inicio: dataInicio || '',
      Data_Entrega_Contrato: dataEntregaContrato || '',
      Data_Entrega_Planejada: dataEntregaPlanejada || '',
      Empresa: empresa || req.user.empresa || '',
      Setor: setor || '',
      Tipologia: tipologia || '',
      Link_ClickUp: linkClickUp || '',
      Criado_Em: new Date().toISOString(),
      Atualizado_Em: new Date().toISOString(),
    };

    await db.insertRow('Projetos_Contratos', project);
    res.status(201).json(project);
  } catch (err) {
    next(err);
  }
});

// PUT /api/projetos/:id — atualiza projeto
router.put('/:id', authorize(PERFIS.ESCRITA), audit, async (req, res, next) => {
  try {
    const project = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === req.params.id);
    if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' });
    if (negarSeOutroSetor(req, res, project.Setor)) return;
    // PO não passa o projeto para outro setor
    if (restricaoDeSetor(req.user) !== null) {
      const novo = req.body.Setor !== undefined ? req.body.Setor : req.body.setor
      if (novo !== undefined && !podeVerSetor(req.user, novo)) return res.status(403).json({ error: 'Você não pode mudar o projeto para outro setor.' });
    }

    if (req.body.ID_ClickUp && req.body.ID_ClickUp !== project.ID_ClickUp) {
      const existentes = await db.readSheet('Projetos_Contratos');
      const duplicado = existentes.find((p) => p.ID_ClickUp === req.body.ID_ClickUp && p.ID_Projeto !== project.ID_Projeto);
      if (duplicado) {
        return res.status(400).json({ error: `Esse ID do ClickUp já está vinculado ao projeto "${duplicado.Nome}".` });
      }
    }

    const updated = {
      ...project,
      ...req.body,
      ID_Projeto: project.ID_Projeto,
      Atualizado_Em: new Date().toISOString(),
    };

    await db.updateRowById('Projetos_Contratos', 'ID_Projeto', req.params.id, updated);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});



// POST /api/projetos/:id/vincular-clickup — força vínculo com ClickUp list ID e atualiza dados
router.post('/:id/vincular-clickup', authorize(PERFIS.ESCRITA), async (req, res, next) => {
  try {
    const { clickupId } = req.body;
    if (!clickupId) return res.status(400).json({ error: 'clickupId obrigatório' });

    const project = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === req.params.id);
    if (!project) return res.status(404).json({ error: 'Projeto não encontrado' });
    if (negarSeOutroSetor(req, res, project.Setor)) return;

    // Busca dados reais do ClickUp para esse list ID
    const { getListInfo } = require('../services/clickupService');
    let nome = project.Nome;
    let dataEntrega = project.Data_Entrega_Planejada;

    try {
      const info = await getListInfo(clickupId);
      if (info?.name) nome = info.name;
      if (info?.due_date) dataEntrega = new Date(parseInt(info.due_date)).toISOString().split('T')[0];
    } catch (e) {
      console.warn('[vincular-clickup] Não conseguiu buscar info da lista:', e.message);
    }

    const updated = { ...project, ID_ClickUp: clickupId, Nome: nome, Data_Entrega_Planejada: dataEntrega };
    await db.updateRowById('Projetos_Contratos', 'ID_Projeto', req.params.id, updated);

    // Propaga nome para Planejamentos
    if (nome !== project.Nome) {
      const plans = await db.findRows('Planejamentos', p => p.ID_Projeto === req.params.id);
      for (const plan of plans) {
        await db.updateRowById('Planejamentos', 'ID_Planejamento', plan.ID_Planejamento, { ...plan, Nome_Projeto: nome });
      }
    }

    res.json({ ok: true, nome, dataEntrega, clickupId });
  } catch (err) { next(err); }
});

router.delete('/:id', authorize(PERFIS.DIRETORIA), audit, async (req, res, next) => {
  try {
    const project = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === req.params.id);
    if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' });
    await db.deleteRowById('Projetos_Contratos', 'ID_Projeto', req.params.id);
    res.json({ ok: true, message: 'Projeto excluído com sucesso.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
