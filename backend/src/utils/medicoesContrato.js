/**
 * Linha de corte de 01/12/2026 (decisão do Beto): ao enviar um planejamento para aprovação, a soma dos valores das
 * medições tem de bater exatamente, até o centavo, com o valor do contrato. Rascunho continua livre.
 */
const { parseDinheiro } = require('./dinheiro');

const centavos = (v) => Math.round(parseDinheiro(v) * 100);
const emReais = (c) => (c / 100).toFixed(2).replace('.', ',');

function conferirMedicoesContrato(dados) {
  const contrato = centavos(dados && dados.valorContrato);
  const medicoes = (dados && dados.medicoes) || [];
  const soma = medicoes.reduce((s, m) => s + centavos(m && m.valor), 0);
  const diferenca = soma - contrato;
  if (contrato <= 0) return { ok: true, contrato: 0, soma, diferenca: 0 };
  return { ok: diferenca === 0, contrato: contrato / 100, soma: soma / 100, diferenca: diferenca / 100 };
}

function mensagemMedicoesContrato(r) {
  const fmt = (n) => `R$ ${n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
  const sinal = r.diferenca > 0 ? 'a mais' : 'a menos';
  return `A soma das medições (${fmt(r.soma)}) tem de ser igual ao valor do contrato (${fmt(r.contrato)}). Diferença de ${fmt(Math.abs(r.diferenca))} ${sinal}. Ajuste as medições antes de enviar para aprovação. Nada foi gravado.`;
}

module.exports = { conferirMedicoesContrato, mensagemMedicoesContrato, emReais };
