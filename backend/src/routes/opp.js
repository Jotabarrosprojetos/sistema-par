const express = require('express');
const { authMiddleware, authorize, PERFIS } = require('../middleware/auth');
const { perfilCadastroDe } = require('../utils/perfis');
const { restricaoDeSetor, negarSeOutroSetor } = require('../utils/setorDoPO');
const { parseDinheiro } = require('../utils/dinheiro');
const { resumoFinanceiro, alertasDoProjeto } = require('../utils/extratoResumo');
const opp = require('../services/oppService');

const router = express.Router();

// Removidas 28/10/2026 (OS 3, condicao e): /diagnostico-cc e /diagnostico-receitas
// eram publicas (sem login) e devolviam lancamentos reais do OPP. Scripts de debug,
// sem uso em nenhuma tela.

// ── GET /api/opp/os-para-vincular — projetos PAR + OS do OPP para tela de vínculo ──
router.get('/os-para-vincular', authMiddleware, authorize(PERFIS.GESTAO_FINANCEIRA), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true'
      ? require('../services/postgresService')
      : require('../services/googleSheetsService');

    const [planejamentos, oppData] = await Promise.all([
      db.readSheet('Planejamentos'),
      (async () => {
        let offset = 0, todos = [];
        while (true) {
          const r = await opp.oppRequest('GET', `/contas-receber?limit=250&offset=${offset}&lixeira=Nao`);
          const lista = Array.isArray(r) ? r : (r?.data || []);
          if (lista.length === 0) break;
          todos.push(...lista);
          if (lista.length < 250) break;
          offset += 250;
          if (offset > 5000) break;
        }
        return todos;
      })(),
    ]);

    const osRegex = /(?:OS\s+nro?\.\s*|ordem de servi[cç]o\s*n[º°]?\s*)(\d+)/i;
    const porOS = {};
    for (const r of oppData) {
      const match = (r.observacoes_rec || '').match(osRegex);
      if (!match) continue;
      const osNum = match[1];
      if (!porOS[osNum]) porOS[osNum] = { os: osNum, cliente: r.nome_cliente || '', totalRecebido: 0, totalPendente: 0 };
      const v = parseFloat(r.valor_rec || 0);
      if (r.liquidado_rec === 'Sim') porOS[osNum].totalRecebido += v;
      else porOS[osNum].totalPendente += v;
    }
    const osLista = Object.values(porOS).sort((a, b) => Number(b.os) - Number(a.os));

    // Normaliza string para comparação: sem acento, maiúsculo, só letras/números
    const norm = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
      .replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()

    const pBRlocal = v => {
      return parseDinheiro(v);
    }

    // Tenta casar automaticamente projeto PAR com OS do OPP
    // Critérios: nome do cliente (palavras em comum) + similaridade de valor total
    function sugerirOS(parCliente, parNome, parValor) {
      const cliNorm = norm(parCliente)
      const val = pBRlocal(parValor)

      let melhor = null, melhorScore = 0
      for (const os of osLista) {
        const osCliNorm = norm(os.cliente)
        if (!osCliNorm || osCliNorm === 'TESTE') continue

        let score = 0
        // Palavras do cliente PAR presentes no cliente OPP
        const palavrasPAR = cliNorm.split(' ').filter(w => w.length > 3)
        const palavrasOPP = osCliNorm.split(' ').filter(w => w.length > 3)
        for (const w of palavrasPAR) if (osCliNorm.includes(w)) score += 2
        for (const w of palavrasOPP) if (cliNorm.includes(w)) score += 1
        if (score < 2) continue

        // Bônus por similaridade de valor (rec + pend vs valorContrato)
        if (val > 0) {
          const osTotal = os.totalRecebido + os.totalPendente
          const diff = Math.abs(osTotal - val) / val
          if (diff < 0.05) score += 10      // dentro de 5% — match quase certo
          else if (diff < 0.15) score += 5  // dentro de 15%
          else if (diff < 0.30) score += 2  // dentro de 30%
        }

        if (score > melhorScore) { melhorScore = score; melhor = os }
      }
      return melhorScore >= 2 ? { os: melhor.os, cliente: melhor.cliente, score: melhorScore } : null
    }

    const aprovados = planejamentos
      .filter(p => p.Status === 'Aprovado')
      .map(p => ({
        id: p.ID,
        idProjeto: p.ID_Projeto,
        nome: p.Nome_Projeto,
        cliente: p.Cliente || '',
        setor: p.Setor || '',
        valorContrato: p.Valor_Contrato || '',
        nrOsOpp: p.Nr_OS_OPP || '',
        sugestao: p.Nr_OS_OPP ? null : sugerirOS(p.Cliente, p.Nome_Projeto, p.Valor_Contrato),
      }));

    res.json({ projetos: aprovados, osOpp: osLista });
  } catch (err) { next(err); }
});

// ── POST /api/opp/vincular-os — salva Nr_OS_OPP em um planejamento ───────────
router.post('/vincular-os', authMiddleware, authorize(PERFIS.GESTAO_FINANCEIRA), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true'
      ? require('../services/postgresService')
      : require('../services/googleSheetsService');
    const { idPlanejamento, nrOsOpp } = req.body;
    if (!idPlanejamento) return res.status(400).json({ error: 'idPlanejamento obrigatório' });

    const rows = await db.readSheet('Planejamentos');
    const plan = rows.find(p => p.ID === idPlanejamento);
    if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado' });

    await db.updateRowById('Planejamentos', 'ID', idPlanejamento, { ...plan, Nr_OS_OPP: String(nrOsOpp || '') });
    res.json({ ok: true, idPlanejamento, nrOsOpp });
  } catch (err) { next(err); }
});

// ── POST /api/opp/auto-vincular — aplica sugestões automáticas em lote ───────
router.post('/auto-vincular', authMiddleware, authorize(PERFIS.GESTAO_FINANCEIRA), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true'
      ? require('../services/postgresService')
      : require('../services/googleSheetsService');

    // vinculos: [{ idPlanejamento, nrOsOpp }]
    const { vinculos } = req.body;
    if (!Array.isArray(vinculos) || vinculos.length === 0)
      return res.status(400).json({ error: 'vinculos[] obrigatório' });

    const rows = await db.readSheet('Planejamentos');
    const mapa = Object.fromEntries(rows.map(p => [p.ID, p]));

    const resultados = []
    for (const { idPlanejamento, nrOsOpp } of vinculos) {
      const plan = mapa[idPlanejamento]
      if (!plan) { resultados.push({ idPlanejamento, ok: false, erro: 'Não encontrado' }); continue }
      await db.updateRowById('Planejamentos', 'ID', idPlanejamento, { ...plan, Nr_OS_OPP: String(nrOsOpp || '') })
      resultados.push({ idPlanejamento, nrOsOpp, ok: true })
    }
    res.json({ ok: true, total: resultados.length, resultados });
  } catch (err) { next(err); }
});

