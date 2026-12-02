const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const opp = require('../services/oppService');
const { calcularMedicoesComOPP } = require('../services/medicoesService');
const { authMiddleware, authorize } = require('../middleware/auth');
const { registrarAuditoria } = require('../middleware/audit');
const { montarPainel, limparCache, ultimosSaldos } = require('../services/reuniaoDiretoriaService');
const R = require('../utils/reuniaoDiretoria');
const { ehNumeroValido } = require('../utils/dinheiro');

// Reunião da diretoria (Beto, 01/12/2026). Os dados trazem folha, pró-labore e carteira inteira: SÓ a Diretoria
// (a Diretoria passa em toda rota; ninguém mais está na lista). Os saldos lançados à mão aceitam também o Financeiro.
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
router.get('/reuniao', soCadastrado('Diretoria'), authorize('Diretoria'), async (req, res, next) => {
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

// GET /api/diretoria/saldos: último saldo lançado de cada conta (a Roberta vê o que já foi lançado antes de lançar de novo)
router.get('/saldos', soCadastrado('Financeiro', 'Diretoria'), authorize('Financeiro'), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ saldos: ultimosSaldos(await db.readSheet('Reuniao_Saldos')) });
  } catch (err) { next(err); }
});

// POST /api/diretoria/saldos  { data: 'AAAA-MM-DD', contas: [{ conta, saldo, observacao? }] }
// Lançamento à mão do saldo de cada conta e do investimento (a Roberta ou o Paulo, no início da reunião / fim do mês).
router.post('/saldos', soCadastrado('Financeiro', 'Diretoria'), authorize('Financeiro'), async (req, res, next) => {
  try {
    const { data, contas } = req.body || {};
    if (!dataValida(data)) return res.status(400).json({ error: 'Informe a data do saldo (AAAA-MM-DD).' });
    if (!Array.isArray(contas) || contas.length === 0 || contas.length > 30) return res.status(400).json({ error: 'Informe de 1 a 30 contas.' });
    const agora = new Date().toISOString();
    const gravadas = [];
    for (const c of contas) {
      const conta = String((c && c.conta) || '').trim().slice(0, 80);
      if (!conta) return res.status(400).json({ error: 'Conta sem nome.' });
      if (!c || !ehNumeroValido(c.saldo) || String(c.saldo).trim() === '') return res.status(400).json({ error: `Saldo ilegível na conta "${conta}".` });
      gravadas.push({ ID: uuidv4(), Data: data, Conta: conta, Saldo_Centavos: String(R.centavos(c.saldo)), Observacao: String((c && c.observacao) || '').slice(0, 200), Lancado_Por: req.user.nome || req.user.email || '', Lancado_Em: agora });
    }
    for (const g of gravadas) await db.insertRow('Reuniao_Saldos', g);
    registrarAuditoria({ tabela: 'Reuniao_Saldos', acao: 'CRIACAO', nomeRegistro: `${gravadas.length} saldo(s) de ${data}`, dadosDepois: { data, contas: gravadas.map((g) => g.Conta) }, usuario: req.user }); // sem os valores: a Auditoria é lida também pelo Admin de TI
    res.status(201).json({ ok: true, gravadas: gravadas.length });
  } catch (err) { next(err); }
});

module.exports = router;
