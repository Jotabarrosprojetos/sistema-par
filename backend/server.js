require('dotenv').config();
const express = require('express');
const cors = require('cors');
const http = require('http');
const nodeCron = require('node-cron');
// DISABLE_CRON=true no ambiente de teste do Railway: nao roda os syncs automaticos
// (ClickUp/OPP) nem os alertas agendados (OS 3, condicao d — 28/10/2026).
const CRON_DESLIGADO = process.env.DISABLE_CRON === 'true';
const cron = {
  schedule: (expr, fn) => {
    if (CRON_DESLIGADO) { console.log(`[CRON] Desligado (DISABLE_CRON=true): ${expr}`); return null; }
    return nodeCron.schedule(expr, fn);
  },
};
const path = require('path');

const { initWebSocket } = require('./src/services/websocketService');
const { syncClickUp } = require('./src/services/clickupService');
const { checkAllAlerts } = require('./src/services/alertService');
const { verificarMudancasDeData } = require('./src/services/mudancasDeDataService');
const { ligarCentrosPendentes } = require('./src/services/centroCustoPendenteService');
const { executarConferencia, garantirRetratoDeHoje } = require('./src/services/conferenciaDiariaService');
const errorHandler = require('./src/middleware/errorHandler');
const { cabecalhosSeguranca, criarOpcoesCors } = require('./src/middleware/seguranca');
const { authorize, PERFIS } = require('./src/middleware/auth');

// Rotas
const authRoutes = require('./src/routes/auth');
const projectsRoutes = require('./src/routes/projects');
const planejamentoRoutes = require('./src/routes/planejamento');
const terceirizadosRoutes = require('./src/routes/terceirizados');
const vinculoTerceirizacaoRoutes = require('./src/routes/vinculo-terceirizacao');
const vinculoParcelaRoutes = require('./src/routes/vinculo-parcela');
const medicoesRoutes = require('./src/routes/medicoes');
const fisicoFinanceiroRoutes = require('./src/routes/fisicoFinanceiro');
const clickupRoutes = require('./src/routes/clickup');
const opportuneRoutes = require('./src/routes/opportune');
const oppRoutes = require('./src/routes/opp');
const alertasRoutes = require('./src/routes/alertas');
const pendenciasRoutes = require('./src/routes/pendencias');
const relatorioSemanalRoutes = require('./src/routes/relatorioSemanal');
const relatoriosRoutes = require('./src/routes/relatorios');
const relatorioFinalRoutes = require('./src/routes/relatorio-final');
const clickupDashboardsRoutes = require('./src/routes/clickup-dashboards');
const checklistRoutes = require('./src/routes/checklist');
const extratoRoutes = require('./src/routes/extrato');
const auditoriaRoutes = require('./src/routes/auditoria');
const dashboardFinanceiroRoutes = require('./src/routes/dashboard-financeiro');
const concluidoDoParRoutes = require('./src/routes/concluido-do-par');
const conciliacaoCarteiraRoutes = require('./src/routes/conciliacao-carteira');
const baselineRealRoutes = require('./src/routes/baseline-real');
const mudancasDeDataRoutes = require('./src/routes/mudancas-de-data');
const conferenciaDiariaRoutes = require('./src/routes/conferencia-diaria');
const diretoriaRoutes = require('./src/routes/diretoria');
const pagamentosRoutes = require('./src/routes/pagamentos');
const autorizacoesRoutes = require('./src/routes/autorizacoes');

const app = express();
const server = http.createServer(app);

// ── Middlewares globais ──────────────────────────────────────────────────────
// 2 saltos na Railway (medido em 01/12/2026): o X-Forwarded-For traz [cliente, borda da Railway]. Com 1 o req.ip virava o IP da borda,
// que alterna, e os limites de login por IP nunca acumulavam. Com 2 o req.ip e o cliente real.
app.set('trust proxy', 2);
app.disable('x-powered-by');
app.use(cabecalhosSeguranca);
const corsCfg = criarOpcoesCors();
if (corsCfg.aberto) console.warn('[SEGURANCA] CORS_ORIGINS nao definido: aceitando qualquer origem. Defina CORS_ORIGINS no Railway.');
app.use(cors(corsCfg.opcoes));
app.use(express.json({
  limit: '10mb',
  // Guarda o corpo cru so do webhook do ClickUp, pra validar a assinatura HMAC
  // sobre os bytes exatos que o ClickUp assinou.
  verify: (req, res, buf) => { if (req.originalUrl.startsWith('/api/clickup/webhook')) req.rawBody = buf; },
}));
app.use(express.urlencoded({ extended: true }));

