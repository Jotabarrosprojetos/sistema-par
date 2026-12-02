const express = require('express');
const crypto = require('crypto');
const axios = require('axios');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const { authMiddleware, authorize, PERFIS } = require('../middleware/auth');
const { perfilCadastroDe } = require('../utils/perfis');
const { negarSeOutroSetor } = require('../utils/setorDoPO');
const { processWebhookEvent } = require('../services/clickupService');

const router = express.Router();

// POST /api/clickup/webhook — recebe eventos do ClickUp (sem auth JWT, usa assinatura HMAC)
router.post('/webhook', async (req, res) => {
  try {
    const signature = req.headers['x-signature'];
    const secret = process.env.CLICKUP_WEBHOOK_SECRET;

    // Rota publica (o ClickUp chama sem login), entao a assinatura HMAC e o que impede
    // terceiros de forjar eventos. Antes, uma chamada SEM o header x-signature pulava a
    // validacao mesmo com o secret configurado (OS 3, condicao e — 28/10/2026).
    if (!secret) {
      console.warn('[ClickUp Webhook] CLICKUP_WEBHOOK_SECRET nao configurado — evento descartado.');
      return res.status(200).json({ ok: false, reason: 'secret_not_configured' });
    }
    if (!signature) {
      console.warn('[ClickUp Webhook] Sem assinatura — evento descartado.');
      return res.status(200).json({ ok: false, reason: 'missing_signature' });
    }
    {
      // HMAC sobre os bytes exatos recebidos (req.rawBody, guardado no express.json do
      // server.js); JSON.stringify(req.body) pode diferir do corpo original.
      const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body));
      const expected = crypto
        .createHmac('sha256', secret)
        .update(rawBody)
        .digest('hex');
      const a = Buffer.from(String(signature));
      const b = Buffer.from(expected);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        console.warn('[ClickUp Webhook] Assinatura inválida — evento descartado.');
        return res.status(200).json({ ok: false, reason: 'invalid_signature' });
      }
    }

    await processWebhookEvent(req.body);
    res.status(200).json({ ok: true });
  } catch (err) {
    console.error('[ClickUp Webhook]', err.message);
    res.status(200).json({ ok: false }); // sempre 200 para não gerar reenvio do ClickUp
  }
});

// Rotas abaixo exigem auth
router.use(authMiddleware);

