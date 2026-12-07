/**
 * Vínculo por parcela (bloco 1.2, desenho aprovado pelo Beto em 06/12/2026): liga a parcela (medição) ao título do OPP pelo código do título.
 * Atrás da chave VINCULO_PARCELA=true (desligada por padrão): ligar só depois do revisor e do "pode" do Beto.
 * Quem confirma e desfaz: Financeiro e Diretoria. Leitura: perfis financeiros; PO só do setor dele. Nada é escrito no OPP nem no ClickUp.
 */
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = process.env.USE_POSTGRES === 'true'
  ? require('../services/postgresService')
  : require('../services/googleSheetsService');
const { authMiddleware, authorize, PERFIS } = require('../middleware/auth');
const { perfilCadastroDe } = require('../utils/perfis');
const { filtrarPorSetor, negarSeOutroSetor } = require('../utils/setorDoPO');
const { registrarAuditoria } = require('../middleware/audit');
const { planoAprovadoMaisRecente } = require('../services/fisicoFinanceiroTerceirizados');
const { calcularMedicoesComOPP } = require('../services/medicoesService');
const oppLeitura = require('../services/oppLeitura');
const V = require('../utils/vinculoParcela');

const router = express.Router();
router.use(authMiddleware);
const auditar = (req, acao, antes, depois) => registrarAuditoria({ tabela: 'Vinculo_Parcela', acao, idRegistro: depois.ID, nomeRegistro: depois.ID_Medicao, dadosAntes: antes, dadosDepois: depois, usuario: req.user });

router.use((req, res, next) => {
  if (process.env.VINCULO_PARCELA === 'true') return next();
  res.status(404).json({ error: 'O vínculo por parcela ainda não foi ligado.', codigo: 'DESLIGADO' });
});

const PERFIS_CONFIRMA = ['Financeiro', 'Diretoria'];
const quem = (req) => req.user?.nome || req.user?.email || String(req.user?.id || '');

/** Parcelas de um projeto como o motor de medições as monta hoje (plan_<projeto>_<idx> do plano aprovado, ou O.S. reais). */
async function parcelasDoProjeto(idProjeto) {
  const linhas = await calcularMedicoesComOPP(db, { projeto: idProjeto });
  return (linhas || []).filter((m) => m.ID_Projeto === idProjeto && m.ID_Medicao).map((m) => {
    const idx = String(m.ID_Medicao).startsWith(`plan_${idProjeto}_`) ? Number(String(m.ID_Medicao).split('_').pop()) : null;
    return { id: String(m.ID_Medicao), idx: Number.isInteger(idx) ? idx : null, descricao: m.Descricao || '', valor: m.Valor_Medicao || m.Valor || 0, nf: m.Nr_NF || '', nrOS: m.Nr_OS_OPP || '', previsao: m.Data_Previsao || '' };
  });
}

async function receitasDoOPP(forcar) {
  const r = await oppLeitura.receitas({ forcar });
  return Array.isArray(r) ? r : [];
}

