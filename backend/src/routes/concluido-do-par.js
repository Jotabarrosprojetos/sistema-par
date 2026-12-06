// GET /api/concluido-do-par — simulação do "concluído do Par" (decisão do Beto, 06/12/2026). Só leitura; nada é gravado, nem no ClickUp nem no OPP.
// Atrás da chave CONCLUIDO_DO_PAR (vazio = desligado; simular ou true = devolve a simulação). Os cartões dos painéis NÃO mudam: isto só mostra a situação nova.
const express = require('express');
const { authMiddleware, authorize, PERFIS } = require('../middleware/auth');
const { planosDaCarteira, ehProjetoDaLista } = require('../utils/planosDaCarteira');
const { lancamentosDoProjeto } = require('../utils/centroCusto');
const { totalPagoPorProjeto } = require('../utils/recebidoOPP');
const { SITUACAO, situacaoNoPar } = require('../utils/concluidoDoPar');
const { parseDinheiro } = require('../utils/dinheiro');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');

const router = express.Router();
router.use(authMiddleware);
router.use(authorize(PERFIS.GERENCIAL));

const chaveLigada = () => ['simular', 'true'].includes(String(process.env.CONCLUIDO_DO_PAR || '').trim().toLowerCase());
const r2 = (n) => Math.round(n * 100) / 100;

router.get('/', async (req, res, next) => {
  try {
    if (!chaveLigada()) return res.json({ ativo: false });
    const [projetos, planos, financeiro, terceirizados] = await Promise.all([
      db.readSheet('Projetos_Contratos'), db.readSheet('Planejamentos'), db.readSheet('Financeiro_OPP'), db.readSheet('Terceirizados'),
    ]);
    // Recebido pela mesma fonte do cartão "Recebido": total pago dos títulos do OPP no centro de custo do plano.
    // Se o OPP não responder, não finge zero: os concluídos ficam "sem conferência".
    let receitas = [];
    try { receitas = await require('../services/oppLeitura').receitas({ forcar: req.query.atualizar === '1' }); } catch { receitas = []; }
    const oppDisponivel = Array.isArray(receitas) && receitas.length > 0;
    const pagoPorProjeto = oppDisponivel ? totalPagoPorProjeto(receitas, planos) : {};

    const tercPorProjeto = {};
    for (const t of terceirizados) if (t.ID_Projeto) (tercPorProjeto[t.ID_Projeto] = tercPorProjeto[t.ID_Projeto] || []).push(t);

    const vistos = new Set();
    const porSituacao = {};
    const concluidosComPlano = [];
    const arquivadosComAviso = [];
    let valorQueEntra = 0;
    for (const p of projetos) {
      if (!p || !p.ID_Projeto || vistos.has(p.ID_Projeto) || !ehProjetoDaLista(p)) continue;
      vistos.add(p.ID_Projeto);
      const primeiro = planos.find((pl) => pl.ID_Projeto === p.ID_Projeto);
      const plano = primeiro && primeiro.Status === 'Aprovado' ? primeiro : null;
      const lancamentos = plano && String(plano.ID_Centro_Custo_OPP || '').trim()
        ? lancamentosDoProjeto(financeiro, { idCentroCusto: plano.ID_Centro_Custo_OPP, nomeCentroCusto: plano.Nr_Contrato_OS }).linhas : [];
      const s = situacaoNoPar({ projeto: p, plano, recebido: pagoPorProjeto[p.ID_Projeto] === undefined ? null : pagoPorProjeto[p.ID_Projeto], lancamentos, terceirizados: tercPorProjeto[p.ID_Projeto] || [] });
      porSituacao[s.situacao] = (porSituacao[s.situacao] || 0) + 1;
      const linha = { idProjeto: p.ID_Projeto, nome: p.Nome || '', setor: p.Setor || '', statusClickUp: p.Status || '', ...s };
      if (plano && [SITUACAO.CONCLUIDO_COM_SALDO, SITUACAO.CONCLUIDO_SEM_CONFERENCIA, SITUACAO.CONCLUIDO_DO_PAR].includes(s.situacao)) concluidosComPlano.push(linha);
      if (plano && s.situacao === SITUACAO.ARQUIVADO && s.motivos.length) arquivadosComAviso.push(linha);
      if (plano && [SITUACAO.CONCLUIDO_COM_SALDO, SITUACAO.CONCLUIDO_SEM_CONFERENCIA].includes(s.situacao)) valorQueEntra += s.valor;
    }
    const carteira = planosDaCarteira(planos, projetos);
    const valorCarteira = carteira.reduce((s, pl) => s + (parseDinheiro(pl.Valor_Contrato) || 0), 0);
    const entram = concluidosComPlano.filter((l) => l.situacao !== SITUACAO.CONCLUIDO_DO_PAR).length;
    res.json({
      ativo: true,
      modo: 'simulacao',
      oppDisponivel,
      porSituacao,
      carteira: {
        hoje: { projetos: carteira.length, valor: r2(valorCarteira) },
        simulada: { projetos: carteira.length + entram, valor: r2(valorCarteira + valorQueEntra) },
      },
      concluidosComPlano,
      arquivadosComAviso,
    });
  } catch (err) { next(err); }
});

module.exports = router;
