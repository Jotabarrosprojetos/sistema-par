const express = require('express');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const { authMiddleware } = require('../middleware/auth');
const { perfilCadastroDe } = require('../utils/perfis');
const { idsProjetosVisiveis } = require('../utils/setorDoPO');
const { naCentral, avisoFinanceiro } = require('../utils/alertasCentral');
const { registrarAuditoria } = require('../middleware/audit');
const { setorPeloNome } = require('../utils/planosDaCarteira');

// Limpar = visto = a pessoa viu e marcou; some só para ela (decisão do Beto, 05/12/2026).
const limpadoPor = (alerta, userId) => (alerta.Visto_Por ? String(alerta.Visto_Por).split(',') : []).includes(userId);

async function limparParaUsuario(alerta, user) {
  if (limpadoPor(alerta, user.id)) return false;
  const ids = alerta.Visto_Por ? String(alerta.Visto_Por).split(',').filter(Boolean) : [];
  ids.push(user.id);
  let registro = [];
  try { registro = alerta.Visto_Registro ? JSON.parse(alerta.Visto_Registro) : []; } catch { registro = []; }
  registro.push({ id: user.id, nome: user.nome || '', email: user.email || '', em: new Date().toISOString() });
  // Só as duas colunas: gravar a linha inteira sobrescreveria uma resolução do motor ou o limpar de outra pessoa.
  await db.updateRowById('Alertas', 'ID', alerta.ID, { Visto_Por: ids.join(','), Visto_Registro: JSON.stringify(registro) });
  return true;
}