// GET /api/vinculo-parcela?projeto=<id>[&atualizar=1]  (um projeto por vez: cada projeto monta as medições e lê o OPP)
router.get('/', authorize(PERFIS.LEITURA_FINANCEIRA), async (req, res, next) => {
  try {
    const idProjeto = req.query.projeto;
    if (!idProjeto) return res.status(400).json({ error: 'Informe o projeto (?projeto=).' });
    // Forçar a releitura do OPP pesa no OPP: só quem confirma (Financeiro e Diretoria) pode.
    const perfil = perfilCadastroDe(req.user);
    if (req.query.atualizar === '1' && perfil !== 'Diretoria' && !PERFIS_CONFIRMA.includes(perfil)) return res.status(403).json({ error: 'Só o Financeiro e a Diretoria podem atualizar a leitura do OPP.' });
    const [projetos, planos, vinculos] = await Promise.all([db.readSheet('Projetos_Contratos'), db.readSheet('Planejamentos'), db.readSheet('Vinculo_Parcela')]);
    const projeto = filtrarPorSetor(req.user, projetos, (p) => p.Setor).find((p) => p.ID_Projeto === idProjeto);
    if (!projeto) return res.status(404).json({ error: 'Projeto não encontrado.' });
    const plano = planoAprovadoMaisRecente(planos.filter((p) => p.ID_Projeto === idProjeto));
    const cc = plano && plano.ID_Centro_Custo_OPP ? String(plano.ID_Centro_Custo_OPP) : '';
    const receitas = await receitasDoOPP(req.query.atualizar === '1');
    if (!receitas.length) return res.json({ idProjeto, nome: projeto.Nome || '', oppDisponivel: false, avisos: ['O OPP não respondeu: nada foi sugerido nem conferido.'], parcelas: [], titulosSemParcela: [] });
    const avisos = [];
    if (!cc) avisos.push('O projeto não tem centro de custo confirmado no plano aprovado: sem ele não há título para ligar.');
    const titulos = cc ? (V.titulosPorCentroCusto(receitas)[cc] || []) : [];
    const porId = V.titulosPorId(titulos);
    const todosAtivos = V.ativos(vinculos);
    const meus = todosAtivos.filter((v) => v.ID_Projeto === idProjeto);
    const parcelas = await parcelasDoProjeto(idProjeto);
    const semVinculo = parcelas.filter((p) => !meus.some((v) => v.ID_Medicao === p.id));
    const sugestoes = V.sugerir({ parcelas: semVinculo, titulos, idsJaLigados: new Set(todosAtivos.map((v) => String(v.ID_Conta_Rec_OPP))) });
    const linhas = parcelas.map((p) => {
      const dela = meus.filter((v) => v.ID_Medicao === p.id);
      const rec = V.recebidoDaParcela(p.valor, dela, porId);
      return {
        idMedicao: p.id, descricao: p.descricao, valor: p.valor, previsao: p.previsao,
        vinculos: dela.map((v) => ({ idVinculo: v.ID, idConta: v.ID_Conta_Rec_OPP, doc: v.Doc_OPP, origem: v.Origem, confianca: v.Confianca_Sugestao, confirmadoPor: v.Confirmado_Por, confirmadoEm: v.Confirmado_Em })),
        recebido: dela.length ? rec : null, sugestao: sugestoes.get(p.id) || null,
      };
    });
    // Vínculo ativo cuja parcela não existe mais (o plano mudou): aparece aqui para poder ser desfeito.
    const idsParcelas = new Set(parcelas.map((p) => p.id));
    const vinculosOrfaos = meus.filter((v) => !idsParcelas.has(v.ID_Medicao)).map((v) => ({ idVinculo: v.ID, idMedicao: v.ID_Medicao, idConta: v.ID_Conta_Rec_OPP, doc: v.Doc_OPP, confirmadoPor: v.Confirmado_Por, confirmadoEm: v.Confirmado_Em }));
    if (vinculosOrfaos.length) avisos.push(`${vinculosOrfaos.length} vínculo(s) apontam para parcela que não existe mais (o plano mudou). Desfaça e ligue de novo.`);
    const ligados = new Set(todosAtivos.map((v) => String(v.ID_Conta_Rec_OPP)));
    const titulosSemParcela = titulos.filter((t) => t.idConta && !ligados.has(String(t.idConta))).map((t) => ({ idConta: t.idConta, doc: t.doc, valorTitulo: t.face, valorPago: t.pago, liquidado: t.liquidado, vencimento: t.vencimento }));
    res.set('Cache-Control', 'no-store');
    res.json({ idProjeto, nome: projeto.Nome || '', centroCusto: cc, oppDisponivel: true, avisos, parcelas: linhas, vinculosOrfaos, titulosSemParcela });
  } catch (err) { next(err); }
});

