const express = require('express');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const { authMiddleware } = require('../middleware/auth');
const { perfilCadastroDe } = require('../utils/perfis');
const { idsProjetosVisiveis, normaliza } = require('../utils/setorDoPO');
const { registrarAuditoria } = require('../middleware/audit');
const { montarRetrato, indicadoresDe } = require('../utils/retratoDiario');
const { montarEvolucao } = require('../utils/evolucao');
const { segundasRecentes } = require('../utils/retratoPassado');
const { montarRelatorio, dataFortaleza, ehProjetoDoPar, ehProjetoDeTeste } = require('../utils/relatorioSemanal');

// Grupos que o relatório da semana pode exportar (a tela escolhe quais entram no documento).
const GRUPOS = ['aprovacoes', 'medicoes', 'planejamentos', 'persistentes', 'cadastro', 'execucao'];
const FORMATOS = ['excel', 'pdf'];

const router = express.Router();
router.use(authMiddleware);

// Quem lê o relatório semanal: perfis de negócio. O Admin de TI não (sem uso de negócio, decisão de 01/12/2026).
const PERFIS = ['PO', 'Coordenador', 'Diretoria', 'Financeiro', 'Comercial', 'Leitura-Financeiro', 'Leitura-Comercial'];

// Total de tarefas abertas por setor na última foto diária (só há esse número na sincronização). Sem foto ainda: vazio.
async function ultimoDenominador() {
  try {
    const controle = (await db.readSheet('Retrato_Controle')).filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.Data || '')).map((c) => c.Data).sort();
    const data = controle[controle.length - 1];
    if (!data) return { denominadores: {}, denominadoresEm: null };
    const linhas = db.readWhereData ? await db.readWhereData('Retrato_Dia', data) : (await db.readSheet('Retrato_Dia')).filter((r) => r.Data === data);
    const denominadores = {};
    for (const r of linhas) if (r.Bloco === 'tarefas' && r.Medida === 'abertas_sem_backlog') denominadores[r.Setor] = Number(r.Valor) || 0;
    return { denominadores, denominadoresEm: data };
  } catch {
    return { denominadores: {}, denominadoresEm: null };
  }
}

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
    const hoje = dataFortaleza(Date.now());
    const relatorio = montarRelatorio({ hoje, projetos, marcos: marcosValidos, planejamentos: plans, alertas, perfil: perfilCadastroDe(req.user), sincronizadoEm });
    // Indicadores em percentual (metas do Beto): mesmos números do retrato diário. O total de tarefas abertas vem da última foto.
    const { denominadores, denominadoresEm } = await ultimoDenominador();
    const { diaRows } = montarRetrato({ hoje, projetos, marcos: marcosValidos, planejamentos: plans, alertas });
    res.json({ ...relatorio, indicadores: indicadoresDe(diaRows, denominadores), denominadoresEm });
  } catch (err) {
    next(err);
  }
});

// Foto de um dia, lida por data. As de dias passados não mudam: ficam em memória por 6 horas (poupa leitura no Neon).
const cacheFotos = new Map();
async function fotoDoDia(data, hoje) {
  const guardada = cacheFotos.get(data);
  if (guardada && Date.now() - guardada.em < 6 * 3600000) return guardada.foto;
  const ler = async (t) => (db.readWhereData ? db.readWhereData(t, data) : (await db.readSheet(t)).filter((r) => r.Data === data));
  const [dia, marcos] = await Promise.all([ler('Retrato_Dia'), ler('Retrato_Marco')]);
  const foto = { data, dia, marcos };
  if (data < hoje && (dia.length || marcos.length)) cacheFotos.set(data, { foto, em: Date.now() });
  return foto;
}

// GET /api/relatorio-semanal/evolucao[?semanas=8&setor=Arquitetura] — a foto de cada segunda de manhã (e a mais recente),
// com percentuais, resolvidas/novas/adiadas, idade das atrasadas e o que mudou. O PO só recebe o setor dele.
router.get('/evolucao', async (req, res, next) => {
  try {
    if (!PERFIS.includes(perfilCadastroDe(req.user))) return res.status(403).json({ error: 'Seu perfil não tem o relatório semanal.' });
    const semanas = Math.min(Math.max(parseInt(req.query.semanas, 10) || 8, 1), 12);
    const projetosTodos = await db.readSheet('Projetos_Contratos');
    const ids = idsProjetosVisiveis(req.user, projetosTodos);
    let visiveis = ids ? projetosTodos.filter((p) => ids.has(p.ID_Projeto)) : projetosTodos;
    if (req.query.setor) visiveis = visiveis.filter((p) => normaliza(p.Setor) === normaliza(req.query.setor));
    const setores = (ids || req.query.setor) ? new Set(visiveis.map((p) => p.Setor || 'Sem setor')) : null;
    const nomes = Object.fromEntries(projetosTodos.map((p) => [p.ID_Projeto, p.Nome]));
    const hoje = dataFortaleza(Date.now());
    const controle = (await db.readSheet('Retrato_Controle')).map((c) => c.Data).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d || ''));
    const maisRecente = controle.sort()[controle.length - 1];
    // As segundas reconstruídas não ficam no controle: lê todas e descarta as que vieram vazias.
    const datas = new Set(segundasRecentes(hoje, semanas));
    if (maisRecente) datas.add(maisRecente);
    const fotos = [];
    for (const data of [...datas].sort()) {
      const foto = await fotoDoDia(data, hoje);
      if (foto.dia.length || foto.marcos.length) fotos.push(foto);
    }
    res.json({ ...montarEvolucao({ fotos, setores, nomeDoProjeto: (id) => nomes[id] || '' }), semanasPedidas: semanas, hoje });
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
