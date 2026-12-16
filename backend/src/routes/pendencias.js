// GET /api/pendencias: os números e as listas dos botões "Aprovações" e "Financeiro" do topo (Beto, 16/12/2026).
// Só leitura; conta pelo estado de cada plano, lista e autorização (regras em utils/pendencias.js).
const express = require('express');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const { authMiddleware } = require('../middleware/auth');
const P = require('../utils/pagamentos');
const { aprovacoesDe, financeiroDe } = require('../utils/pendencias');

const router = express.Router();
router.use(authMiddleware);

router.get('/', async (req, res, next) => {
  try {
    const u = await db.findOne('USER', (x) => String(x.ID) === String(req.user.id));
    const ativo = !!u && String(u.Ativo).toLowerCase() !== 'false';
    const eu = {
      id: String(req.user.id), perfilCadastro: req.user.perfilCadastro, perfilBanco: ativo ? u.Perfil : '',
      encaminha: P.podeEncaminhar(u, req.user), aprova: P.ehAprovador(u, req.user), daCiencia: P.podeDarCiencia(u, req.user),
    };
    const aprovacoes = aprovacoesDe(eu.perfilCadastro === 'Diretoria' ? await db.readSheet('Planejamentos') : [], eu);
    const veFinanceiro = eu.perfilCadastro === 'Diretoria' || eu.perfilBanco === 'Financeiro' || eu.encaminha;
    const financeiro = veFinanceiro
      ? financeiroDe(await db.readSheet('Pagamentos_Listas').catch(() => []), await db.readSheet('Pagamentos_Autorizacoes').catch(() => []), eu)
      : { mostrar: false, itens: [] };
    res.set('Cache-Control', 'no-store');
    res.json({ aprovacoes, financeiro });
  } catch (err) { next(err); }
});

module.exports = router;