// POST /api/vinculo-parcela/confirmar { idProjeto, idMedicao, idConta }
router.post('/confirmar', authorize(PERFIS_CONFIRMA), async (req, res, next) => {
  try {
    const { idProjeto, idMedicao, idConta } = req.body || {};
    if (!idProjeto || !idMedicao || !idConta) return res.status(400).json({ error: 'idProjeto, idMedicao e idConta são obrigatórios.' });
    const projeto = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === idProjeto);
    if (!projeto) return res.status(404).json({ error: 'Projeto não encontrado.' });
    if (negarSeOutroSetor(req, res, projeto.Setor)) return;
    const plano = planoAprovadoMaisRecente((await db.readSheet('Planejamentos')).filter((p) => p.ID_Projeto === idProjeto));
    if (!plano) return res.status(409).json({ error: 'O projeto não tem plano aprovado agora (pode estar em replanejamento).', codigo: 'SEM_PLANO_APROVADO' });
    const cc = plano.ID_Centro_Custo_OPP ? String(plano.ID_Centro_Custo_OPP) : '';
    const receitas = await receitasDoOPP(false);
    if (!receitas.length) return res.status(503).json({ error: 'O OPP não respondeu agora; não dá para conferir o título. Tente de novo.', codigo: 'OPP_INDISPONIVEL' });
    const titulo = cc ? V.titulosPorId(V.titulosPorCentroCusto(receitas)[cc]).get(String(idConta)) : null;
    const parcelas = await parcelasDoProjeto(idProjeto);
    const parcela = parcelas.find((p) => p.id === String(idMedicao));
    const vinculos = await db.readSheet('Vinculo_Parcela');
    const r = V.avaliarConfirmacao({ parcela: parcela && { ...parcela, idProjeto }, titulo, vinculos });
    if (!r.ok) return res.status(r.codigo === 'PARCELA_NAO_ENCONTRADA' ? 404 : 409).json({ error: r.erro, codigo: r.codigo });
    // A confiança da sugestão no momento: só informativa (quem decide é a pessoa).
    const sug = V.sugerir({ parcelas: [parcela], titulos: [titulo] }).get(parcela.id);
    const agora = new Date().toISOString();
    const linha = {
      ID: uuidv4(), ID_Projeto: idProjeto, ID_Plano: plano.ID, ID_Medicao: parcela.id, Idx_Etapa: parcela.idx === null ? '' : String(parcela.idx),
      ID_Conta_Rec_OPP: String(titulo.idConta), Doc_OPP: titulo.doc, Origem: sug ? 'sugerido-confirmado' : 'manual', Confianca_Sugestao: sug ? sug.confianca : '',
      Confirmado_Por: quem(req), Confirmado_Em: agora, Situacao: V.SITUACAO_ATIVO, Desfeito_Por: '', Desfeito_Em: '', Motivo: '',
    };
    await db.insertRow('Vinculo_Parcela', linha);
    // O índice único recusa em silêncio (ON CONFLICT DO NOTHING) pedidos simultâneos para o mesmo título: confere se a linha entrou.
    if (!(await db.readSheet('Vinculo_Parcela')).some((v) => v.ID === linha.ID)) return res.status(409).json({ error: 'Outra pessoa acabou de ligar este título. Recarregue a página.', codigo: 'CONFLITO' });
    auditar(req, 'CRIACAO', null, linha);
    res.json(linha);
  } catch (err) { next(err); }
});

// POST /api/vinculo-parcela/desfazer { idVinculo, motivo }  (nada é apagado: Situacao vira "desfeito")
router.post('/desfazer', authorize(PERFIS_CONFIRMA), async (req, res, next) => {
  try {
    const { idVinculo, motivo } = req.body || {};
    if (!idVinculo) return res.status(400).json({ error: 'idVinculo é obrigatório.' });
    if (String(motivo || '').trim().length < 5) return res.status(400).json({ error: 'Escreva o motivo (pelo menos 5 caracteres).', codigo: 'SEM_MOTIVO' });
    const v = await db.findOne('Vinculo_Parcela', (x) => String(x.ID) === String(idVinculo));
    if (!v) return res.status(404).json({ error: 'Vínculo não encontrado.' });
    const projeto = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === v.ID_Projeto);
    if (projeto && negarSeOutroSetor(req, res, projeto.Setor)) return;
    if (String(v.Situacao) !== V.SITUACAO_ATIVO) return res.status(409).json({ error: 'Este vínculo já foi desfeito.', codigo: 'JA_DESFEITO' });
    const novo = { ...v, Situacao: V.SITUACAO_DESFEITO, Desfeito_Por: quem(req), Desfeito_Em: new Date().toISOString(), Motivo: String(motivo).trim() };
    await db.updateRowById('Vinculo_Parcela', 'ID', v.ID, novo);
    auditar(req, 'EDICAO', v, novo);
    res.json(novo);
  } catch (err) { next(err); }
});

module.exports = router;