// ── POST /api/opp/aplicar-mapeamentos — aplica mapeamentos por nome parcial ──
router.post('/aplicar-mapeamentos', authMiddleware, authorize(PERFIS.GESTAO_FINANCEIRA), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true'
      ? require('../services/postgresService')
      : require('../services/googleSheetsService');

    // mapeamentos: [{ nomeContém: string, os: string }]
    const MAPEAMENTOS = [
      // CODEVASF
      { nomeContém: 'CANAPI',                     os: '79' },
      { nomeContém: 'ABATEDOURO FRIGORÍ',          os: '95' },
      { nomeContém: 'MERCADO DO PRODUTOR',         os: '92' },
      { nomeContém: 'UNID. PESCADOS',              os: '91' },
      { nomeContém: 'UNID. DE LEITE',              os: '91' },
      { nomeContém: 'PRODUÇÃO DE ABELHAS',         os: '91' },
      { nomeContém: 'DERIVADOS DA MANDIOCA',       os: '93' },
      // Polícia Federal
      { nomeContém: 'DELEGACIA DE POLÍCIA FEDERAL', os: '90' },
      // EMBASA
      { nomeContém: 'SAA INEMA E PIMENTEIRA',      os: '78' },
      { nomeContém: 'SAA WENCESLAU',               os: '115' },
      { nomeContém: 'SAA RIO REAL',                os: '72' },
      { nomeContém: 'SAA LAFAIETE',                os: '73' },
      { nomeContém: 'SIAA SANTANA',                os: '3,77' },
      { nomeContém: 'SIAA FERRAZNÓPOLIS',          os: '77' },
      { nomeContém: 'SAA COMANDATUBA',             os: '160' },
      // Hospitais SESAB
      { nomeContém: 'HOSPITAL REGIONAL DE JUAZEIRO',         os: '40' },
      { nomeContém: 'HOSPITAL REGIONAL DE SANTO ANTÔNIO',   os: '38' },
      { nomeContém: 'HOSPITAL GERAL MANOEL VICTORINO',      os: '39' },
      // Fortim
      { nomeContém: 'REFORMA E.E.F. EMÍLIA QUEIROZ',        os: '127' },
      { nomeContém: 'LEVANTAMENTOS TOPOGRÁFICOS LOC. DE BARRO VERMELHO', os: '155' },
      { nomeContém: 'MANUTENÇÃO DE ARENINHAS',              os: '161' },
      // Apuiarés
      { nomeContém: 'CALÇADÃO DA RUA JOSÉ LOPES FILHO',     os: '152' },
      { nomeContém: 'LEVANTAMENTO TOPOGRÁFICO EM RUAS DA SEDE', os: '164' },
      { nomeContém: 'ARENINHA SÃO FRANCISCO',               os: '144' },
      { nomeContém: 'PP014275',                             os: '164' },
      // Nova Mamoré
      { nomeContém: 'CLUBE DOS SERVIDORES',                 os: '145' },
      { nomeContém: 'ESPAÇO ALTERNATIVO',                   os: '117' },
      { nomeContém: 'ESCOLA MUNICIPAL ONORINA',             os: '120' },
      { nomeContém: 'ESCOLA MUNICIPAL OZEIAS',              os: '120' },
      { nomeContém: 'ESCOLA MUNICIPAL EDUARDO VALVERDE',    os: '98' },
      { nomeContém: 'ESCOLA 5 SALAS',                      os: '162' },
      // Bezerros
      { nomeContém: 'DRENAGEM URBANA',                      os: '119' },
      // SENAR
      { nomeContém: 'AGUA BOA-MT',                          os: '149' },
      // DER/SE
      { nomeContém: 'REFORMA DA SEDE DO DER',               os: '43,62,63' },
      { nomeContém: 'LABORATÓRIO DER',                      os: '143' },
      // SEC CIDADES / UMARI
      { nomeContém: 'SAA UMARI',                            os: '87,88' },
      // Croatá
      { nomeContém: 'CV 993598',                            os: '104,105' },
      { nomeContém: 'CV 993599',                            os: '105' },
      // Solonópole
      { nomeContém: 'MONTE CASTELO',                        os: '49,50,65' },
    ];

    const rows = await db.readSheet('Planejamentos');
    const aprovados = rows.filter(p => p.Status === 'Aprovado');
    const norm = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

    const resultados = [];
    for (const map of MAPEAMENTOS) {
      const busca = norm(map.nomeContém);
      const proj = aprovados.find(p => norm(p.Nome_Projeto).includes(busca));
      if (!proj) { resultados.push({ nomeContém: map.nomeContém, ok: false, erro: 'Não encontrado' }); continue; }
      if (proj.Nr_OS_OPP === map.os) { resultados.push({ nome: proj.Nome_Projeto, os: map.os, ok: true, status: 'ja_correto' }); continue; }
      await db.updateRowById('Planejamentos', 'ID', proj.ID, { ...proj, Nr_OS_OPP: map.os });
      resultados.push({ nome: proj.Nome_Projeto, osAntes: proj.Nr_OS_OPP, os: map.os, ok: true, status: 'atualizado' });
    }
    res.json({ ok: true, total: resultados.filter(r => r.status === 'atualizado').length, resultados });
  } catch (err) { next(err); }
});

// ── GET /api/opp/clientes-para-vincular — projetos sem ID_OPP_Cliente + clientes do OPP ──
//
// Companheiro do /os-para-vincular, mas pro vínculo de CLIENTE (não O.S.).
// Descoberto na prática em outubro/2026: 28 dos 61 projetos Aprovados
// estavam sem ID_OPP_Cliente em Projetos_Contratos — sem ele, o motor de
// O.S./NF (medicoesService.js) só consegue casar pagamento por centro de
// custo, perdendo a via mais abrangente. Até então, preencher isso exigia
// rodar script manual; essa tela deixa isso visual e auto-sugerido.
router.get('/clientes-para-vincular', authMiddleware, authorize(PERFIS.GESTAO_FINANCEIRA), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true'
      ? require('../services/postgresService')
      : require('../services/googleSheetsService');

    const [planejamentos, projetos, clientesOPP] = await Promise.all([
      db.readSheet('Planejamentos'),
      db.readSheet('Projetos_Contratos'),
      opp.listarClientes(),
    ]);

    const projMap = {};
    for (const p of projetos) projMap[p.ID_Projeto] = p;

    // Mesma lógica de sugestão por nome usada na investigação manual
    // (localizar-id-opp-cliente.js) — sobreposição de palavras
    // significativas, sem acento.
    const STOPWORDS = new Set(['DE', 'DA', 'DO', 'DOS', 'DAS', 'E', 'A', 'O', 'SE', 'PA', 'PE', 'RO', 'CONTRATO']);
    const normalizar = (s) => String(s || '')
      .toUpperCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Z0-9]+/g, ' ')
      .trim();
    const palavras = (s) => normalizar(s).split(' ').filter((w) => w && !STOPWORDS.has(w) && !/^\d{4}$/.test(w));
    function score(nomeAlvo, candidato) {
      const alvo = new Set(palavras(nomeAlvo));
      const cand = new Set(palavras(candidato));
      if (alvo.size === 0 || cand.size === 0) return 0;
      let comuns = 0;
      for (const w of alvo) if (cand.has(w)) comuns++;
      return comuns / alvo.size;
    }
    function sugerirCliente(nomeClientePAR) {
      if (!nomeClientePAR) return null;
      let melhor = null, melhorScore = 0;
      for (const c of clientesOPP) {
        const nomeCompleto = `${c.razao_cliente || ''} ${c.fantasia_cliente || ''}`;
        const s = score(nomeClientePAR, nomeCompleto);
        if (s > melhorScore) { melhorScore = s; melhor = c; }
      }
      if (!melhor || melhorScore < 0.5) return null;
      return { idCliente: String(melhor.id_cliente || ''), nome: melhor.razao_cliente || melhor.fantasia_cliente || '', score: melhorScore };
    }

    const aprovados = planejamentos
      .filter((pl) => pl.Status === 'Aprovado' && pl.ID_Projeto)
      .map((pl) => {
        const proj = projMap[pl.ID_Projeto] || {};
        const nomeClientePAR = proj.Cliente || proj.Nome_Cliente || '';
        return {
          idProjeto: pl.ID_Projeto,
          nome: proj.Nome || pl.Nome_Projeto || '',
          cliente: nomeClientePAR,
          setor: proj.Setor || pl.Setor || '',
          idOppCliente: proj.ID_OPP_Cliente || '',
          idCentroCusto: pl.ID_Centro_Custo_OPP || '',
          sugestao: proj.ID_OPP_Cliente ? null : sugerirCliente(nomeClientePAR),
        };
      });

    const clientesLista = clientesOPP
      .map((c) => ({
        idCliente: String(c.id_cliente || ''),
        nome: c.razao_cliente || c.fantasia_cliente || '(sem nome)',
        fantasia: c.fantasia_cliente || '',
        cidade: c.cidade_cliente || '',
        uf: c.uf_cliente || '',
        situacao: c.situacao_cliente || '',
      }))
      .sort((a, b) => a.nome.localeCompare(b.nome));

    res.json({ projetos: aprovados, clientes: clientesLista });
  } catch (err) { next(err); }
});

// ── POST /api/opp/vincular-cliente — salva ID_OPP_Cliente em Projetos_Contratos ──
router.post('/vincular-cliente', authMiddleware, authorize(PERFIS.GESTAO_FINANCEIRA), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true'
      ? require('../services/postgresService')
      : require('../services/googleSheetsService');
    const { idProjeto, idOppCliente } = req.body;
    if (!idProjeto) return res.status(400).json({ error: 'idProjeto obrigatório' });

    const rows = await db.readSheet('Projetos_Contratos');
    const proj = rows.find((p) => p.ID_Projeto === idProjeto);
    if (!proj) return res.status(404).json({ error: 'Projeto não encontrado' });

    await db.updateRowById('Projetos_Contratos', 'ID_Projeto', idProjeto, { ID_OPP_Cliente: String(idOppCliente || '') });
    res.json({ ok: true, idProjeto, idOppCliente: String(idOppCliente || '') });
  } catch (err) { next(err); }
});

// ── POST /api/opp/auto-vincular-cliente — aplica sugestões de cliente em lote ──
router.post('/auto-vincular-cliente', authMiddleware, authorize(PERFIS.GESTAO_FINANCEIRA), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true'
      ? require('../services/postgresService')
      : require('../services/googleSheetsService');

    // vinculos: [{ idProjeto, idOppCliente }]
    const { vinculos } = req.body;
    if (!Array.isArray(vinculos) || vinculos.length === 0) {
      return res.status(400).json({ error: 'vinculos[] obrigatório' });
    }

    const rows = await db.readSheet('Projetos_Contratos');
    const mapa = Object.fromEntries(rows.map((p) => [p.ID_Projeto, p]));

    const resultados = [];
    for (const { idProjeto, idOppCliente } of vinculos) {
      const proj = mapa[idProjeto];
      if (!proj) { resultados.push({ idProjeto, ok: false, erro: 'Não encontrado' }); continue; }
      await db.updateRowById('Projetos_Contratos', 'ID_Projeto', idProjeto, { ID_OPP_Cliente: String(idOppCliente || '') });
      resultados.push({ idProjeto, idOppCliente, ok: true });
    }
    res.json({ ok: true, total: resultados.length, resultados });
  } catch (err) { next(err); }
});

