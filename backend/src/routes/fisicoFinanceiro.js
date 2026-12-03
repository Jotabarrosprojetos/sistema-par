const express = require('express');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const { authMiddleware, authorize } = require('../middleware/auth');
const { negarSeOutroSetor } = require('../utils/setorDoPO');
const F = require('../utils/fisicoFinanceiro');

// Planejamento físico (ClickUp) x plano financeiro do Par. Rotas só de leitura: nada é gravado e nada trava (regra do Beto, 02/12/2026).
const router = express.Router();
router.use(authMiddleware);
const PERFIS = ['PO', 'Comercial', 'Financeiro', 'Coordenador', 'Diretoria', 'Leitura-Financeiro'];

// O projeto precisa existir e, para o PO, ser do setor dele (negarSeOutroSetor responde 404).
async function projetoLiberado(req, res) {
  const proj = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === req.params.idProjeto);
  if (!proj) { res.status(404).json({ error: 'Projeto não encontrado.' }); return null; }
  if (negarSeOutroSetor(req, res, proj.Setor)) return null;
  return proj;
}

// GET /api/fisico-financeiro/:idProjeto/terceirizacoes — terceirizações do físico, para o PO ligar cada terceirizado planejado à sua tarefa
router.get('/:idProjeto/terceirizacoes', authorize(...PERFIS), async (req, res, next) => {
  try {
    if (!(await projetoLiberado(req, res))) return;
    const { getTasks } = require('../services/clickupService');
    const { tarefasDoFisico } = require('../services/fisicoFinanceiroTerceirizados');
    res.json(await tarefasDoFisico({ db, lerTarefas: getTasks, idProjeto: req.params.idProjeto, tipo: F.TIPO_TERCEIRIZACAO }));
  } catch (err) { next(err); }
});

// GET /api/fisico-financeiro/:idProjeto/terceirizados — o plano financeiro bate com as terceirizações do físico?
router.get('/:idProjeto/terceirizados', authorize(...PERFIS), async (req, res, next) => {
  try {
    if (!(await projetoLiberado(req, res))) return;
    const { getTasks } = require('../services/clickupService');
    const { verificarTerceirizadosDoProjeto } = require('../services/fisicoFinanceiroTerceirizados');
    res.json(await verificarTerceirizadosDoProjeto({ db, lerTarefas: getTasks, idProjeto: req.params.idProjeto }));
  } catch (err) { next(err); }
});

// GET /api/fisico-financeiro/:idProjeto/medicoes-do-fisico — tarefas de Medição do físico, para o PO ligar cada etapa do cronograma à sua tarefa
router.get('/:idProjeto/medicoes-do-fisico', authorize(...PERFIS), async (req, res, next) => {
  try {
    if (!(await projetoLiberado(req, res))) return;
    const { getTasks } = require('../services/clickupService');
    const { tarefasDoFisico } = require('../services/fisicoFinanceiroTerceirizados');
    res.json(await tarefasDoFisico({ db, lerTarefas: getTasks, idProjeto: req.params.idProjeto, tipo: F.TIPO_MEDICAO }));
  } catch (err) { next(err); }
});

// GET /api/fisico-financeiro/:idProjeto/medicoes — o cronograma de medições do plano bate com as tarefas de Medição do físico?
router.get('/:idProjeto/medicoes', authorize(...PERFIS), async (req, res, next) => {
  try {
    if (!(await projetoLiberado(req, res))) return;
    const { getTasks } = require('../services/clickupService');
    const { verificarMedicoesDoPlano } = require('../services/fisicoFinanceiroTerceirizados');
    res.json(await verificarMedicoesDoPlano({ db, lerTarefas: getTasks, idProjeto: req.params.idProjeto }));
  } catch (err) { next(err); }
});

// Listas do comercial (pasta Terceirizados do espaço Gestão): Solicitação, Contratação, Execução & Pagamento. Podem ser trocadas por COMERCIAL_LISTAS_CLICKUP (ids separados por vírgula).
const LISTAS_COMERCIAL = () => (process.env.COMERCIAL_LISTAS_CLICKUP || '901326882504,901326882570,901326882592').split(',').map((x) => x.trim()).filter(Boolean);

// GET /api/fisico-financeiro/comercial — tarefas comerciais de terceirizado sem terceirização do físico ligada (só lê; vale para todos os projetos, por isso sem PO)
router.get('/comercial', authorize('Comercial', 'Financeiro', 'Coordenador', 'Diretoria', 'Leitura-Financeiro'), async (req, res, next) => {
  try {
    const { getTasks } = require('../services/clickupService');
    const { tarefaSimples } = require('../services/fisicoFinanceiroService');
    const comerciais = [];
    for (const id of LISTAS_COMERCIAL()) comerciais.push(...(await getTasks(id)).map(tarefaSimples));
    // A terceirização do físico é vista pelo lado do comercial: a tarefa ligada de cada comercial já diz com quem ela casa.
    const idsLigados = new Set(comerciais.flatMap((t) => t.ligadas));
    const r = F.compararComercialComFisico({ comerciais });
    res.json({ lidas: comerciais.length, semFisicaLigada: r.comercialSemFisica.map((t) => ({ id: t.id, nome: t.nome, status: t.status })), ligadasAoFisico: idsLigados.size });
  } catch (err) { next(err); }
});

module.exports = router;