// ── Rotas da API ─────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/projetos', projectsRoutes);
app.use('/api/planejamento', planejamentoRoutes);
app.use('/api/terceirizados', terceirizadosRoutes);
app.use('/api/vinculo-terceirizacao', vinculoTerceirizacaoRoutes); // item do plano x contrato; ligado por VINCULO_TERCEIRIZACAO=true
app.use('/api/vinculo-parcela', vinculoParcelaRoutes); // parcela x título do OPP; ligado por VINCULO_PARCELA=true
app.use('/api/medicoes', medicoesRoutes);
app.use('/api/fisico-financeiro', fisicoFinanceiroRoutes);
app.use('/api/clickup/dashboards', clickupDashboardsRoutes); // antes de /api/clickup
app.use('/api/clickup', clickupRoutes);
app.use('/api/opportune', opportuneRoutes);
app.use('/api/opp', oppRoutes);
app.use('/api/alertas', alertasRoutes);
app.use('/api/pendencias', pendenciasRoutes); // botões Aprovações e Financeiro do topo (16/12/2026)
app.use('/api/relatorio-semanal', relatorioSemanalRoutes);
app.use('/api/relatorios', relatoriosRoutes);
app.use('/api/relatorio-final', relatorioFinalRoutes);
app.use('/api/checklist', checklistRoutes);
app.use('/api/extrato', extratoRoutes);
app.use('/api/auditoria', auditoriaRoutes);
app.use('/api/dashboard-financeiro', dashboardFinanceiroRoutes);
app.use('/api/conciliacao-carteira', conciliacaoCarteiraRoutes); // contrato x recebido x lançado no OPP, com o motivo de cada divergência
app.use('/api/concluido-do-par', concluidoDoParRoutes); // simulação do "concluído do Par": desligada sem CONCLUIDO_DO_PAR
app.use('/api/baseline-real', baselineRealRoutes);
app.use('/api/mudancas-de-data', mudancasDeDataRoutes);
app.use('/api/conferencia-diaria', conferenciaDiariaRoutes);
app.use('/api/autorizacoes', autorizacoesRoutes); // autorização de pagamento avulsa (excepcional), fora de lista aberta
app.use('/api/pagamentos', pagamentosRoutes); // aprovação de pagamentos: permissões pelas marcas do usuário no banco
app.use('/api/diretoria', diretoriaRoutes); // reunião da diretoria: só Diretoria (saldos à mão: também Financeiro)

// Health check
// DIAGNOSTICO TEMPORARIO (01/12/2026): so para usuario logado. Mostra o IP que o servidor enxerga, quantos saltos o
// X-Forwarded-For traz e qual instancia respondeu, para acertar o `trust proxy` do limite de login. REMOVER depois.
app.get('/api/diagnostico-rede', require('./src/middleware/auth').authMiddleware, (req, res) => {
  const xff = String(req.headers['x-forwarded-for'] || '');
  res.json({
    ip: req.ip,
    ips: req.ips,
    trustProxy: app.get('trust proxy'),
    saltosXFF: xff ? xff.split(',').length : 0,
    xffMascarado: xff.split(',').map((x) => x.trim().replace(/(\d+\.\d+)\.\d+\.\d+/, '$1.x.x').replace(/([0-9a-f]+:[0-9a-f]+):.*/i, '$1:x')),
    instancia: process.env.RAILWAY_REPLICA_ID || process.env.RAILWAY_DEPLOYMENT_ID || require('os').hostname(),
    pid: process.pid,
    iniciouEm: new Date(Date.now() - process.uptime() * 1000).toISOString(),
  });
});

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', version: '1.0.0', timestamp: new Date().toISOString() });
});

