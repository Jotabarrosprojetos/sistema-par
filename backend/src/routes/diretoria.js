const express = require('express');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const opp = require('../services/oppService');
const { calcularMedicoesComOPP } = require('../services/medicoesService');
const { authMiddleware, authorize } = require('../middleware/auth');
const { montarPainel, limparCache, carregarSaldosOpp } = require('../services/reuniaoDiretoriaService');
const R = require('../utils/reuniaoDiretoria');

// Reunião da diretoria (Beto, 01/12/2026). Os dados trazem folha, pró-labore e carteira inteira: só a Diretoria e o
// Financeiro (só leitura; a Roberta prepara a reunião, Beto 06/12/2026) leem; ninguém mais está na lista. Os saldos das contas vêm do OPP (regra de 02/12/2026: ninguém lança saldo no Par).
const router = express.Router();
router.use(authMiddleware);

// Vale o perfil CADASTRADO, não o do token: antes da matriz de perfis o Financeiro ainda entra com perfil "Admin" e passaria no
// `authorize`. Assim a rota é segura mesmo publicada antes da matriz. Token sem `perfilCadastro` (sessão muito antiga) não passa.
const soCadastrado = (...perfis) => async (req, res, next) => {
  try {
    const cadastrado = req.user && req.user.perfilCadastro;
    if (!(cadastrado && perfis.includes(cadastrado))) return res.status(403).json({ error: 'Sem permissão para esta tela. Se você é da Diretoria, saia e entre de novo no Par.' });
    // o token vale 8 h: conta desativada nesse meio tempo não lê
    const u = await db.findOne('USER', (x) => String(x.ID) === String(req.user.id));
    if (!u || String(u.Ativo).toLowerCase() === 'false') return res.status(403).json({ error: 'Usuário desativado.' });
    return next();
  } catch (err) { return next(err); }
};

const dataValida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(Date.parse(s));

// GET /api/diretoria/reuniao?de=AAAA-MM-DD&ate=AAAA-MM-DD&atualizar=1
// Diretoria e Financeiro (a Roberta prepara a reunião e precisa ver o mesmo que a diretoria; só leitura, Beto 06/12/2026).
router.get('/reuniao', soCadastrado('Diretoria', 'Financeiro'), authorize('Diretoria', 'Financeiro'), async (req, res, next) => {
  try {
    const { de, ate } = req.query;
    if ((de && !dataValida(de)) || (ate && !dataValida(ate))) return res.status(400).json({ error: 'Datas no formato AAAA-MM-DD.' });
    if (de && ate && de > ate) return res.status(400).json({ error: 'A data inicial é depois da final.' });
    if (de && ate && R.diasEntre(de, ate) > 62) return res.status(400).json({ error: 'Período de no máximo 62 dias.' });
    if (req.query.atualizar === '1') limparCache();
    const painel = await montarPainel({ de, ate }, { db, opp, medicoes: calcularMedicoesComOPP });
    res.set('Cache-Control', 'no-store');
    res.json(painel);
  } catch (err) { next(err); }
});

// GET /api/diretoria/saldo-total (leitura do OPP; não existe rota de saldo à mão, regra de 02/12/2026): só o total que conta dos saldos (sem cartão, investimentos, Inter e Fundo Fixo), para a tela da lista de pagamentos.
// Mesmas regras de acesso da reunião; leitura do OPP com o mesmo cache de 5 min do painel.
router.get('/saldo-total', soCadastrado('Diretoria', 'Financeiro'), authorize('Diretoria', 'Financeiro'), async (req, res, next) => {
  try {
    const so = await carregarSaldosOpp(opp, false);
    res.set('Cache-Control', 'no-store');
    res.json({ totalCentavos: so.totalCentavos, contasNaSoma: so.contas.filter((b) => !b.fora).length, lidoEm: so.lidoEm });
  } catch (err) { next(err); }
});

module.exports = router;
