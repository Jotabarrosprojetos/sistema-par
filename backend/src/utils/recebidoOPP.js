// Recebido do OPP por título (mudança B, aprovada pelo Beto em 05/12/2026: o OPP é a fonte do recebido).
// Funções puras; o motor de medições (services/medicoesService.js) e a rota GET /medicoes/recebido-opp usam as mesmas regras.

// O OPP manda valor ora com ponto decimal ("201199.69"), ora em formato BR ("106.000,00"): sempre pelo parser único do Par.
const { parseDinheiro } = require('./dinheiro');
const num = (v) => { const n = parseDinheiro(v); return Number.isFinite(n) ? n : 0; };

// Data de pagamento em AAAA-MM-DD, aceitando também DD/MM/AAAA; vazia ou ilegível vai para o fim da fila.
function dataIso(v) {
  const s = String(v || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '9999-12-31';
}

/** Valor que entrou de verdade num título liquidado: valor_pago, depois valor_baixa; só sem os dois cai no valor de face. */
function valorPagoDe(r) {
  const pago = num(r.valor_pago);
  if (pago > 0) return pago;
  const baixa = num(r.valor_baixa);
  if (baixa > 0) return baixa;
  return num(r.valor_rec);
}

/**
 * Títulos do OPP por id de centro de custo. Título rateado (r.centro_custo em lista) entra uma vez em cada centro, com o valor da fatia.
 * Cada item: { doc, idConta, vencimento, pagamento, face, pago, liquidado }.
 */
function titulosPorCentroCusto(receitas) {
  const mapa = {};
  const poe = (cc, t) => { if (cc && cc !== '0') (mapa[cc] = mapa[cc] || []).push(t); };
  for (const r of receitas || []) {
    // Título estornado ou cancelado não é receita (Beto, 06/12/2026). O OPP marca as despesas com situacao "Conta estornada."; nas receitas o campo
    // `situacao` pode trazer o mesmo texto, e o Par nunca filtrou. Sem o campo, nada muda.
    if (/estornad|cancelad/i.test(String(r.situacao || ''))) continue;
    const liquidado = r.liquidado_rec === 'Sim';
    const base = { doc: String(r.n_documento_rec || '').trim(), idConta: r.id_conta_rec ? String(r.id_conta_rec) : '', vencimento: r.vencimento_rec || '', pagamento: liquidado ? (r.data_pagamento || '') : '', liquidado };
    if (Array.isArray(r.centro_custo) && r.centro_custo.length) {
      for (const linha of r.centro_custo) { const v = num(linha.valor); poe(String(linha.id_centro_custos || ''), { ...base, face: v, pago: liquidado ? v : 0 }); }
      continue;
    }
    poe(String(r.id_centro_custos || ''), { ...base, face: num(r.valor_rec), pago: liquidado ? valorPagoDe(r) : 0 });
  }
  return mapa;
}

/** Os pagos, do mais antigo ao mais novo (data do pagamento, depois id da conta): ordem em que o dinheiro cobre as etapas. */
const pagosEmOrdem = (titulos) => (titulos || []).filter((t) => t.liquidado && t.pago > 0)
  .sort((a, b) => dataIso(a.pagamento).localeCompare(dataIso(b.pagamento)) || (Number(a.idConta) - Number(b.idConta)) || String(a.idConta).localeCompare(String(b.idConta)));

/** Título em que o acumulado pago passa a cobrir `acumulado` (a etapa está paga até aqui). null se o pago ainda não cobre. */
function tituloQueCobre(pagos, acumulado, tolerancia = 0.5) {
  let soma = 0;
  for (const t of pagos) { soma += t.pago; if (soma + tolerancia >= acumulado) return t; }
  return null;
}

/** Resumo de um projeto: total pago, em aberto e vencido (hoje = 'AAAA-MM-DD'), mais a lista de títulos. */
function resumoDosTitulos(titulos, hoje) {
  const lista = [...(titulos || [])].sort((a, b) => String(a.vencimento).localeCompare(String(b.vencimento)) || String(a.doc).localeCompare(String(b.doc)));
  let totalPago = 0; let totalAberto = 0; let totalVencido = 0;
  const itens = lista.map((t) => {
    const situacao = t.liquidado ? 'Pago' : (t.vencimento && t.vencimento < hoje ? 'Vencido' : 'A vencer');
    if (t.liquidado) totalPago += t.pago; else { totalAberto += t.face; if (situacao === 'Vencido') totalVencido += t.face; }
    return { documento: t.doc, idConta: t.idConta, vencimento: t.vencimento, pagamento: t.pagamento, valorTitulo: t.face, valorPago: t.pago, situacao };
  });
  const r2 = (n) => Math.round(n * 100) / 100;
  return { totalPago: r2(totalPago), totalAberto: r2(totalAberto), totalVencido: r2(totalVencido), titulos: itens };
}

/** Total pago do OPP por projeto aprovado com centro de custo confirmado: { [ID_Projeto]: totalPago }. Projeto sem centro de custo não entra. */
function totalPagoPorProjeto(receitas, planejamentos) {
  const porCC = titulosPorCentroCusto(receitas);
  const r = {};
  for (const pl of planejamentos || []) {
    if (pl.Status !== 'Aprovado' || !pl.ID_Projeto || !pl.ID_Centro_Custo_OPP) continue;
    r[pl.ID_Projeto] = resumoDosTitulos(porCC[String(pl.ID_Centro_Custo_OPP)], '9999-12-31').totalPago;
  }
  return r;
}

module.exports = { totalPagoPorProjeto, valorPagoDe, titulosPorCentroCusto, pagosEmOrdem, tituloQueCobre, resumoDosTitulos };