// Removidas em 22/10/2026 (pedido do chefe, achado de seguranca): as rotas
// /api/admin/opp-ping, /api/admin/env-vars, /api/admin/migrar-para-postgres e
// /api/diagnostico-opp* eram publicas, sem autenticacao real — a senha era
// so a string fixa "teste1234" (ou nem existia, no caso das /diagnostico-opp,
// que vazavam lancamentos financeiros reais do OPP pra qualquer um que
// soubesse a URL). Eram so scripts de debug de uma fase anterior do projeto,
// nao usadas por nenhuma tela do Par (confirmado: nenhuma referencia no
// frontend nem em outras rotas) — removidas por completo em vez de so trocar
// a senha, ja que nao tinham mais utilidade e eram so risco.
// ── WebSocket ─────────────────────────────────────────────────────────────────
initWebSocket(server);

// ── Sync manual ClickUp ───────────────────────────────────────────────────────
// Exige login (28/10/2026, OS 3 condicao e): antes qualquer um disparava um sync
// completo sem autenticacao — e o sync e o processo mais pesado do servidor.
app.post('/api/sync-clickup', require('./src/middleware/auth').authMiddleware, authorize(PERFIS.SINCRONIZAR), async (req, res) => {
  try {
    console.log('[Manual] Sync ClickUp leve (projetos e tarefas) disparado manualmente.');
    syncClickUp(null, { leve: true }).then(() => checkAllAlerts()).catch(e => console.error('[Manual] Erro sync:', e.message));
    res.json({ ok: true, leve: true, message: 'Sync de projetos e tarefas iniciado. Aguarde alguns instantes.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Sincronização automática com ClickUp ──────────────────────────────────────
const syncInterval = parseInt(process.env.SYNC_INTERVAL_MINUTES || '15');
cron.schedule(`*/${syncInterval} * * * *`, async () => {
  try {
    console.log(`[CRON] Iniciando sync com ClickUp — ${new Date().toLocaleString('pt-BR')}`);
    await syncClickUp();
    await checkAllAlerts();
    console.log('[CRON] Sync concluído.');
  } catch (err) {
    console.error('[CRON] Erro na sincronização:', err.message);
  }
});

// Sync automático OPP a cada 2 horas (minuto 7, p/ nunca bater junto com o
// cron do ClickUp de 15/15min nem com o sync completo de horas às 3h17 —
// os dois rodando ao mesmo tempo foi o que causou os crashes de memoria
// (OOM) em producao, achado em 28/10/2026)
const { syncReceitasDespesas, syncOrdensCompra } = require('./src/services/oppService');
const db = process.env.USE_POSTGRES === 'true'
  ? require('./src/services/postgresService')
  : require('./src/services/googleSheetsService');

// Inicializa banco de dados
db.initialize().then(() => {
  return db.ensureSheetsExist();
}).then(() => {
  const nome = process.env.USE_POSTGRES === 'true' ? 'PostgreSQL' : 'Google Sheets';
  console.log(`[Startup] Banco (${nome}) verificado/conectado.`);
}).catch(err => {
  console.error('[Startup] Erro ao inicializar banco:', err.message);
});

// Leitura do OPP em memória (services/oppLeitura.js): aquece na partida e atualiza a cada 15 min, em minutos que não batem com o ClickUp
// (0/15/30/45), com o sync do OPP (minuto 7 de 2 em 2 h) nem com o das 3h17.
if (!CRON_DESLIGADO) setTimeout(() => { require('./src/services/oppLeitura').aquecer(); }, 30 * 1000);
cron.schedule('4,19,34,49 * * * *', () => { require('./src/services/oppLeitura').aquecer(); });

cron.schedule('7 */2 * * *', async () => {
  try {
    console.log(`[CRON] Iniciando sync OPP — ${new Date().toLocaleString('pt-BR')}`);
    const [result] = await Promise.all([
      syncReceitasDespesas(db),
      syncOrdensCompra(db),
    ]);
    console.log(`[CRON] Sync OPP concluído: ${result.totalReceitas} receitas, ${result.totalDespesas} despesas, ${result.medicoesReconciliadas} medições.`);
  } catch (err) {
    console.error('[CRON] Erro no sync OPP:', err.message);
  }
});

// Sync COMPLETO de horas do ClickUp (3 anos) 1x por dia, de madrugada —
// o ciclo de 15/15min (acima) so cobre os ultimos 30 dias pra nao sobrecarregar
// a memoria; isso aqui garante que uma edicao em lancamento antigo tambem
// seja pega, só que 1x/dia em vez de 96x/dia.
cron.schedule('17 3 * * *', async () => {
  try {
    console.log('[CRON] Iniciando sync COMPLETO de horas do ClickUp (3 anos)...');
    await syncClickUp(null, { fullHistorico: true });
    console.log('[CRON] Sync completo de horas concluído.');
  } catch (err) {
    console.error('[CRON] Erro no sync completo de horas:', err.message);
  }
});

// Verificação diária de alertas às 08h
cron.schedule('0 8 * * 1-5', async () => {
  try {
    console.log('[CRON] Verificação diária de alertas...');
    await checkAllAlerts();
    // Aviso de datas de recebimento divergentes (so leitura do OPP; um alerta resumo para o financeiro)
    try {
      const r = await verificarMudancasDeData(db);
      console.log(`[CRON] Mudanças de data: ${r.divergentes} divergente(s)${r.criado ? ', alerta criado' : ''}.`);
    } catch (e) { console.error('[CRON] Erro no aviso de mudanças de data:', e.message); }
  } catch (err) {
    console.error('[CRON] Erro na verificação de alertas:', err.message);
  }
});

// Conferência diária Par x OPP (portão de dados de 30 dias): todo dia, inclusive fim de semana.
// 09h30 UTC = 06h30 em Fortaleza (UTC-3, sem horário de verão). Só lê o Par e o OPP e grava o retrato do dia;
// se o OPP falhar, o dia fica como "falha_opp" (sem conferência), nunca como "zero achados".
cron.schedule('30 9 * * *', async () => {
  try {
    try {
      const l = await ligarCentrosPendentes(db, require('./src/services/oppService').oppRequest);
      if (l.ligados) console.log(`[CRON] Centro de custo ligado ao OPP pelo nome: ${l.ligados} de ${l.pendentes}.`);
    } catch (e) { console.error('[CRON] Erro ao ligar centros de custo pendentes:', e.message); }
    const r = await executarConferencia(db);
    console.log(`[CRON] Conferência diária ${r.data}: ${r.status}${r.achados !== undefined ? `, ${r.achados} achado(s), ${r.novos} novo(s), ${r.resolvidos} resolvido(s)` : ''}.`);
  } catch (e) { console.error('[CRON] Erro na conferência diária:', e.message); }
});

// Se o servidor estava fora do ar às 06h30, recupera o retrato do dia pouco depois de subir (só uma vez).
if (!CRON_DESLIGADO) {
  setTimeout(async () => {
    try {
      const r = await garantirRetratoDeHoje(db);
      if (r.executado) console.log(`[Startup] Conferência diária recuperada: ${r.status}.`);
    } catch (e) { console.error('[Startup] Erro ao recuperar a conferência diária:', e.message); }
  }, 120000);
}

// ── Serve frontend (build de produção) ───────────────────────────────────────
const frontendDist = path.join(__dirname, '../frontend/dist');
if (require('fs').existsSync(frontendDist)) {
  app.use(express.static(frontendDist));
  app.get('*', (req, res) => {
    if (!req.path.startsWith('/api')) {
      res.sendFile(path.join(frontendDist, 'index.html'));
    }
  });
}

// ── Tratamento de erros ───────────────────────────────────────────────────────
app.use(errorHandler);

// ── Inicialização ─────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`
  ╔══════════════════════════════════════════════════════╗
  ║   Sistema PAR — Cérebro Central de Gestão            ║
  ║   Jota Barros Projetos | Engenharia & Arquitetura    ║
  ╠══════════════════════════════════════════════════════╣
  ║   Backend rodando em: http://localhost:${PORT}          ║
  ║   Ambiente: ${process.env.NODE_ENV || 'development'}                         ║
  ╚══════════════════════════════════════════════════════╝
  `);
  console.log('[Startup] Servidor pronto. Use "Sync ClickUp" no dashboard ou aguarde o cron automático.');
});
