/**
 * Resumo financeiro de um projeto para a lista do Extrato por Projeto (decisões do Beto em 30/11/2026):
 *  - quatro números no lugar de "receitas, custos e saldo" misturados: recebido, a receber, pago e a pagar;
 *  - margem efetivada: só sobre o que foi recebido e pago (sem recebido, não há margem a mostrar);
 *  - alertas na linha: sem centro de custo ligado, sem plano e receitas acima do contrato.
 * txs: lançamentos já ligados ao projeto, no formato interno do opp.js ({ tipo: 'Receita'|'Despesa', situacao, valor }).
 * "Liquidado" é o que o OPP marca como recebido ou pago; o resto é lançado em aberto.
 */
const arred2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const soma = (lista) => lista.reduce((s, t) => s + (Number(t.valor) || 0), 0);
// Recebido/pago é o que foi baixado de fato (baixa parcial ou desconto); sem esse dado, o valor do título.
const somaBaixada = (lista) => lista.reduce((s, t) => s + (Number(t.valorBaixado) || Number(t.valor) || 0), 0);
const cancelada = (t) => /^cancelad/i.test(String(t.situacao || ''));

function resumoFinanceiro(txs, valorContrato = 0) {
  const ativos = txs.filter((t) => !cancelada(t));
  const receitas = ativos.filter((t) => t.tipo === 'Receita');
  const despesas = ativos.filter((t) => t.tipo === 'Despesa');
  const liquidada = (t) => t.situacao === 'Liquidado';
  const recebido = somaBaixada(receitas.filter(liquidada));
  const aReceber = soma(receitas.filter((t) => !liquidada(t)));
  const pago = somaBaixada(despesas.filter(liquidada));
  const aPagar = soma(despesas.filter((t) => !liquidada(t)));
  const margemEfetivada = recebido > 0 ? ((recebido - pago) / recebido) * 100 : null;
  return {
    recebido: arred2(recebido), aReceber: arred2(aReceber), pago: arred2(pago), aPagar: arred2(aPagar),
    margemEfetivada: margemEfetivada === null ? null : Math.round(margemEfetivada * 10) / 10,
    receitasLancadas: arred2(recebido + aReceber),
  };
}

/** Lista de alertas da linha; códigos estáveis, o texto vai na tela. */
function alertasDoProjeto({ ccLigado, temPlano, receitasLancadas, valorContrato }) {
  const alertas = [];
  if (!ccLigado) alertas.push('sem_centro_de_custo');
  if (!temPlano) alertas.push('sem_plano');
  if (valorContrato > 0 && receitasLancadas > valorContrato * 1.005) alertas.push('receita_acima_do_contrato');
  return alertas;
}

module.exports = { resumoFinanceiro, alertasDoProjeto };