// Para quem é o aviso: com Usuario_Destino, só essas pessoas (Beto, 14/12/2026); sem, pelo perfil (a Diretoria vê todos).
function ehParaMim(a, user, perfil) {
  const ids = String(a.Usuario_Destino || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (ids.length) return ids.includes(String(user.id));
  if (perfil === 'Diretoria') return true;
  return (a.Setor_Destino?.split(',') || []).some((s) => s.trim() === perfil || s.trim() === 'Todos');
}

const router = express.Router();
router.use(authMiddleware);

// GET /api/alertas — lista alertas para o usuário atual
router.get('/', async (req, res, next) => {
  try {
    const { status, nivel } = req.query;
    // `todos=1` traz também higiene de cadastro e informativos (vão para o relatório semanal e a Auditoria do setor).
    const incluirTodos = req.query.todos === '1';
    // `limit` (1 a 500) e `offset` valiam só no papel: o Dashboard pedia 20 e recebia todos os alertas ativos.
    const limite = Math.min(Math.max(parseInt(req.query.limit, 10) || 0, 0), 500);
    const deslocamento = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    let alertas = await db.readSheet('Alertas');

    // Filtra por perfil do usuário
    const perfil = perfilCadastroDe(req.user);
    alertas = alertas.filter((a) => ehParaMim(a, req.user, perfil));

    // `grupo=financeiro`: só os avisos financeiros que não são etapa (embaixo do botão "Financeiro" do topo, 16/12/2026).
    if (req.query.grupo === 'financeiro') alertas = alertas.filter(avisoFinanceiro);
    else if (!incluirTodos) alertas = alertas.filter((a) => naCentral(a, perfil));
    if (req.query.limpados !== '1') alertas = alertas.filter((a) => !limpadoPor(a, req.user.id));
    if (status) alertas = alertas.filter((a) => a.Status?.toLowerCase() === status.toLowerCase());
    else alertas = alertas.filter((a) => a.Status?.toLowerCase() === 'ativo');
    if (nivel) alertas = alertas.filter((a) => a.Nivel === nivel);

    // Enriquece com nome do projeto
    const projects = await db.readSheet('Projetos_Contratos');
    const idsVis = idsProjetosVisiveis(req.user, projects); // PO: só alertas de projeto do seu setor
    if (idsVis) alertas = alertas.filter((a) => idsVis.has(a.ID_Projeto));
    const map = {};
    const setorMap = {}; // setor de produção do projeto (Arquitetura, Infraestrutura, Saneamento): pela sigla do nome, que é o sinal confiável do Par; o campo Setor é a reserva
    for (const p of projects) { map[p.ID_Projeto] = p.Nome; setorMap[p.ID_Projeto] = setorPeloNome(p.Nome) || String(p.Setor || '').trim(); }

    const enriched = alertas.map((a) => ({ ...a, nomeProjeto: map[a.ID_Projeto] || '', setorProjeto: setorMap[a.ID_Projeto] || '' }));
    const sorted = enriched.sort((a, b) => new Date(b.Data_Geracao) - new Date(a.Data_Geracao));

    res.set('X-Total-Count', String(sorted.length));
    res.json(limite ? sorted.slice(deslocamento, deslocamento + limite) : sorted);
  } catch (err) {
    next(err);
  }
});

// PUT /api/alertas/:id/limpar — a pessoa viu e limpou: some só para ela e fica registrado quem e quando.
// /visto e /resolver continuam respondendo (telas antigas em cache) e fazem o mesmo.
async function limparUm(req, res, next) {
  try {
    const alerta = await db.findOne('Alertas', (a) => a.ID === req.params.id);
    if (!alerta) return res.status(404).json({ error: 'Alerta não encontrado.' });
    const novo = await limparParaUsuario(alerta, req.user);
    if (novo) await registrarAuditoria({ tabela: 'Alertas', acao: 'LIMPAR', idRegistro: alerta.ID, nomeRegistro: alerta.Tipo_Alerta, dadosDepois: { projeto: alerta.ID_Projeto, mensagem: alerta.Mensagem }, usuario: req.user });
    res.json({ message: 'Alerta limpado.' });
  } catch (err) {
    next(err);
  }
}
router.put('/:id/limpar', limparUm);
router.put('/:id/visto', limparUm);
router.put('/:id/resolver', limparUm);

// GET /api/alertas/count — contagem de alertas não vistos por perfil
router.get('/count', async (req, res, next) => {
  try {
    const alertas = await db.readSheet('Alertas');
    const perfil = perfilCadastroDe(req.user);
    const idsVis = idsProjetosVisiveis(req.user, await db.readSheet('Projetos_Contratos'));

    const relevantes = alertas.filter((a) => {
      if (a.Status?.toLowerCase() !== 'ativo') return false;
      if (req.query.grupo === 'financeiro') { if (!avisoFinanceiro(a)) return false; }
      else if (req.query.todos !== '1' && !naCentral(a, perfil)) return false;
      if (limpadoPor(a, req.user.id)) return false;
      if (idsVis && !idsVis.has(a.ID_Projeto)) return false;
      return ehParaMim(a, req.user, perfil);
    });

    const naoVistos = relevantes.filter((a) => {
      const vistos = a.Visto_Por?.split(',') || [];
      return !vistos.includes(req.user.id);
    });

    res.json({ total: relevantes.length, naoVistos: naoVistos.length, criticos: relevantes.filter((a) => a.Nivel === 'error').length });
  } catch (err) {
    next(err);
  }
});

// POST /api/alertas/limpar — limpa para quem pediu tudo o que a central mostra a ele. Não resolve o problema,
// não apaga nada e não reprocessa: cada pessoa limpa só a própria lista.
router.post('/limpar', async (req, res, next) => {
  try {
    const perfil = perfilCadastroDe(req.user);
    const projects = await db.readSheet('Projetos_Contratos');
    const idsVis = idsProjetosVisiveis(req.user, projects);
    const todos = await db.readSheet('Alertas');
    const meus = todos.filter((a) => {
      if (a.Status?.toLowerCase() !== 'ativo') return false;
      if (!naCentral(a, perfil) || limpadoPor(a, req.user.id)) return false;
      if (idsVis && !idsVis.has(a.ID_Projeto)) return false;
      return ehParaMim(a, req.user, perfil);
    });
    // No máximo 500 por pedido (um UPDATE por alerta); quem tem mais clica de novo.
    const lote = meus.slice(0, 500);
    let limpados = 0;
    for (const a of lote) { if (await limparParaUsuario(a, req.user)) limpados++; }
    if (limpados) await registrarAuditoria({ tabela: 'Alertas', acao: 'LIMPAR_TUDO', nomeRegistro: `${limpados} alertas`, usuario: req.user });
    res.json({ limpados, restantes: meus.length - lote.length });
  } catch (err) {
    next(err);
  }
});

// POST /api/alertas/zerar-corte { confirmar: true } — nova linha de corte (Beto, 08/12/2026): só a Diretoria; encerra TODOS os alertas
// ativos de uma vez (Status = Resolvido, nada é apagado, fica na Auditoria). Não reprocessa: no próximo ciclo do motor (dia útil, 08h)
// nasce de novo só o que continuar errado. Não mexe nos alertas ignorados ("Ignorar 30d"), que seguem suprimidos.
router.post('/zerar-corte', async (req, res, next) => {
  try {
    if (perfilCadastroDe(req.user) !== 'Diretoria') return res.status(403).json({ error: 'Só a Diretoria zera os alertas.' });
    if (!req.body || req.body.confirmar !== true) return res.status(400).json({ error: 'Confirme o corte (confirmar: true).' });
    const todos = await db.readSheet('Alertas');
    const ativos = todos.filter((a) => String(a.Status || '').toLowerCase() === 'ativo');
    const ids = new Set(ativos.map((a) => a.ID));
    if (ids.size) await db.updateManyRowsWhere('Alertas', (a) => ids.has(a.ID), { Status: 'Resolvido' });
    await registrarAuditoria({ tabela: 'Alertas', acao: 'ZERAR_CORTE', nomeRegistro: `${ids.size} alertas encerrados`, usuario: req.user });
    res.json({ encerrados: ids.size });
  } catch (err) { next(err); }
});

module.exports = router;
module.exports.ehParaMim = ehParaMim; // exportado para teste
