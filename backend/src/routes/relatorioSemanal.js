const express = require('express');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const { authMiddleware } = require('../middleware/auth');
const { perfilCadastroDe } = require('../utils/perfis');
const { idsProjetosVisiveis, normaliza } = require('../utils/setorDoPO');
const { registrarAuditoria } = require('../middleware/audit');
const { montarRelatorio, dataFortaleza, ehProjetoDoPar, ehProjetoDeTeste } = require('../utils/relatorioSemanal');

// Grupos que o relatório da semana pode exportar (a tela escolhe quais entram no documento).
const GRUPOS = ['aprovacoes', 'medicoes', 'planejamentos', 'persistentes', 'cadastro'];
const FORMATOS = ['excel', 'pdf'];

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
    projetos = projetos.filter((p) => ehProjetoDoPar(p) && !ehProjetoDeTeste(p) && !/conclu|arquiv/i.test(p.Status || ''));
    // Marco que a sincronização não renova há mais de 2 dias (lista que saiu da sincronização) não vale: evita atraso fantasma.
    const limite = new Date(Date.now() - 2 * 86400000).toISOString();
    const sincronizadoEm = marcos.reduce((m, r) => (r.Atualizado_Em && r.Atualizado_Em > m ? r.Atualizado_Em : m), '') || null;
    const marcosValidos = marcos.filter((r) => r.Atualizado_Em && r.Atualizado_Em >= limite);
    res.json(montarRelatorio({ hoje: dataFortaleza(Date.now()), projetos, marcos: marcosValidos, planejamentos: plans, alertas, perfil: perfilCadastroDe(req.user), sincronizadoEm }));
  } catch (err) {
    next(err);
  }
});

// POST /api/relatorio-semanal/exportacao — a tela avisa quando alguém exporta: fica registrado quem, o quê (formato e grupos) e quando.
// A exportação em si sai no navegador; aqui só o registro (decisão do Beto, 05/12/2026).
router.post('/exportacao', async (req, res, next) => {
  try {
    if (!PERFIS.includes(perfilCadastroDe(req.user))) return res.status(403).json({ error: 'Seu perfil não tem o relatório semanal.' });
    const formato = String(req.body?.formato || '').toLowerCase();
    const grupos = Array.isArray(req.body?.grupos) ? [...new Set(req.body.grupos.map(String))] : [];
    if (!FORMATOS.includes(formato)) return res.status(400).json({ error: 'Formato inválido.' });
    if (!grupos.length || grupos.some((g) => !GRUPOS.includes(g))) return res.status(400).json({ error: 'Grupos inválidos.' });
    const setor = req.body?.setor ? String(req.body.setor).slice(0, 40) : '';
    await registrarAuditoria({ tabela: 'Relatorio_Semanal', acao: 'EXPORTAR', nomeRegistro: `${formato.toUpperCase()}: ${grupos.join(', ')}`, dadosDepois: { formato, grupos, setor: setor || 'todos' }, usuario: req.user });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
