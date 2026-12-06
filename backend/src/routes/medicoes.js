const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { parseDinheiro } = require('../utils/dinheiro');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const { authMiddleware, authorize } = require('../middleware/auth');
const { createAlert } = require('../services/alertService');
const { filtrarPorSetor, podeVerSetor, negarSeOutroSetor, idsProjetosVisiveis } = require('../utils/setorDoPO');
const { auditMiddleware, registrarRecusa } = require('../middleware/audit');

const router = express.Router();
router.use(authMiddleware);
const audit = auditMiddleware('Medicoes');

// Mesmo parser/formatador dual-formato usado em oppService.js/planejamento.js
// pros outros campos monetários — grava sempre em BR, lê os dois formatos.
const formatarBR = (v) => (Number(v) || 0).toFixed(2).replace('.', ',');
function pBR(v) {
  return parseDinheiro(v);
}

// GET /api/medicoes/oc/:oc — busca medição pelo campo O.C. (chave OPP)
router.get('/oc/:oc', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    const medicao = await db.findOne('Medicoes', (m) => m.OC === req.params.oc);
    if (!medicao) return res.status(404).json({ error: 'Medição com este O.C. não encontrada.' });
    const projMed = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === medicao.ID_Projeto);
    if (negarSeOutroSetor(req, res, projMed && projMed.Setor)) return;
    res.json(medicao);
  } catch (err) {
    next(err);
  }
});

// GET /api/medicoes?projeto=ID
//
// A lógica de cálculo (casamento O.S./NF com o OPP, status financeiro, etc.)
// foi extraída pra services/medicoesService.js, pra poder ser reaproveitada
// também pelo dashboard-financeiro.js no cálculo do "Recebido" por projeto
// — ver comentário no topo daquele arquivo. Extração 1:1, sem mudar nada do
// comportamento desta rota.
router.get('/', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    const { projeto, status } = req.query;
    const { calcularMedicoesComOPP } = require('../services/medicoesService');
    const resultado = await calcularMedicoesComOPP(db, { projeto, status });
    // PO só do seu setor (filtra uma cópia: o resultado fica em cache e é compartilhado)
    res.json(Array.isArray(resultado) ? filtrarPorSetor(req.user, resultado, (m) => m.setor) : resultado);
  } catch (err) {
    next(err);
  }
});


// GET /api/medicoes/recebido-opp — recebido do OPP por título, por projeto (o OPP é a fonte do recebido, decisão de 05/12/2026).
// Só leitura. PO só vê o setor dele. Se o OPP não responder, devolve 503 (não mostra zero como se nada tivesse sido pago).
router.get('/recebido-opp', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    const { recebidoOPPPorProjeto } = require('../services/medicoesService');
    let projetos;
    try { projetos = await recebidoOPPPorProjeto(db); }
    catch (e) { console.error('[Medicoes] recebido-opp: OPP indisponível:', e.message); return res.status(503).json({ error: 'Não foi possível ler o Contas a Receber do OPP agora. Tente de novo em instantes.' }); }
    const visiveis = filtrarPorSetor(req.user, projetos, (p) => p.setor);
    res.json({
      projetos: visiveis,
      total: ['totalPago', 'totalAberto', 'totalVencido'].reduce((t, k) => ({ ...t, [k]: Math.round(visiveis.reduce((n, p) => n + p[k], 0) * 100) / 100 }), {}),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/medicoes/projeto/:id/fisico-financeiro — as medições do financeiro batem com as tarefas de Medição do planejamento físico (ClickUp)?
// Só lê e avisa (regra do Beto, 02/12/2026): nada é gravado e nada trava. PO só vê projeto do seu setor.
router.get('/projeto/:id/fisico-financeiro', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    const proj = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === req.params.id);
    if (!proj) return res.status(404).json({ error: 'Projeto não encontrado.' });
    if (negarSeOutroSetor(req, res, proj.Setor)) return;
    const { getTasks } = require('../services/clickupService');
    const { verificarMedicoesDoProjeto } = require('../services/fisicoFinanceiroService');
    res.json(await verificarMedicoesDoProjeto({ db, lerTarefas: getTasks, idProjeto: req.params.id }));
  } catch (err) {
    next(err);
  }
});

// GET /api/medicoes/projeto/:id/trazer-do-fisico/previa — o que o botão faria, sem gravar nada.
router.get('/projeto/:id/trazer-do-fisico/previa', authMiddleware, authorize('Financeiro'), async (req, res, next) => {
  try {
    const proj = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === req.params.id);
    if (!proj) return res.status(404).json({ error: 'Projeto não encontrado.' });
    const { getTasks } = require('../services/clickupService');
    const M = require('../services/fisicoFinanceiroMedicoes');
    res.json({ gravado: false, ...M.resumo(await M.planejarTrazerMedicoes({ db, lerTarefas: getTasks, idProjeto: req.params.id })) });
  } catch (err) {
    next(err);
  }
});