// POST /api/clickup/registrar-webhook — avisa o ClickUp pra começar a mandar
// eventos (status, responsável, prazo, estimativa de tempo) pro endpoint
// POST /api/clickup/webhook lá em cima. O endpoint de RECEBER já existe e
// funciona; o que faltava era isso aqui — a função registerWebhook() do
// clickupService nunca tinha sido chamada em lugar nenhum do sistema, então
// o ClickUp nunca soube que devia mandar nada. É rodar uma vez só (o ClickUp
// guarda a inscrição do lado dele); se rodar de novo cria OUTRA inscrição
// (duplicada), não substitui a antiga — então só chamar de novo se de fato
// precisar reconfigurar. Exige CLICKUP_WEBHOOK_BASE_URL (endereço público
// atual do backend, ex.: https://sistema-par-production.up.railway.app) e,
// se quiser validar a assinatura dos eventos recebidos, CLICKUP_WEBHOOK_SECRET
// — ambos como variável de ambiente no Railway. Só Admin pode disparar.
router.post('/registrar-webhook', async (req, res, next) => {
  try {
    if (!['Admin', 'Diretoria'].includes(perfilCadastroDe(req.user))) {
      return res.status(403).json({ error: 'Somente Admin pode registrar o webhook do ClickUp.' });
    }
    const teamId = process.env.CLICKUP_TEAM_ID;
    if (!teamId) return res.status(400).json({ error: 'CLICKUP_TEAM_ID não configurado.' });
    if (!process.env.CLICKUP_WEBHOOK_BASE_URL) {
      return res.status(400).json({ error: 'CLICKUP_WEBHOOK_BASE_URL não configurado — crie essa variável no Railway antes de registrar (endereço público do backend, ex.: https://sistema-par-production.up.railway.app).' });
    }

    const { registerWebhook } = require('../services/clickupService');
    const resultado = await registerWebhook(teamId);

    if (!resultado) {
      // registerWebhook() só retorna undefined quando a própria chamada ao
      // ClickUp falhou (token inválido, team errado etc.) — o detalhe já foi
      // pro console.error lá dentro; aqui só avisamos que não deu certo.
      return res.status(502).json({ error: 'Falha ao registrar o webhook no ClickUp. Veja os logs do servidor para o erro detalhado (token/permissão/team ID).' });
    }

    res.json({
      ok: true,
      message: 'Webhook registrado no ClickUp com sucesso.',
      webhookId: resultado.id,
      // O ClickUp so devolve o secret na criacao: salvar em CLICKUP_WEBHOOK_SECRET no
      // Railway. Sem ele o endpoint descarta todos os eventos (OS 3, condicao e).
      secret: resultado.webhook?.secret || resultado.secret || null,
      aviso: 'Copie o secret para a variavel CLICKUP_WEBHOOK_SECRET no Railway; ele nao e mostrado de novo.',
      endpoint: `${process.env.CLICKUP_WEBHOOK_BASE_URL}/api/clickup/webhook`,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/clickup/spaces — lista os spaces configurados
router.get('/spaces', async (req, res, next) => {
  try {
    const { getSpaces } = require('../services/clickupService');
    const teamId = process.env.CLICKUP_TEAM_ID;
    if (!teamId) return res.status(400).json({ error: 'CLICKUP_TEAM_ID não configurado.' });
    const spaces = await getSpaces(teamId);
    res.json(spaces);
  } catch (err) {
    next(err);
  }
});

// POST /api/clickup/sync — força sincronização manual
router.post('/sync', authorize(PERFIS.SINCRONIZAR), async (req, res, next) => {
  try {
    const { syncClickUp, isSyncing } = require('../services/clickupService');
    const { checkAllAlerts } = require('../services/alertService');
    const { idProjeto } = req.body;

    const alreadySyncing = isSyncing();

    if (!alreadySyncing) {
      // Roda o sync ClickUp em background — pode demorar minutos com 689+ listas
      syncClickUp(idProjeto)
        .then(() => checkAllAlerts())
        .then(() => console.log('[Sync Manual] Concluído em background.'))
        .catch(err => console.error('[Sync Manual]', err.message));
    }

    // checkAllAlerts roda imediatamente (alertas PAR não dependem do sync ClickUp)
    await checkAllAlerts();

    res.json({
      message: alreadySyncing
        ? 'Alertas PAR atualizados. Sync ClickUp já em andamento — alertas de tarefas atualizam ao concluir.'
        : 'Alertas PAR atualizados. Sync ClickUp iniciado em background — alertas de tarefas chegam em breve via notificação.',
      timestamp: new Date().toISOString(),
      syncStarted: !alreadySyncing,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/clickup/sync-terceirizados — sync rápido só da pasta Terceirizados
router.post('/sync-terceirizados', authorize(PERFIS.SINCRONIZAR), async (req, res, next) => {
  try {
    const { syncTerceirizadosClickUp } = require('../services/clickupService');
    const total = await syncTerceirizadosClickUp();
    res.json({ message: `Sync concluído: ${total} tarefas processadas.`, total });
  } catch (err) {
    next(err);
  }
});

// POST /api/clickup/sync-horas/:idProjeto — sync rápido só das time entries de um projeto
router.post('/sync-horas/:idProjeto', authorize(PERFIS.SINCRONIZAR), async (req, res, next) => {
  try {
    const { syncHorasPorTask, syncHorasDoTimespent, getTasks } = require('../services/clickupService');
    const projeto = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === req.params.idProjeto);
    if (!projeto) return res.status(404).json({ error: 'Projeto não encontrado' });

    // Se não tem ID_ClickUp, tenta extrair de Link_ClickUp (projeto ou planejamento)
    if (!projeto.ID_ClickUp) {
      let link = projeto.Link_ClickUp || '';
      if (!link) {
        const plan = await db.findOne('Planejamentos', (p) => p.ID_Projeto === req.params.idProjeto);
        if (plan?.Dados_JSON) {
          try { link = JSON.parse(plan.Dados_JSON).linkClickUp || ''; } catch {}
        }
      }
      if (link) {
        const match = String(link).match(/\/li\/(\d+)/) ||
                      String(link).match(/\/v\/li\/(\d+)/) ||
                      String(link).match(/^(\d+)$/);
        if (match) {
          projeto.ID_ClickUp = match[1];
          console.log(`[sync-horas] ID_ClickUp extraído do link para ${projeto.Nome}: ${projeto.ID_ClickUp}`);
        }
      }
    }

    // Busca tasks e sincroniza horas por task (independente de list_id no ClickUp)
    if (projeto.ID_ClickUp) {
      const tasks = await getTasks(projeto.ID_ClickUp);
      await syncHorasPorTask(tasks, projeto);
      await syncHorasDoTimespent(tasks, projeto);
      console.log(`[sync-horas] ${tasks.length} tasks processadas da lista ${projeto.ID_ClickUp}`);
    }

    const logs = await db.findRows('Log_Horas', (l) => l.ID_Projeto === req.params.idProjeto);
    const total = logs.reduce((s, l) => s + parseFloat(l.Horas_Logadas || 0), 0);
    res.json({ ok: true, idClickUp: projeto.ID_ClickUp || null, totalEntries: logs.length, totalHoras: parseFloat(total.toFixed(2)) });
  } catch (err) {
    next(err);
  }
});

// GET /api/clickup/horas/:idProjeto — horas estimadas vs logadas por projeto
router.get('/horas/:idProjeto', async (req, res, next) => {
  try {
    const projetoDasHoras = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === req.params.idProjeto);
    if (negarSeOutroSetor(req, res, projetoDasHoras && projetoDasHoras.Setor)) return;
    const logs = await db.findRows('Log_Horas', (l) => l.ID_Projeto === req.params.idProjeto);
    const plan = await db.findOne('Planejamentos', (p) => p.ID_Projeto === req.params.idProjeto);

    let horasEstimadasTotal = 0;
    if (plan?.Dados_JSON) {
      try {
        const dados = JSON.parse(plan.Dados_JSON);
        horasEstimadasTotal = (dados.equipe || []).reduce((s, e) => s + parseFloat(e.horas || 0), 0);
      } catch {}
    }

    const horasLogadas = logs.reduce((s, l) => s + parseFloat(l.Horas_Logadas || 0), 0);

    // Por colaborador
    const porColaborador = {};
    for (const l of logs) {
      const nome = l.Colaborador || 'Desconhecido';
      if (!porColaborador[nome]) porColaborador[nome] = { nome, horasLogadas: 0, horasEstimadas: 0 };
      porColaborador[nome].horasLogadas += parseFloat(l.Horas_Logadas || 0);
    }

    res.json({
      horasEstimadasTotal: horasEstimadasTotal.toFixed(2),
      horasLogadas: horasLogadas.toFixed(2),
      desvioHoras: (horasLogadas - horasEstimadasTotal).toFixed(2),
      porColaborador: Object.values(porColaborador),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/clickup/lista-info?url=https://app.clickup.com/...
// Retorna nome, cliente, setor e data de entrega de uma lista do ClickUp pelo link ou ID
router.get('/lista-info', async (req, res, next) => {
  try {
    const { url } = req.query;
    if (!url) return res.status(400).json({ error: 'url obrigatória' });

    // Extrai o list ID da URL ou usa direto se for só número
    const match = url.match(/\/li\/(\d+)/) || url.match(/\/v\/li\/(\d+)/) || url.match(/^(\d+)$/);
    if (!match) return res.status(400).json({ error: 'Não foi possível extrair o ID da lista do link informado' });

    const listId = match[1];
    const TOKEN = process.env.CLICKUP_API_TOKEN;

    const r = await axios.get(`https://api.clickup.com/api/v2/list/${listId}`, {
      headers: { Authorization: TOKEN },
      timeout: 8000,
    });

    const list = r.data;
    const nomeProjeto = list.name || '';
    const cliente = list.folder?.name || '';
    const dueDateRaw = list.due_date ? new Date(parseInt(list.due_date)).toISOString().split('T')[0] : '';

    // Detecta setor pelo prefixo do nome
    const n = nomeProjeto.toUpperCase();
    const setor = n.startsWith('ARQ') ? 'Arquitetura'
      : n.startsWith('SAN') ? 'Saneamento'
      : n.startsWith('INF') ? 'Infraestrutura'
      : n.startsWith('ADM') ? 'Administrativo'
      : '';

    res.json({ listId, nomeProjeto, cliente, setor, dataEntregaContrato: dueDateRaw });
  } catch (err) {
    if (err.response?.status === 404) return res.status(404).json({ error: 'Lista não encontrada no ClickUp' });
    next(err);
  }
});

module.exports = router;