router.use(authMiddleware);
// Leitura do OPP: perfis financeiros (24/11/2026). Rotas de escrita e correcao tem authorize proprio.
// Rotas técnicas (só Admin de TI e Diretoria, cada uma com o seu authorize): ficam fora da trava de leitura de negócio, que o Admin de TI não passa.
const ROTAS_TECNICAS_OPP = ['/debug-categoria', '/debug-oc', '/corrigir-medicoes', '/diagnostico-medicoes-1000x', '/corrigir-medicoes-1000x', '/fix-especificos'];
const leituraOpp = authorize(PERFIS.LEITURA_FINANCEIRA, 'Leitura-Comercial');
router.use((req, res, next) => (ROTAS_TECNICAS_OPP.includes(req.path) ? next() : leituraOpp(req, res, next)));
// PO (perfil cadastrado) só usa do OPP o que as telas dele pedem: status da sincronização, lista de centros de custo (importar O.S. no
// planejamento) e o extrato do projeto do seu setor. O resto (clientes, O.S., financeiro, comissões, sync) é negado (revisão de 02/12/2026).
const OPP_DO_PO = ['/status', '/centros-custo'];
router.use((req, res, next) => {
  if (restricaoDeSetor(req.user) === null) return next();
  if (req.method === 'GET' && (OPP_DO_PO.includes(req.path) || /^\/extrato\/[^/]+$/.test(req.path))) return next();
  return res.status(403).json({ error: 'Sem permissão para esta área.' });
});

