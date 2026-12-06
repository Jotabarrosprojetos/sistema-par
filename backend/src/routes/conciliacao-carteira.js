// GET /api/conciliacao-carteira — conciliação da carteira aprovada: contrato x recebido x lançado no OPP, projeto a projeto, com o motivo
// de cada divergência (Beto, 06/12/2026). Só leitura: nada é gravado no Par, no OPP nem no ClickUp. Perfis gerenciais.
const express = require('express');
const { authMiddleware, authorize, PERFIS } = require('../middleware/auth');
const { planosDaCarteira } = require('../utils/planosDaCarteira');
const { conciliarCarteira } = require('../utils/conciliacaoCarteira');
const { montarFila } = require('../utils/filaDeAjustes');
const { conciliarOrdensServico } = require('../utils/conciliacaoOrdensServico');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');

const router = express.Router();
router.use(authMiddleware);
router.use(authorize(PERFIS.GERENCIAL));

const hojeFortaleza = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);

router.get('/', async (req, res, next) => {
  try {
    const [projetos, planos] = await Promise.all([db.readSheet('Projetos_Contratos'), db.readSheet('Planejamentos')]);
    let receitas = [];
    const oppLeitura = require('../services/oppLeitura');
    try { receitas = await oppLeitura.receitas({ forcar: req.query.atualizar === '1' }); } catch { receitas = []; }
    if (!Array.isArray(receitas)) receitas = [];
    const oppDisponivel = receitas.length > 0;
    const avisos = [];
    if (!oppDisponivel) avisos.push('O OPP não respondeu: nenhum projeto pôde ser conferido. Nada foi estimado.');
    const leitura = oppLeitura.info('receitas');
    if (leitura && leitura.truncado) avisos.push('A leitura do OPP bateu na trava de segurança e pode estar incompleta: os valores recebidos podem estar menores que os reais.');
    res.set('Cache-Control', 'no-store');
    // OPP fora do ar: não devolve conciliação nenhuma (com lista vazia todo contrato pareceria "sem título lançado")
    if (!oppDisponivel) return res.json({ geradoEm: new Date().toISOString(), oppDisponivel, titulosLidos: 0, avisos, linhas: [], totais: null, contagem: {}, naoBatem: 0, comAlerta: 0 });
    const carteira = planosDaCarteira(planos, projetos);
    const c = conciliarCarteira({ planos: carteira, projetos, receitas, hoje: hojeFortaleza() });
    // Ordens de serviço x títulos (a situação da O.S. é manual no OPP). Se a leitura das O.S. falhar, a conciliação da carteira segue sem a lista.
    let ordensServico = null;
    try {
      const ordens = await oppLeitura.ordens({ forcar: req.query.atualizar === '1' });
      if (Array.isArray(ordens) && ordens.length > 0) ordensServico = conciliarOrdensServico({ ordens, receitas });
      else avisos.push('O OPP não devolveu as ordens de serviço agora: a lista de O.S. a ajustar não foi montada.');
    } catch { avisos.push('Não consegui ler as ordens de serviço do OPP agora: a lista de O.S. a ajustar não foi montada.'); }
    const fila = montarFila({ linhas: c.linhas, ordensServico });
    res.json({ geradoEm: new Date().toISOString(), lidoEm: leitura ? leitura.lidoEm : null, oppDisponivel, titulosLidos: receitas.length, avisos, ...c, ordensServico, fila });
  } catch (err) { next(err); }
});

module.exports = router;
