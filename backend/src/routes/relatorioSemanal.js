const express = require('express');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const { authMiddleware } = require('../middleware/auth');
const { perfilCadastroDe } = require('../utils/perfis');
const { idsProjetosVisiveis, normaliza } = require('../utils/setorDoPO');
const { montarRelatorio, dataFortaleza } = require('../utils/relatorioSemanal');

const router = express.Router();
router.use(authMiddleware);

// Quem lê o relatório semanal: perfis de negócio. O Admin de TI não (sem uso de negócio, decisão de 01/12/2026).
const PERFIS = ['PO', 'Coordenador', 'Diretoria', 'Financeiro', 'Comercial', 'Leitura-Financeiro', 'Leitura-Comercial'];

// GET /api/relatorio-semanal[?setor=Arquitetura] — o PO só recebe o setor dele; os demais veem todos (ou filtram por setor).
router.get('/', async (req, res, next) => {
  try {
    if (!PERFIS.includes(perfilCadastroDe(req.user))) return res.status(403).json({ error: 'Seu perfil não tem o relatório semanal.' });
    const [projetosTodos, marcos, plans, alertas] = await Promise.all([
      db.readSheet('Projetos_Contratos'), db.readSheet('Tarefas_Marco'), db.readSheet('Planejamentos'), db.readSheet('Alertas'),
    ]);
    const ids = idsProjetosVisiveis(req.user, projetosTodos);
    let projetos = ids ? projetosTodos.filter((p) => ids.has(p.ID_Projeto)) : projetosTodos;
    if (req.query.setor) projetos = projetos.filter((p) => normaliza(p.Setor) === normaliza(req.query.setor));
    // Projeto concluído ou arquivado não entra (mesma regra do filtro de 03/12).
    projetos = projetos.filter((p) => !/conclu|arquiv/i.test(p.Status || ''));
    res.json(montarRelatorio({ hoje: dataFortaleza(Date.now()), projetos, marcos, planejamentos: plans, alertas }));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