// ── GET /api/opp/status — testa conexão com o OPP ───────────────────────────
router.get('/status', async (req, res, next) => {
  try {
    const result = await opp.testarConexao();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// ── CLIENTES ─────────────────────────────────────────────────────────────────

// GET /api/opp/clientes — lista clientes do OPP
router.get('/clientes', async (req, res, next) => {
  try {
    const data = await opp.listarClientes(req.query);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// GET /api/opp/clientes/:id — detalhe de um cliente
router.get('/clientes/:id', async (req, res, next) => {
  try {
    const data = await opp.buscarCliente(req.params.id);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// POST /api/opp/clientes — cadastra novo cliente
// ⚠️ Apenas Admin/Diretoria/Financeiro podem criar clientes
router.post('/clientes', async (req, res, next) => {
  try {
    if (!['Diretoria', 'Financeiro'].includes(perfilCadastroDe(req.user))) {
      return res.status(403).json({ error: 'Sem permissão para cadastrar clientes no OPP.' });
    }
    const data = await opp.cadastrarCliente(req.body);
    res.status(201).json(data);
  } catch (err) {
    next(err);
  }
});

// PUT /api/opp/clientes/:id — atualiza cliente
// ⚠️ Apenas Admin/Diretoria/Financeiro
router.put('/clientes/:id', async (req, res, next) => {
  try {
    if (!['Diretoria', 'Financeiro'].includes(perfilCadastroDe(req.user))) {
      return res.status(403).json({ error: 'Sem permissão para alterar clientes no OPP.' });
    }
    const data = await opp.atualizarCliente(req.params.id, req.body);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// ── ORDENS DE SERVIÇO ─────────────────────────────────────────────────────────

// GET /api/opp/os — lista ordens de serviço
router.get('/os', async (req, res, next) => {
  try {
    const data = await opp.listarOS(req.query);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// GET /api/opp/os/:id — detalhe de uma O.S.
router.get('/os/:id', async (req, res, next) => {
  try {
    const data = await opp.buscarOS(req.params.id);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// POST /api/opp/os — cria Ordem de Serviço no OPP
// ⚠️ Produção — apenas Financeiro/Admin/Diretoria
router.post('/os', async (req, res, next) => {
  try {
    if (!['Diretoria', 'Financeiro'].includes(perfilCadastroDe(req.user))) {
      return res.status(403).json({ error: 'Sem permissão para criar O.S. no OPP.' });
    }
    const data = await opp.criarOS(req.body);
    res.status(201).json(data);
  } catch (err) {
    next(err);
  }
});

// ── FINANCEIRO ────────────────────────────────────────────────────────────────

// GET /api/opp/financeiro — lista lançamentos
router.get('/financeiro', authorize(...PERFIS.GERENCIAL, 'Leitura-Comercial'), async (req, res, next) => {
  try {
    const data = await opp.listarLancamentos(req.query);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// GET /api/opp/financeiro/oc/:ordemCompra — lançamentos por Ordem de Compra
// Esta é a chave de vínculo ClickUp ↔ OPP conforme briefing
router.get('/financeiro/oc/:ordemCompra', async (req, res, next) => {
  try {
    const data = await opp.buscarLancamentosPorOC(req.params.ordemCompra);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// GET /api/opp/receitas — lista contas a receber do OPP
router.get('/receitas', authorize(...PERFIS.GERENCIAL, 'Leitura-Comercial'), async (req, res, next) => {
  try {
    const data = await opp.listarReceitas(req.query);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// GET /api/opp/despesas — lista contas a pagar do OPP
router.get('/despesas', authorize(...PERFIS.GERENCIAL, 'Leitura-Comercial'), async (req, res, next) => {
  try {
    const data = await opp.listarDespesas(req.query);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

// O extrato de cada projeto lia 18 meses de receitas e despesas do OPP a cada abertura (mais de 10 s). A leitura é a mesma para todos os
// projetos, então fica guardada por 5 minutos e compartilhada (quem chega junto espera a mesma leitura). Falha não é guardada.
// "?atualizar=1" força nova leitura.
const CACHE_EXTRATO_MS = 5 * 60 * 1000;
let cacheExtrato = { chave: '', expiraEm: 0, promessa: null };
function lancamentosDoOpp(inicio, fim, forcar) {
  const chave = inicio + '|' + fim;
  if (!forcar && cacheExtrato.promessa && cacheExtrato.chave === chave && cacheExtrato.expiraEm > Date.now()) return cacheExtrato.promessa;
  const promessa = Promise.all([opp.listarReceitas({ data_inicio: inicio, data_fim: fim }), opp.listarDespesas({ data_inicio: inicio, data_fim: fim })]);
  cacheExtrato = { chave, expiraEm: Date.now() + CACHE_EXTRATO_MS, promessa };
  promessa.catch(() => { if (cacheExtrato.promessa === promessa) cacheExtrato = { chave: '', expiraEm: 0, promessa: null }; });
  return promessa;
}

// GET /api/opp/extrato/:idProjeto — extrato financeiro por projeto (direto do OPP)
router.get('/extrato/:idProjeto', async (req, res, next) => {
  try {
    // PO: checa o setor antes de qualquer leitura no OPP; projeto inexistente e de outro setor respondem igual
    if (restricaoDeSetor(req.user) !== null) {
      const projetoDoPO = await (process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService')).findOne('Projetos_Contratos', p => p.ID_Projeto === req.params.idProjeto);
      if (negarSeOutroSetor(req, res, projetoDoPO && projetoDoPO.Setor)) return;
    }
    const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
    const agora = new Date();
    const inicio = new Date(agora); inicio.setMonth(inicio.getMonth() - 18);
    const fmt = (d) => d.toISOString().split('T')[0];

    const [projeto, planejamento, medicoes, [receitasOPP, despesasOPP]] = await Promise.all([
      db.findOne('Projetos_Contratos', p => p.ID_Projeto === req.params.idProjeto),
      db.findOne('Planejamentos', p => p.ID_Projeto === req.params.idProjeto),
      db.findRows('Medicoes', m => m.ID_Projeto === req.params.idProjeto),
      lancamentosDoOpp(fmt(inicio), fmt(agora), req.query.atualizar === '1').catch(() => [[], []]),
    ]);

    if (!projeto) return res.status(404).json({ error: 'Projeto não encontrado.' });
    if (negarSeOutroSetor(req, res, projeto.Setor)) return;

    // Nome do Centro de Custo travado no planejamento PAR (prioridade máxima)
    const centroCustoTravado = (planejamento?.Travado && planejamento?.Nr_Contrato_OS)
      ? planejamento.Nr_Contrato_OS.trim().toLowerCase()
      : '';
    const clienteNome = (projeto.Cliente || '').trim().toLowerCase();
    const centroCusto = (projeto.Centro_Custo_OPP || '').trim().toLowerCase();

    const listaR = (Array.isArray(receitasOPP) ? receitasOPP : (receitasOPP?.data || [])).filter(r => r.lixeira !== 'Sim');
    const listaD = (Array.isArray(despesasOPP) ? despesasOPP : (despesasOPP?.data || [])).filter(d => d.lixeira !== 'Sim');

    // Centro de custo confirmado no plano (ID do OPP): liga pelo ID, exato. Só cai no nome quando o lançamento rateado não traz ID.
    const ccIdPlano = planejamento?.ID_Centro_Custo_OPP ? String(planejamento.ID_Centro_Custo_OPP) : '';
    const nomeCCPlano = (planejamento?.Nr_Contrato_OS || '').trim().toLowerCase();
    const match = (profissional, cliente, idCC) => {
      const prof = (profissional || '').trim().toLowerCase();
      const cli = (cliente || '').trim().toLowerCase();
      if (ccIdPlano) {
        if (idCC && idCC !== '0') return String(idCC) === ccIdPlano;
        return !!nomeCCPlano && !!prof && prof.includes(nomeCCPlano);
      }
      // 1. Nome do Centro de Custo travado no PAR (prioridade máxima)
      if (centroCustoTravado && prof && prof.includes(centroCustoTravado)) return true;
      // 2. Centro_Custo_OPP do ClickUp (legado)
      if (!centroCustoTravado && centroCusto && prof && prof.includes(centroCusto)) return true;
      if (!centroCustoTravado && centroCusto && prof && centroCusto.includes(prof) && prof.length > 4) return true;
      // 3. Fallback: nome do cliente (só quando não há vínculo configurado)
      if (!centroCustoTravado && !centroCusto && clienteNome && cli.includes(clienteNome) && clienteNome.length > 4) return true;
      return false;
    };

    // Um lançamento (receita ou despesa) RATEADO por centro de custo no OPP
    // (ex.: comissões "COMISSÕES NFS" divididas entre vários projetos) vem com
    // o campo de centro de custo do CABEÇALHO vazio (id_centro_custos=0,
    // centro_custos_pag/rec="") — o valor de verdade está dividido no array
    // `centro_custo`, uma linha por projeto, com `desc_centro_custos` (nome) e
    // `valor` (a fatia). Sem ler essas linhas, o lançamento inteiro não batia
    // com NENHUM projeto e sumia do extrato de todos — bug relatado pelo Beto/
    // chefe em 14/10 (confirmado com a conta 57742461 do OPP). Pra cada
    // lançamento, gera uma "linha" por fatia do rateio (ou uma única linha com
    // o cabeçalho, quando não é rateado).
    const linhasCentroCusto = (lancamento, textoHeaderFallback) => {
      if (Array.isArray(lancamento.centro_custo) && lancamento.centro_custo.length > 0) {
        return lancamento.centro_custo.map(l => ({ texto: l.desc_centro_custos || '', valor: parseFloat(l.valor || 0), rateado: true, idCC: String(l.id_centro_custos || '') }));
      }
      return [{ texto: textoHeaderFallback || '', valor: null, rateado: false, idCC: String(lancamento.id_centro_custos || '') }];
    };

    const receitas = [];
    for (const r of listaR) {
      for (const linha of linhasCentroCusto(r, r.centro_custos_rec)) {
        if (!match(linha.texto, r.nome_cliente, linha.idCC)) continue;
        receitas.push({
          id: r.id_conta_rec, descricao: r.nome_conta || r.observacoes_rec,
          valor: linha.rateado ? linha.valor : parseFloat(r.valor_rec || 0),
          vencimento: r.vencimento_rec, cliente: r.nome_cliente,
          situacao: r.liquidado_rec === 'Sim' ? 'Liquidado' : 'Aberto',
          ...(linha.rateado ? { rateado: true } : {}),
        });
      }
    }
    const despesas = [];
    for (const d of listaD) {
      for (const linha of linhasCentroCusto(d, d.centro_custos_pag)) {
        if (!match(linha.texto, d.nome_fornecedor, linha.idCC)) continue;
        despesas.push({
          id: d.id_conta_pag, descricao: d.nome_conta || d.observacoes_pag,
          valor: linha.rateado ? linha.valor : parseFloat(d.valor_pag || 0),
          vencimento: d.vencimento_pag, cliente: d.nome_fornecedor,
          situacao: d.liquidado_pag === 'Sim' ? 'Liquidado' : 'Aberto',
          ...(linha.rateado ? { rateado: true } : {}),
        });
      }
    }

    const totalReceitas = receitas.reduce((s, r) => s + r.valor, 0);
    const totalDespesas = despesas.reduce((s, r) => s + r.valor, 0);

    res.json({
      projeto: { id: projeto.ID_Projeto, nome: projeto.Nome, cliente: projeto.Cliente, centroCusto: projeto.Centro_Custo_OPP || null },
      vinculo: {
        travado: !!(planejamento?.Travado),
        centroCustoTravado: planejamento?.Nr_Contrato_OS || null,
        travadoEm: planejamento?.Travado_Em || null,
        travadoPor: planejamento?.Travado_Por || null,
      },
      resumo: { totalReceitas, totalDespesas, saldo: totalReceitas - totalDespesas },
      receitas,
      despesas,
    });
  } catch (err) { next(err); }
});

// GET /api/opp/conferencia-comissoes — concilia comissões rateadas no OPP
// (categoria contendo "comiss", desde `desde`) contra os projetos do Par:
// soma quanto foi pago em comissão rateada no período e quanto disso o Par
// conseguiu atribuir a algum projeto (mesma lógica de vínculo usada em
// /extrato/:idProjeto — centro de custo travado > Centro_Custo_OPP > nome do
// cliente), listando separadamente o que não bateu com nenhum projeto.
// Pedido do Roberto (reabertura da tarefa de rateio em 22/10/2026): provar
// que a comissão rateada aparece no saldo de cada projeto e que nada fica
// de fora sem ser notado.
router.get('/conferencia-comissoes', async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
    const agora = new Date();
    const desde = req.query.desde || '2026-01-01';
    const ate = req.query.ate || agora.toISOString().split('T')[0];

    const [projetos, planejamentos, despesasOPP] = await Promise.all([
      db.readSheet('Projetos_Contratos'),
      db.readSheet('Planejamentos'),
      opp.listarDespesas({ data_inicio: desde, data_fim: ate }),
    ]);

    const planPorProjeto = {};
    for (const p of planejamentos) {
      if (!planPorProjeto[p.ID_Projeto]) planPorProjeto[p.ID_Projeto] = p;
    }

    // Mesma prioridade de vínculo usada em GET /extrato/:idProjeto acima —
    // mantida idêntica de propósito, pra bater com o que a tela de
    // Acompanhamento já mostra por projeto (ver observação no comentário da
    // tarefa sobre o campo Travado).
    const candidatos = projetos.map(proj => {
      const plan = planPorProjeto[proj.ID_Projeto];
      const centroCustoTravado = (plan?.Travado && plan?.Nr_Contrato_OS)
        ? plan.Nr_Contrato_OS.trim().toLowerCase() : '';
      const centroCusto = (proj.Centro_Custo_OPP || '').trim().toLowerCase();
      const clienteNome = (proj.Cliente || '').trim().toLowerCase();
      return { id: proj.ID_Projeto, nome: proj.Nome, centroCustoTravado, centroCusto, clienteNome };
    });

    const matchProjeto = (textoRateio) => {
      const t = (textoRateio || '').trim().toLowerCase();
      if (!t) return null;
      for (const c of candidatos) {
        if (c.centroCustoTravado && t.includes(c.centroCustoTravado)) return c;
      }
      for (const c of candidatos) {
        if (!c.centroCustoTravado && c.centroCusto && (t.includes(c.centroCusto) || (c.centroCusto.includes(t) && t.length > 4))) return c;
      }
      for (const c of candidatos) {
        if (!c.centroCustoTravado && !c.centroCusto && c.clienteNome && t.includes(c.clienteNome) && c.clienteNome.length > 4) return c;
      }
      return null;
    };

    const listaD = (Array.isArray(despesasOPP) ? despesasOPP : (despesasOPP?.data || [])).filter(d => d.lixeira !== 'Sim');
    const ehComissao = (d) => {
      const texto = `${d.categoria_pag || ''} ${d.nome_conta || ''} ${d.observacoes_pag || ''}`.toLowerCase();
      return texto.includes('comiss');
    };
    const linhasCentroCusto = (lancamento, textoHeaderFallback) => {
      if (Array.isArray(lancamento.centro_custo) && lancamento.centro_custo.length > 0) {
        return lancamento.centro_custo.map(l => ({ texto: l.desc_centro_custos || '', valor: parseFloat(l.valor || 0), rateado: true }));
      }
      return [{ texto: textoHeaderFallback || '', valor: parseFloat(lancamento.valor_pag || 0), rateado: false }];
    };

    const comissoes = listaD.filter(ehComissao);

    let totalRateado = 0;
    let totalAtribuido = 0;
    const porProjeto = {}; // id -> { nome, total }
    const naoAtribuido = [];

    for (const d of comissoes) {
      for (const linha of linhasCentroCusto(d, d.centro_custos_pag)) {
        totalRateado += linha.valor;
        const proj = matchProjeto(linha.texto);
        if (proj) {
          totalAtribuido += linha.valor;
          if (!porProjeto[proj.id]) porProjeto[proj.id] = { id: proj.id, nome: proj.nome, total: 0 };
          porProjeto[proj.id].total += linha.valor;
        } else {
          naoAtribuido.push({
            idLancamento: d.id_conta_pag,
            descricao: d.nome_conta || d.observacoes_pag,
            centroCustoTexto: linha.texto,
            valor: linha.valor,
            vencimento: d.vencimento_pag,
            fornecedor: d.nome_fornecedor,
            rateado: linha.rateado,
          });
        }
      }
    }

    res.json({
      periodo: { desde, ate },
      totalLancamentosComissao: comissoes.length,
      totalLinhasRateio: comissoes.reduce((s, d) => s + linhasCentroCusto(d, d.centro_custos_pag).length, 0),
      totalRateado: Math.round(totalRateado * 100) / 100,
      totalAtribuido: Math.round(totalAtribuido * 100) / 100,
      totalNaoAtribuido: Math.round((totalRateado - totalAtribuido) * 100) / 100,
      percAtribuido: totalRateado > 0 ? Math.round((totalAtribuido / totalRateado) * 1000) / 10 : null,
      porProjeto: Object.values(porProjeto).sort((a, b) => b.total - a.total),
      naoAtribuido: naoAtribuido.sort((a, b) => b.valor - a.valor),
    });
  } catch (err) { next(err); }
});

// (removido — substituído pelo endpoint de centros de custo reais no final do arquivo)

// GET /api/opp/campos-disponiveis — retorna amostra dos campos reais que a API do OPP retorna
// Usado para debugar qual campo contém o Centro de Custo (Profissional)
router.get('/campos-disponiveis', async (req, res, next) => {
  try {
    const [receitas, despesas] = await Promise.allSettled([
      opp.listarReceitas({ limit: 1 }),
      opp.listarDespesas({ limit: 1 }),
    ]);
    const r = receitas.status === 'fulfilled' ? (Array.isArray(receitas.value) ? receitas.value[0] : receitas.value?.data?.[0]) : null;
    const d = despesas.status === 'fulfilled' ? (Array.isArray(despesas.value) ? despesas.value[0] : despesas.value?.data?.[0]) : null;
    res.json({
      camposReceita: r ? Object.keys(r) : [],
      amostraReceita: r || null,
      camposDespesa: d ? Object.keys(d) : [],
      amostraDespesa: d || null,
    });
  } catch (err) { next(err); }
});

// GET /api/opp/extrato-por-projeto — agrupa financeiro por Campo "Profissional" (Centro de Custo)
// Puxa DIRETO da API do OPP (dados sempre frescos, sem depender de sync)
// Metodologia PAR: 1.0 Receitas / 2.0 Custos Diretos / 3.0 Despesas Operacionais
router.get('/extrato-por-projeto', authorize(...PERFIS.GERENCIAL, 'Leitura-Comercial'), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');

    // Puxa dados do OPP em paralelo com dados internos
    const agora = new Date();
    const inicio = new Date(agora);
    inicio.setMonth(inicio.getMonth() - 18); // últimos 18 meses
    const fmt = (d) => d.toISOString().split('T')[0];

    // Valor_Global vem do cadastro do projeto formatado em padrão BR
    // ("1.800,00" = mil e oitocentos). parseFloat() comum lê só até o
    // primeiro separador inválido — "1.800,00" virava 1.8 — fazendo a
    // Margem explodir pra milhões de % (dividindo por um número ~1000x
    // menor que o real). Mesmo parser já usado em outras rotas desse mesmo
    // arquivo (linhas ~975 e ~1038) pra esse mesmo campo.
    const pBR = (v) => {
      return parseDinheiro(v);
    };

    const [
      projetos, planejamentos, terceirizados, ordensCompra, centrosCustoAPI,
      [receitasOPP, despesasOPP]
    ] = await Promise.all([
      db.readSheet('Projetos_Contratos'),
      db.readSheet('Planejamentos'),
      db.readSheet('Terceirizados'),
      db.readSheet('OrdensCompra_OPP'),
      opp.oppRequest('GET', '/centros-custo?limit=500').catch(() => []),
      lancamentosDoOpp(fmt(inicio), fmt(agora), req.query.atualizar === '1').catch(() => [[], []]),
    ]);

    const listaReceitas = (Array.isArray(receitasOPP) ? receitasOPP : (receitasOPP?.data || []))
      .filter(r => r.lixeira !== 'Sim');
    const listaDespesas = (Array.isArray(despesasOPP) ? despesasOPP : (despesasOPP?.data || []))
      .filter(d => d.lixeira !== 'Sim');

    // Nome de cada Centro de Custo, direto do cadastro do OPP (/centros-custo)
    // — mesmo endpoint já usado com sucesso no planejamento.js e em GET
    // /centros-custo acima. Serve só pra exibição; o vínculo de verdade é
    // pelo ID (ver ccIdConfirmado abaixo).
    const nomePorCCId = {};
    (Array.isArray(centrosCustoAPI) ? centrosCustoAPI : (centrosCustoAPI?.data || [])).forEach(c => {
      const id = String(c.id_centro_custos || c.id || '');
      if (id) nomePorCCId[id] = c.desc_centro_custos || c.nome || c.descricao || '';
    });

    // Extrai número de OS/OC das observações (ex: "Ref. a ordem de serviço nº 1791, ...")
    const extractOSFromObs = (obs) => {
      if (!obs) return '';
      const m = String(obs).match(/n[uúº°]\s*(\d+)/i);
      return m ? m[1] : '';
    };

    // Normaliza campos do OPP para formato interno. O vínculo com o projeto é
    // feito só pelo id_centro_custos numérico que o OPP devolve em cada
    // lançamento (idCentroCusto) — o mesmo campo já usado com sucesso no
    // Baseline x Real, no Planejamento e nas Medições. Essa tela usava antes
    // um casamento por texto (Centro_Custo_OPP) com fallback por nome do
    // cliente, o que fazia TODOS os sub-projetos de um mesmo cliente (ex: os
    // ~10 "GRUPO" da CODEVASF) somarem a receita inteira do cliente cada um —
    // inflando os valores e gerando margens absurdas tipo "4237167.8%". Com
    // o ID certo isso não acontece mais: projeto sem Centro de Custo
    // confirmado no Planejamento fica honestamente "sem dados" em vez de
    // herdar lançamentos de outro projeto por aproximação de texto.
    // Um lançamento RATEADO por centro de custo no OPP (ex.: comissões
    // "COMISSÕES NFS" divididas entre vários projetos) vem com o
    // id_centro_custos do CABEÇALHO zerado — o vínculo de verdade está
    // dividido no array `centro_custo`, uma linha por projeto, cada uma com
    // `id_centro_custos` (numérico) e `valor` (a fatia). Sem isso, normReceita/
    // normDespesa geravam uma única linha com idCentroCusto="" que não batia
    // com NENHUM projeto, e o lançamento inteiro sumia do extrato de todos —
    // bug relatado pelo Beto/chefe em 14/10 (confirmado com a conta 57742461
    // do OPP). Por isso as duas funções agora devolvem uma LISTA (uma entrada
    // por fatia do rateio, ou uma única entrada com o cabeçalho quando não é
    // rateado) — usadas com flatMap logo abaixo.
    const normReceita = (r) => {
      const base = {
        tipo: 'Receita',
        descricao: r.nome_conta || r.observacoes_rec || '',
        vencimento: r.vencimento_rec || '',
        competencia: r.data_emissao || '',
        situacao: r.liquidado_rec === 'Sim' ? 'Liquidado' : (r.situacao || 'Aberto'),
        cliente: r.nome_cliente || '',
        nrDocumento: r.n_documento_rec || '',
        nrOS: extractOSFromObs(r.observacoes_rec),
        categoria: String(r.categoria_rec || '1.0 Receitas'),
        _raw: r,
      };
      if (Array.isArray(r.centro_custo) && r.centro_custo.length > 0) {
        return r.centro_custo.map((linha, i) => ({
          ...base,
          id: `${String(r.id_conta_rec || '')}-rateio-${i}`,
          valor: parseDinheiro(linha.valor || 0),
          idCentroCusto: String(linha.id_centro_custos || ''),
          rateado: true,
        }));
      }
      return [{ ...base, id: String(r.id_conta_rec || ''), valor: parseDinheiro(r.valor_rec || 0), valorBaixado: r.liquidado_rec === 'Sim' ? (parseDinheiro(r.valor_pago || r.valor_baixa || 0) || parseDinheiro(r.valor_rec || 0)) : 0, idCentroCusto: String(r.id_centro_custos || '') }];
    };

    const normDespesa = (d) => {
      const catRaw = String(d.categoria_pag || '');
      // Tenta classificar por categoria PAR se o OPP não retornar categorizado
      const cat = catRaw || (() => {
        const desc = (d.nome_conta || d.descricao || '').toLowerCase();
        if (desc.includes('subcontrat') || desc.includes('material') || desc.includes('terceiro') || desc.includes('topografia')) return '2.0 Custos Diretos de Projetos';
        return '3.0 Despesas Operacionais';
      })();
      const base = {
        tipo: 'Despesa',
        descricao: d.nome_conta || d.observacoes_pag || '',
        vencimento: d.vencimento_pag || '',
        competencia: d.data_emissao || '',
        situacao: d.liquidado_pag === 'Sim' ? 'Liquidado' : (d.situacao || 'Aberto'),
        cliente: d.nome_fornecedor || '',
        nrDocumento: d.n_documento_pag || '',
        nrOS: extractOSFromObs(d.observacoes_pag),
        categoria: cat,
        _raw: d,
      };
      if (Array.isArray(d.centro_custo) && d.centro_custo.length > 0) {
        return d.centro_custo.map((linha, i) => ({
          ...base,
          id: `${String(d.id_conta_pag || '')}-rateio-${i}`,
          valor: parseDinheiro(linha.valor || 0),
          idCentroCusto: String(linha.id_centro_custos || ''),
          rateado: true,
        }));
      }
      return [{ ...base, id: String(d.id_conta_pag || ''), valor: parseDinheiro(d.valor_pag || 0), valorBaixado: d.liquidado_pag === 'Sim' ? (parseDinheiro(d.valor_pago || d.valor_baixa || 0) || parseDinheiro(d.valor_pag || 0)) : 0, idCentroCusto: String(d.id_centro_custos || '') }];
    };

    const todasTxs = [
      ...listaReceitas.flatMap(normReceita),
      ...listaDespesas.flatMap(normDespesa),
    ];

    // Índice de planejamentos (aprovados ou em aprovação) por projeto — é
    // aqui, não em Projetos_Contratos, que mora o ID_Centro_Custo_OPP.
    const planMap = {};
    for (const pl of planejamentos) {
      if (pl.Status === 'Aprovado' || pl.Status === 'Pendente Aprovação') planMap[pl.ID_Projeto] = pl;
    }

    // Mapa OC -> valor contratado, lido da tabela já sincronizada
    // OrdensCompra_OPP (mesmo critério do terceirizados.js) — a linha de
    // Terceirizados em si normalmente não tem esse valor preenchido.
    const porOC = {};
    for (const oc of ordensCompra) {
      const id = String(oc.ID_OC || '').trim();
      // pBR (já em escopo nesta rota, linha ~699), não parseFloat cru —
      // Valor_Total da OrdensCompra_OPP tem registro antigo em formato EN
      // e novo em formato BR desde a correção de 21/10/2026 no sync.
      if (id) porOC[id] = { total: pBR(oc.Valor_Total || 0) || 0 };
    }

    const CUSTO_HORA = 36.40;

    const resultado = projetos
      .filter(p => /^(ARQ|SAN|INF)-/i.test(p.Nome || '') && p.Status !== 'Arquivado')
      .map(p => {
        // Dados do planejamento (aprovado ou em aprovação) deste projeto
        const plan = planMap[p.ID_Projeto];
        let dadosPlan = {};
        try { dadosPlan = JSON.parse(plan?.Dados_JSON || '{}'); } catch {}

        // Vínculo confiável: ID_Centro_Custo_OPP do Planejamento (conferido
        // manualmente contra o cadastro real do OPP) — mesma chave usada no
        // resto do sistema. Sem esse vínculo, o projeto fica sem dados em vez
        // de herdar lançamentos de outro projeto por aproximação de texto.
        const ccIdConfirmado = plan?.ID_Centro_Custo_OPP ? String(plan.ID_Centro_Custo_OPP) : null;

        const txs = ccIdConfirmado
          ? todasTxs.filter(t => t.idCentroCusto && t.idCentroCusto === ccIdConfirmado)
          : [];

        // Classifica por categoria PAR
        const receitas10  = txs.filter(t => t.tipo === 'Receita');
        const custosDiretos20 = txs.filter(t => t.tipo === 'Despesa' && (
          (t.categoria || '').includes('2.0') ||
          (t.categoria || '').toLowerCase().includes('custo direto') ||
          (t.categoria || '').toLowerCase().includes('subcontrat') ||
          (t.categoria || '').toLowerCase().includes('material')
        ));
        const despesasOp30 = txs.filter(t => t.tipo === 'Despesa' && !custosDiretos20.includes(t));

        const totalReceitas = receitas10.reduce((s, t) => s + t.valor, 0);
        const totalCustosDiretos = custosDiretos20.reduce((s, t) => s + t.valor, 0);
        const totalDespesasOp = despesasOp30.reduce((s, t) => s + t.valor, 0);
        const totalDespesas = totalCustosDiretos + totalDespesasOp;
        const saldo = totalReceitas - totalDespesas;

        // O.C.s (terceirizados) deste projeto — valor contratado vem da
        // Ordem de Compra de verdade no OPP (OrdensCompra_OPP), não de um
        // campo solto na linha de Terceirizados.
        const tercsProj = terceirizados.filter(t => t.ID_Projeto === p.ID_Projeto && t.Status !== 'Cancelado');
        const valorPorTerc = tercsProj.map(t => {
          const oc = t.OC ? porOC[String(t.OC).trim()] : null;
          const valor = oc?.total || pBR(t.Valor_Contratado || t.Valor_Total || 0);
          return { t, valor };
        });
        const totalOC_contratado = valorPorTerc.reduce((s, x) => s + x.valor, 0);
        const totalOC_entregue = valorPorTerc.filter(x => x.t.Status === 'Entregue').reduce((s, x) => s + x.valor, 0);
        const totalOC_pendente = totalOC_contratado - totalOC_entregue;

        const budgetTerceiros = (dadosPlan.terceirizados || []).reduce((s, t) => s + pBR(t.custo || 0), 0);
        const horasEquipe = (dadosPlan.equipe || []).reduce((s, e) => s + parseFloat(e.horas || 0), 0);
        const custoEquipePlan = horasEquipe * CUSTO_HORA;
        const valorGlobalNum = pBR(p.Valor_Global || 0);
        const margemReal = valorGlobalNum > 0
          ? ((totalReceitas - totalDespesas - custoEquipePlan) / valorGlobalNum) * 100
          : null;

        const resumo = resumoFinanceiro(txs, valorGlobalNum);
        const alertas = alertasDoProjeto({ ccLigado: !!ccIdConfirmado, temPlano: !!plan, receitasLancadas: resumo.receitasLancadas, valorContrato: valorGlobalNum });

        // Nome do Centro de Custo pra exibição: nome real do cadastro OPP
        // quando o vínculo existe, senão o texto manual antigo (legado,
        // raramente preenchido), senão "—".
        const centroCustoNome = ccIdConfirmado
          ? (nomePorCCId[ccIdConfirmado] || p.Centro_Custo_OPP || `CC #${ccIdConfirmado}`)
          : (p.Centro_Custo_OPP || '—');

        return {
          id: p.ID_Projeto,
          nome: p.Nome,
          cliente: p.Cliente || '—',
          setor: p.Setor || '—',
          status: p.Status,
          centroCusto: centroCustoNome,
          ccVinculado: !!ccIdConfirmado,
          valorContrato: valorGlobalNum,
          statusPlanejamento: plan?.Status || null,
          resumo,
          alertas,
          financeiro: {
            receitas10: { total: totalReceitas, lista: receitas10.slice(0, 20).map(({_raw, ...t}) => t) },
            custosDiretos20: { total: totalCustosDiretos, lista: custosDiretos20.slice(0, 20).map(({_raw, ...t}) => t) },
            despesasOp30: { total: totalDespesasOp, lista: despesasOp30.slice(0, 20).map(({_raw, ...t}) => t) },
            totalDespesas,
            saldo,
            margemReal: margemReal !== null ? parseFloat(margemReal.toFixed(1)) : null,
          },
          ocs: {
            budget: budgetTerceiros,
            contratado: totalOC_contratado,
            entregue: totalOC_entregue,
            pendente: totalOC_pendente,
            percBudget: budgetTerceiros > 0 ? parseFloat(((totalOC_contratado / budgetTerceiros) * 100).toFixed(1)) : 0,
            lista: valorPorTerc.map(({ t, valor }) => ({
              fornecedor: t.Fornecedor,
              servico: t.Servico,
              valor,
              status: t.Status,
              statusClickUp: t.Status_ClickUp || '',
              etapaClickUp: t.Etapa_ClickUp || '',
              oc: t.OC || t.Nr_OC || '—',
            })),
          },
          semDados: !ccIdConfirmado || txs.length === 0,
        };
      })
      .filter(p => p.valorContrato > 0);

    // Stats globais
    const stats = {
      total: resultado.length,
      comDados: resultado.filter(r => !r.semDados).length,
      semDados: resultado.filter(r => r.semDados).length,
      totalReceitas: resultado.reduce((s, r) => s + r.financeiro.receitas10.total, 0),
      totalDespesas: resultado.reduce((s, r) => s + r.financeiro.totalDespesas, 0),
    };

    res.json({ projetos: resultado, stats, profissionaisUnicos: Object.values(nomePorCCId) });
  } catch (err) { next(err); }
});

// GET /api/opp/financeiro-cliente?idCliente=...&nome=... — busca lançamentos de um cliente no cache local
// Prioriza o ID do cliente no OPP (ID_Cliente_OPP), que é exato. Casar só por
// nome (texto) perde e mistura lançamentos (ex.: Itaú Unibanco: por ID achava
// 105 lançamentos, por nome só 1) — nome fica como fallback só pra quem ainda
// não tem o ID preenchido no cache local.
router.get('/financeiro-cliente', authMiddleware, authorize('Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro','Leitura-Comercial'), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
    const idCliente = String(req.query.idCliente || '').trim();
    const nome = (req.query.nome || '').toLowerCase().trim();
    if (!idCliente && !nome) return res.json({ receitas: [], despesas: [] });
    const rows = await db.readSheet('Financeiro_OPP');
    const match = idCliente
      ? (r => String(r.ID_Cliente_OPP || '') === idCliente)
      : (r => (r.Nome_Cliente || '').toLowerCase().includes(nome));
    const receitas = rows.filter(r => (r.Tipo || '').toLowerCase() === 'receita' && match(r));
    const despesas = rows.filter(r => (r.Tipo || '').toLowerCase() === 'despesa' && match(r));
    res.json({ receitas, despesas });
  } catch (err) { next(err); }
});

// POST /api/opp/sync — dispara sync manual de receitas/despesas do OPP
// ⚠️ Apenas Financeiro/Admin/Diretoria
router.post('/sync', async (req, res, next) => {
  try {
    if (!['Diretoria', 'Financeiro', 'Comercial', 'Coordenador'].includes(perfilCadastroDe(req.user))) {
      return res.status(403).json({ error: 'Sem permissão para sincronizar dados do OPP.' });
    }
    const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
    const [result] = await Promise.all([
      opp.syncReceitasDespesas(db),
      opp.syncOrdensCompra(db),
      opp.syncOrdensServico(db),
    ]);
    res.json({ ok: true, ...result, sincronizadoEm: new Date().toISOString() });
  } catch (err) {
    next(err);
  }
});

// GET /api/opp/debug-categoria — mostra categorias únicas já no banco + amostra bruta da API
router.get('/debug-categoria', authorize('Admin'), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');

    // 1. Categorias que já estão no banco sincronizado
    const rows = await db.readSheet('Financeiro_OPP');
    const categoriasUnicas = [...new Set(rows.map(r => r.Categoria).filter(Boolean))].sort();
    const exemplos = rows.filter(r => r.Categoria).slice(0, 10).map(r => ({
      Categoria: r.Categoria,
      Tipo: r.Tipo,
      Descricao: r.Descricao,
    }));

    // 2. Tenta buscar amostra bruta da API (para ver campos disponíveis)
    let camposBrutos = null;
    try {
      const axios = require('axios');
      const BASE_URL = process.env.OPP_BASE_URL;
      const headers = {
        'access-token': process.env.OPP_API_KEY || process.env.OPP_TOKEN,
        'secret-access-token': process.env.OPP_SECRET || process.env.OPP_API_SECRET,
        'cache-control': 'no-cache',
      };
      const hoje = new Date();
      const umAnoAtras = new Date(hoje); umAnoAtras.setFullYear(umAnoAtras.getFullYear() - 1);
      const fmt = d => d.toISOString().split('T')[0];
      const r = await axios.get(`${BASE_URL}/contas-pagar?limit=3&data_inicio=${fmt(umAnoAtras)}&data_fim=${fmt(hoje)}`, { headers });
      const items = Array.isArray(r.data?.data) ? r.data.data : (Array.isArray(r.data) ? r.data : []);
      camposBrutos = items.map(d => ({
        nome_conta: d.nome_conta,
        id_pedido: d.id_pedido,
        id_pedido_compra: d.id_pedido_compra,
        id_ordem_compra: d.id_ordem_compra,
        numero_pedido: d.numero_pedido,
        nr_pedido: d.nr_pedido,
        liquidado_pag: d.liquidado_pag,
        situacao: d.situacao,
        todos_campos: Object.keys(d),
      }));
    } catch (e) {
      camposBrutos = { erro: e.message };
    }

    res.json({
      totalNosBanco: rows.length,
      categoriasUnicas,
      exemplos,
      amostrabrutaAPI: camposBrutos,
    });
  } catch (err) { next(err); }
});

// GET /api/opp/debug-oc — inspeciona OrdensCompra_OPP e tenta buscar campos de pagamento da API
router.get('/debug-oc', authorize('Admin'), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
    const ocs = await db.readSheet('OrdensCompra_OPP');
    const situacoes = [...new Set(ocs.map(o => o.Situacao).filter(Boolean))];

    // Tenta buscar detalhe de uma OC da API para ver campos disponíveis
    let ocDetalheAPI = null;
    let contasPagarPorOC = null;
    const ocTeste = ocs.find(o => o.ID_OC && o.Situacao === 'Atendido') || ocs[0];
    if (ocTeste) {
      try {
        ocDetalheAPI = await opp.oppRequest('GET', `/ordens-compra/${ocTeste.ID_OC}`);
      } catch (e) { ocDetalheAPI = { erro: e.message }; }

      try {
        // Tenta contas-pagar filtrado por id_pedido
        const hoje = new Date().toISOString().split('T')[0];
        const umAnoAtras = new Date(); umAnoAtras.setFullYear(umAnoAtras.getFullYear() - 1);
        const inicio = umAnoAtras.toISOString().split('T')[0];
        const r1 = await opp.oppRequest('GET', `/contas-pagar?id_pedido=${ocTeste.ID_OC}&data_inicio=${inicio}&data_fim=${hoje}&limit=5`);
        contasPagarPorOC = { filtro: `id_pedido=${ocTeste.ID_OC}`, resultado: r1 };
      } catch (e) {
        try {
          // Fallback: tenta endpoint de itens da OC
          const r2 = await opp.oppRequest('GET', `/ordens-compra/${ocTeste.ID_OC}/pagamentos`);
          contasPagarPorOC = { filtro: 'endpoint /pagamentos', resultado: r2 };
        } catch (e2) {
          contasPagarPorOC = { erro: e.message, erroPagamentos: e2.message };
        }
      }
    }

    res.json({
      total: ocs.length,
      situacoesUnicas: situacoes,
      ocTeste: ocTeste ? { ID_OC: ocTeste.ID_OC, Situacao: ocTeste.Situacao } : null,
      ocDetalheAPI,
      contasPagarPorOC,
      amostra: ocs.slice(0, 10).map(o => ({ ID_OC: o.ID_OC, Nome_Fornecedor: o.Nome_Fornecedor, Valor_Total: o.Valor_Total, Situacao: o.Situacao })),
    });
  } catch (err) { next(err); }
});

// POST /api/opp/corrigir-medicoes — corrige valores de medição com decimal errado (×1000) no Dados_JSON + limpa OS incorretas
router.post('/corrigir-medicoes', authMiddleware, authorize('Admin'), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true'
      ? require('../services/postgresService')
      : require('../services/googleSheetsService');

    // Converte valor: se já for number JS usa direto; se string BR (25.020,00) converte
    const toNum = v => {
      if (typeof v === 'number') return v;
      return parseDinheiro(v);
    };

    const planejamentos = await db.readSheet('Planejamentos');

    const corrigidos = [];
    const erros = [];

    for (const plan of planejamentos) {
      let dados = {};
      try { dados = JSON.parse(plan.Dados_JSON || '{}'); } catch { continue; }

      const d = dados._baseline || dados;
      // valorContrato pode estar no _baseline ou no nível raiz do JSON
      const contrato = toNum(d.valorContrato) || toNum(dados.valorContrato) || toNum(plan.Valor_Contrato) || 0;
      if (contrato <= 0) continue;

      // Campos onde ficam as medições planejadas
      let meds = d.medicoesCronograma || d.medicoes || [];
      if (!Array.isArray(meds) || meds.length === 0) continue;

      let alterou = false;
      const detalhes = [];

      for (const mp of meds) {
        const campoValor = mp.valor !== undefined ? 'valor' : (mp.valorPlanejado !== undefined ? 'valorPlanejado' : null);
        if (!campoValor) continue;
        const v = toNum(mp[campoValor]);
        // Regra: valor < 1000, valor×1000 dentro do contrato (±15%) e contrato > 1000
        if (v > 0 && v < 1000 && (v * 1000) <= (contrato * 1.15)) {
          const novo = parseFloat((v * 1000).toFixed(2));
          detalhes.push({ de: v, para: novo });
          mp[campoValor] = novo;
          alterou = true;
        }
      }

      if (!alterou) continue;

      // Reconstrói o JSON com os valores corrigidos
      if (dados._baseline) dados._baseline = { ...dados._baseline, medicoesCronograma: d.medicoesCronograma, medicoes: d.medicoes };
      else { dados.medicoesCronograma = d.medicoesCronograma; dados.medicoes = d.medicoes; }

      try {
        await db.updateRowById('Planejamentos', 'ID', plan.ID, { ...plan, Dados_JSON: JSON.stringify(dados) });
        corrigidos.push({ projeto: plan.Nome_Projeto, contrato, medicoes: detalhes });
      } catch (e) {
        erros.push({ projeto: plan.Nome_Projeto, erro: e.message });
      }
    }

    // Limpa OS incorreta do projeto CORES VALE — busca por OS 95 em projetos que não são o ABATEDOURO
    const coresVale = planejamentos.find(p => {
      if ((p.Nr_OS_OPP || '') !== '95') return false;
      const nome = (p.Nome_Projeto || '').toUpperCase();
      return !nome.includes('ABATEDOURO');
    });
    let coresValeCorrigido = false;
    if (coresVale) {
      await db.updateRowById('Planejamentos', 'ID', coresVale.ID, { ...coresVale, Nr_OS_OPP: '' });
      coresValeCorrigido = true;
    }

    res.json({
      total_medicoes_corrigidas: corrigidos.length,
      cores_vale_os_removida: coresValeCorrigido,
      corrigidos,
      erros,
    });
  } catch (err) { next(err); }
});

// GET /api/opp/diagnostico-medicoes-1000x — lista (sem alterar nada) registros da
// tabela Medicoes (a mesma que alimenta a tela Medições & Faturamento) com suspeita
// de valor gravado ÷1000 (ex.: contrato R$ 64.500,00 com medição gravada como R$ 64,50).
// Diferente de /corrigir-medicoes acima, que só corrige o JSON de planejamento
// (Planejamentos.Dados_JSON) — este olha a tabela Medicoes de verdade.
router.get('/diagnostico-medicoes-1000x', authMiddleware, authorize('Admin'), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true'
      ? require('../services/postgresService')
      : require('../services/googleSheetsService');

    const pBR = (v) => {
      return parseDinheiro(v);
    };

    const [medicoes, planejamentos, projetos] = await Promise.all([
      db.readSheet('Medicoes'),
      db.readSheet('Planejamentos'),
      db.readSheet('Projetos_Contratos'),
    ]);

    const contratoPorProjeto = {};
    const nomePorProjeto = {};
    for (const p of projetos) {
      nomePorProjeto[p.ID_Projeto] = p.Nome;
      const v = pBR(p.Valor_Global || 0);
      if (v > 0) contratoPorProjeto[p.ID_Projeto] = v;
    }
    for (const plan of planejamentos) {
      if (!plan.ID_Projeto) continue;
      if (plan.Nome_Projeto) nomePorProjeto[plan.ID_Projeto] = plan.Nome_Projeto;
      let dados = {};
      try { dados = JSON.parse(plan.Dados_JSON || '{}'); } catch {}
      const d = dados._baseline || dados;
      const v = pBR(d.valorContrato || plan.Valor_Contrato || 0);
      if (v > 0) contratoPorProjeto[plan.ID_Projeto] = v; // planejamento tem prioridade
    }

    const candidatos = [];
    for (const m of medicoes) {
      const contrato = contratoPorProjeto[m.ID_Projeto];
      if (!contrato || contrato <= 1000) continue;
      const valorAtual = pBR(m.Valor);
      if (valorAtual > 0 && valorAtual < 1000 && (valorAtual * 1000) <= contrato * 1.15) {
        candidatos.push({
          ID_Medicao: m.ID_Medicao,
          ID_Projeto: m.ID_Projeto,
          nome: nomePorProjeto[m.ID_Projeto] || '(desconhecido)',
          etapa: m.Etapa,
          status: m.Status_Financeiro,
          valorAtual,
          valorSugerido: parseFloat((valorAtual * 1000).toFixed(2)),
          contrato,
        });
      }
    }

    res.json({ total: candidatos.length, candidatos });
  } catch (err) { next(err); }
});

// POST /api/opp/corrigir-medicoes-1000x — aplica a correção acima na tabela Medicoes.
// Usa a mesma regra já validada em /corrigir-medicoes (valor<1000 e valor×1000 dentro
// de 15% do contrato). Não mexe em Terceirizados nem em nenhum outro dado.
router.post('/corrigir-medicoes-1000x', authMiddleware, authorize('Admin'), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true'
      ? require('../services/postgresService')
      : require('../services/googleSheetsService');

    const pBR = (v) => {
      return parseDinheiro(v);
    };

    const [medicoes, planejamentos, projetos] = await Promise.all([
      db.readSheet('Medicoes'),
      db.readSheet('Planejamentos'),
      db.readSheet('Projetos_Contratos'),
    ]);

    const contratoPorProjeto = {};
    const nomePorProjeto = {};
    for (const p of projetos) {
      nomePorProjeto[p.ID_Projeto] = p.Nome;
      const v = pBR(p.Valor_Global || 0);
      if (v > 0) contratoPorProjeto[p.ID_Projeto] = v;
    }
    for (const plan of planejamentos) {
      if (!plan.ID_Projeto) continue;
      if (plan.Nome_Projeto) nomePorProjeto[plan.ID_Projeto] = plan.Nome_Projeto;
      let dados = {};
      try { dados = JSON.parse(plan.Dados_JSON || '{}'); } catch {}
      const d = dados._baseline || dados;
      const v = pBR(d.valorContrato || plan.Valor_Contrato || 0);
      if (v > 0) contratoPorProjeto[plan.ID_Projeto] = v;
    }

    const corrigidos = [];
    for (const m of medicoes) {
      const contrato = contratoPorProjeto[m.ID_Projeto];
      if (!contrato || contrato <= 1000) continue;
      const valorAtual = pBR(m.Valor);
      if (valorAtual > 0 && valorAtual < 1000 && (valorAtual * 1000) <= contrato * 1.15) {
        const valorCorrigido = parseFloat((valorAtual * 1000).toFixed(2));
        await db.updateRowById('Medicoes', 'ID_Medicao', m.ID_Medicao, { ...m, Valor: String(valorCorrigido) });
        corrigidos.push({
          ID_Medicao: m.ID_Medicao,
          nome: nomePorProjeto[m.ID_Projeto] || '(desconhecido)',
          etapa: m.Etapa,
          de: valorAtual,
          para: valorCorrigido,
        });
      }
    }

    res.json({ total_corrigidos: corrigidos.length, corrigidos });
  } catch (err) { next(err); }
});

// POST /api/opp/fix-especificos — corrige casos específicos que o algoritmo geral não captura
router.post('/fix-especificos', authMiddleware, authorize('Admin'), async (req, res, next) => {
  try {
    const db = process.env.USE_POSTGRES === 'true'
      ? require('../services/postgresService')
      : require('../services/googleSheetsService');

    const planejamentos = await db.readSheet('Planejamentos');
    const resultados = [];

    // Casos específicos: nome parcial → campo valor incorreto → valor correto
    const FIXES_MEDICAO = [
      { nomeParcial: 'MONTE CASTELO',  valorErrado: 41.18,  valorCerto: 41180  },
      { nomeParcial: 'MIRANTE DO CAMARÁ', valorErrado: 2.49,   valorCerto: 2490   },
      { nomeParcial: 'PORTICO DE ENTRADA', valorErrado: 52.2,   valorCerto: 52200  },
      { nomeParcial: 'PORTICO DE ENTRADA', valorErrado: 52.20,  valorCerto: 52200  },
    ];

    for (const fix of FIXES_MEDICAO) {
      const plan = planejamentos.find(p =>
        (p.Nome_Projeto || '').toUpperCase().includes(fix.nomeParcial.toUpperCase())
      );
      if (!plan) { resultados.push({ fix: fix.nomeParcial, erro: 'não encontrado' }); continue; }

      let dados = {};
      try { dados = JSON.parse(plan.Dados_JSON || '{}'); } catch { continue; }
      const d = dados._baseline || dados;
      const meds = d.medicoesCronograma || d.medicoes || [];

      let alterou = false;
      for (const mp of meds) {
        const campo = mp.valor !== undefined ? 'valor' : 'valorPlanejado';
        const v = typeof mp[campo] === 'number' ? mp[campo] : parseFloat(mp[campo] || 0);
        if (Math.abs(v - fix.valorErrado) < 0.001) {
          mp[campo] = fix.valorCerto;
          alterou = true;
        }
      }

      if (alterou) {
        await db.updateRowById('Planejamentos', 'ID', plan.ID, { ...plan, Dados_JSON: JSON.stringify(dados) });
        resultados.push({ fix: fix.nomeParcial, de: fix.valorErrado, para: fix.valorCerto });
      } else {
        resultados.push({ fix: fix.nomeParcial, info: 'valor não encontrado nas medições' });
      }
    }

    // Remove OS 95 do CORES VALE (LEVANTAMENTOS TOPOGRÁFICOS — não é ABATEDOURO)
    const coresVale = planejamentos.find(p =>
      (p.Nome_Projeto || '').toUpperCase().includes('LEVANTAMENTOS TOPOGRÁFICOS') &&
      (p.Nr_OS_OPP || '').trim() === '95'
    );
    if (coresVale) {
      await db.updateRowById('Planejamentos', 'ID', coresVale.ID, { ...coresVale, Nr_OS_OPP: '' });
      resultados.push({ fix: 'CORES VALE', acao: 'Nr_OS_OPP removida' });
    } else {
      resultados.push({ fix: 'CORES VALE', info: 'não encontrado ou já sem OS 95' });
    }

    res.json({ total: resultados.length, resultados });
  } catch (err) { next(err); }
});

// GET /api/opp/centros-custo — lista centros de custo do OPP
router.get('/centros-custo', async (req, res, next) => {
  try {
    const busca = (req.query.busca || '').toLowerCase().trim();
    // Mesmo endpoint usado com sucesso no planejamento.js
    const data = await opp.oppRequest('GET', '/centros-custo?limit=500');
    let lista = Array.isArray(data) ? data : (data?.data || []);
    console.log(`[OPP CC] ${lista.length} centros. Primeiro:`, JSON.stringify(lista[0]));
    lista = lista.map(c => ({
      id: c.id_centro_custos || c.id,
      nome: c.desc_centro_custos || c.nome || c.descricao || '',
    })).filter(c => c.nome);
    if (busca) lista = lista.filter(c => c.nome.toLowerCase().includes(busca));
    res.json(lista);
  } catch (err) {
    console.error('[OPP CC] Erro:', err.message);
    next(err);
  }
});

module.exports = router;

