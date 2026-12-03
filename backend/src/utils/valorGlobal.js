const { parseDinheiro } = require('./dinheiro');

/**
 * Valor_Global do cadastro do projeto depois de salvar um planejamento: só muda com contrato maior que zero.
 * Rascunho com o contrato apagado (vazio, 0 ou '0,00') não zera o valor do cadastro. Formato BR sem milhar: '1500,50'.
 */
function valorGlobalParaGravar(valorContrato, valorAtual) {
  const v = parseDinheiro(valorContrato || 0);
  return v > 0 ? (Number(v) || 0).toFixed(2).replace('.', ',') : valorAtual;
}
module.exports = { valorGlobalParaGravar };