// POST /api/medicoes/projeto/:id/trazer-do-fisico — traz as tarefas de Medição do ClickUp para o financeiro (regra do Beto, 02/12/2026).
// Só grava com { confirmar: true }; a prévia é o GET /projeto/:id/trazer-do-fisico/previa (que não passa pela auditoria).
// Só LIGA: põe o ID da tarefa do ClickUp na medição existente de mesma Etapa. Não cria medição (valor zerado tiraria a prévia do cronograma)
// e nunca altera valor, NF ou data nem apaga.
router.post('/projeto/:id/trazer-do-fisico', authMiddleware, registrarRecusa('Medicoes'), authorize('Financeiro'), audit, async (req, res, next) => {
  try {
    const proj = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === req.params.id);
    if (!proj) return res.status(404).json({ error: 'Projeto não encontrado.' });
    const { getTasks } = require('../services/clickupService');
    const M = require('../services/fisicoFinanceiroMedicoes');
    const plano = await M.planejarTrazerMedicoes({ db, lerTarefas: getTasks, idProjeto: req.params.id });
    if (!(req.body && req.body.confirmar === true)) return res.status(400).json({ error: 'Confirme para gravar. A prévia está em /trazer-do-fisico/previa.' });
    const r = await M.aplicarTrazerMedicoes({ db, plano });
    require('../services/medicoesService').invalidarCache();
    res.json({ gravado: true, ...r, ...M.resumo(plano) });
  } catch (err) {
    next(err);
  }
});

// POST /api/medicoes — cria medição
// Escrita fechada em 30/11/2026: a tela de Medições não edita mais (a edição à mão criava uma terceira versão da verdade).
// Só Admin (que inclui o Financeiro e a Diretoria logados como Admin) mantém acesso, para correções pontuais.
router.post('/', authMiddleware, registrarRecusa('Medicoes'), authorize('Financeiro'), audit, async (req, res, next) => {
  try {
    const { idProjeto, etapa, percentual, valor, dataPrevisao, idTarefaClickUp, observacao } = req.body;

    if (!idProjeto || !etapa) {
      return res.status(400).json({ error: 'Projeto e etapa são obrigatórios.' });
    }

    const medicao = {
      ID_Medicao: uuidv4(),
      ID_Projeto: idProjeto,
      Etapa: etapa,
      Percentual: String(percentual || 0),
      Valor: formatarBR(valor),
      Data_Previsao: dataPrevisao || '',
      Data_Realizacao: '',
      Status_Fisico: 'Pendente',
      Status_Financeiro: 'Pendente',
      ID_Tarefa_ClickUp: idTarefaClickUp || '',
      Nr_NF: '',
      Data_Emissao_NF: '',
      Data_Vencimento: '',
      Data_Recebimento: '',
      OC: req.body.oc || '',  // Ordem de Compra — chave de vínculo com OPP
      Nr_OS_OPP: req.body.nrOsOpp || '',
      Observacao: observacao || '',
    };

    await db.insertRow('Medicoes', medicao);
    require('../services/medicoesService').invalidarCache();
    res.status(201).json(medicao);
  } catch (err) {
    next(err);
  }
});

// PUT /api/medicoes/:id — atualiza medição (NF, datas, status)
router.put('/:id', authMiddleware, registrarRecusa('Medicoes'), authorize('Financeiro'), audit, async (req, res, next) => {
  try {
    const medicao = await db.findOne('Medicoes', (m) => m.ID_Medicao === req.params.id);
    if (!medicao) return res.status(404).json({ error: 'Medição não encontrada.' });

    const updated = { ...medicao, ...req.body, ID_Medicao: medicao.ID_Medicao };

    // Normaliza valor monetário se vier na edição — mesma lógica do POST acima.
    if (req.body.Valor !== undefined && req.body.Valor !== null && req.body.Valor !== '') {
      updated.Valor = formatarBR(pBR(req.body.Valor));
    }

    // Quando NF é emitida, registra data automática
    if (req.body.nrNF && !medicao.Nr_NF) {
      updated.Nr_NF = req.body.nrNF;
      updated.Data_Emissao_NF = req.body.dataEmissaoNF || new Date().toISOString().split('T')[0];
      updated.Status_Financeiro = 'Faturado';
    }

    // Quando recebimento é registrado
    if (req.body.dataRecebimento) {
      updated.Data_Recebimento = req.body.dataRecebimento;
      updated.Status_Financeiro = 'Recebido';

      // Cancela alertas relacionados a esta medição
      const alertas = await db.findRows('Alertas', (a) =>
        a.ID_Projeto === medicao.ID_Projeto &&
        a.Mensagem?.includes(medicao.Etapa) &&
        a.Status?.toLowerCase() === 'ativo'
      );
      for (const alerta of alertas) {
        await db.updateRowById('Alertas', 'ID', alerta.ID, { ...alerta, Status: 'resolvido' });
      }
    }

    await db.updateRowById('Medicoes', 'ID_Medicao', req.params.id, updated);
    require('../services/medicoesService').invalidarCache();
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// GET /api/medicoes/previsao/recebiveis — previsão de recebimentos por mês
router.get('/previsao/recebiveis', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    const medicoes = await db.readSheet('Medicoes');
    const projects = await db.readSheet('Projetos_Contratos');
    const projectMap = {};
    for (const p of projects) { projectMap[p.ID_Projeto] = p.Nome; }

    const idsVis = idsProjetosVisiveis(req.user, projects);
    const pendentes = medicoes.filter((m) => m.Status_Financeiro !== 'Recebido' && m.Data_Previsao && (!idsVis || idsVis.has(m.ID_Projeto)));

    // Agrupa por mês
    const porMes = {};
    for (const m of pendentes) {
      const mes = m.Data_Previsao.slice(0, 7); // YYYY-MM
      if (!porMes[mes]) porMes[mes] = { mes, valor: 0, medicoes: [] };
      porMes[mes].valor += pBR(m.Valor || 0);
      porMes[mes].medicoes.push({ ...m, nomeProjeto: projectMap[m.ID_Projeto] || '' });
    }

    const resultado = Object.values(porMes).sort((a, b) => a.mes.localeCompare(b.mes));
    res.json(resultado);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
