// "Concluído do Par" (decisão do Beto, 06/12/2026; desenho em Memoria/transformacao-digital/2026-12-06-bloco-8-DESENHO-concluido-do-par.md).
// Situação financeira calculada ao lado do status do ClickUp: o projeto só está concluído para o Par quando recebeu todo o valor do
// contrato e não tem conta a pagar em aberto. Funções puras; só leem os dados que a rota entrega. Nada é gravado.
const { parseDinheiro } = require('./dinheiro');
const { projetoEncerrado, tarefaComercialEncerrada } = require('./fisicoFinanceiro');

const SITUACAO = {
  EM_EXECUCAO: 'Em execução',
  CONCLUIDO_COM_SALDO: 'Concluído com saldo',
  CONCLUIDO_SEM_CONFERENCIA: 'Concluído sem conferência',
  CONCLUIDO_DO_PAR: 'Concluído do Par',
  ARQUIVADO: 'Arquivado',
  CONCLUIDO_SEM_PLANO: 'Concluído sem plano aprovado',
};
/** Tolerância de "recebeu tudo" (resposta do Beto, 06/12/2026): R$ 1,00. */
const TOLERANCIA_RECEBEU_TUDO = 1;

const semAcento = (x) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const num = (v) => { const n = parseDinheiro(v); return Number.isFinite(n) ? n : 0; };
const r2 = (n) => Math.round(n * 100) / 100;
const brl = (n) => 'R$ ' + r2(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Despesa do OPP ainda não liquidada (conta a pagar em aberto). A cópia já traz as contas a vencer (conferido em 06/12/2026). */
// Cancelada e estornada não são conta a pagar (o extrato também as ignora).
const contaAPagarEmAberto = (l) => !!l && semAcento(l.Tipo) === 'despesa' && semAcento(l.Situacao) !== 'liquidado' && !/^cancelad|estornad/.test(semAcento(l.Situacao));

/** Terceirizado cadastrado ainda sem tarefa comercial encerrada e não cancelado. Fonte 2 e 3 do desenho (seção 3.2). */
const STATUS_CLICKUP_ENCERRADO = ['concluido', 'arquivada', 'arquivado', 'closed', 'complete', 'fechado', 'cancelado', 'cancelada'];
const terceirizadoAtivo = (t) => !!t && semAcento(t.Status) !== 'cancelado' && !STATUS_CLICKUP_ENCERRADO.includes(semAcento(t.Status_ClickUp)) && !tarefaComercialEncerrada({ status: t.Status_ClickUp });

/**
 * Situação do projeto no Par.
 * @param {object} d { projeto, plano, recebido, lancamentos, terceirizados }
 *   plano: plano aprovado do projeto (ou null); recebido: total pago dos títulos do OPP no centro de custo do plano (número) ou null se desconhecido;
 *   lancamentos: linhas da cópia do OPP do centro de custo do projeto; terceirizados: linhas de Terceirizados do projeto.
 * @returns {{situacao, motivos: string[], valor, recebido, aReceber, contasEmAberto, valorEmAberto}}
 */
function situacaoNoPar({ projeto, plano, recebido, lancamentos, terceirizados, tolerancia = TOLERANCIA_RECEBEU_TUDO }) {
  const status = semAcento(projeto && projeto.Status);
  const valor = plano ? num(plano.Valor_Contrato) : 0;
  const base = { motivos: [], valor: r2(valor), recebido: null, aReceber: null, contasEmAberto: 0, valorEmAberto: 0 };

  const abertas = (lancamentos || []).filter(contaAPagarEmAberto);
  const valorAberto = r2(abertas.reduce((s, l) => s + num(l.Valor), 0));
  const tercs = (terceirizados || []).filter(terceirizadoAtivo);
  const solicitacoes = tercs.filter((t) => semAcento(t.Status) === 'solicitado');
  const comSaldo = tercs.filter((t) => semAcento(t.Status) !== 'solicitado' && num(t.Valor_Contratado) - num(t.Valor_Pago) > tolerancia);

  const motivos = [];
  const confere = !!(plano && String(plano.ID_Centro_Custo_OPP || '').trim() && valor > 0 && recebido !== null && recebido !== undefined);
  const rec = confere ? r2(num(recebido)) : null;
  const falta = confere ? r2(valor - rec) : null;
  if (confere && falta > tolerancia) motivos.push(`falta receber ${brl(falta)} de ${brl(valor)}`);
  if (abertas.length) motivos.push(`${abertas.length} conta(s) a pagar em aberto no OPP (${brl(valorAberto)})`);
  if (comSaldo.length) motivos.push(`${comSaldo.length} terceirizado(s) com saldo no cadastro (${brl(comSaldo.reduce((s, t) => s + num(t.Valor_Contratado) - num(t.Valor_Pago), 0))}); conferir com o OPP, o valor pago do cadastro nem sempre está atualizado`);
  if (solicitacoes.length) motivos.push(`${solicitacoes.length} solicitação(ões) de terceirização aberta(s) no ClickUp`);

  const detalhes = { ...base, recebido: rec, aReceber: confere ? Math.max(0, falta) : null, contasEmAberto: abertas.length, valorEmAberto: valorAberto };
  if (status === 'arquivado') return { ...detalhes, situacao: SITUACAO.ARQUIVADO, motivos };
  if (!projetoEncerrado(projeto)) return { ...detalhes, situacao: SITUACAO.EM_EXECUCAO, motivos: [] };
  if (!plano) return { ...detalhes, situacao: SITUACAO.CONCLUIDO_SEM_PLANO, motivos: ['sem plano aprovado: o Par não tem o valor do contrato'] };
  if (!confere) {
    const porque = !String(plano.ID_Centro_Custo_OPP || '').trim() ? 'sem centro de custo do OPP confirmado no plano' : valor <= 0 ? 'plano sem valor de contrato' : 'recebido não disponível (OPP não respondeu)';
    return { ...detalhes, situacao: SITUACAO.CONCLUIDO_SEM_CONFERENCIA, motivos: [porque, ...motivos] };
  }
  return { ...detalhes, situacao: motivos.length ? SITUACAO.CONCLUIDO_COM_SALDO : SITUACAO.CONCLUIDO_DO_PAR, motivos };
}

module.exports = { SITUACAO, TOLERANCIA_RECEBEU_TUDO, situacaoNoPar, contaAPagarEmAberto, terceirizadoAtivo };

test('despesa cancelada ou estornada não é conta em aberto; "Conta editada." e "Aberto" são', () => {
  const l = (s) => ({ Tipo: 'Despesa', Situacao: s, Valor: '100,00' });
  assert.equal(sit({ lancamentos: [l('Cancelada'), l('Conta estornada.'), l('Cancelado')] }).situacao, SITUACAO.CONCLUIDO_DO_PAR);
  assert.equal(sit({ lancamentos: [l('Conta editada.')] }).situacao, SITUACAO.CONCLUIDO_COM_SALDO);
  assert.equal(sit({ lancamentos: [l('Aberto')] }).situacao, SITUACAO.CONCLUIDO_COM_SALDO);
});

test('tarefa comercial encerrada em qualquer grafia do ClickUp não segura o projeto; valor em texto BR', () => {
  const t = (st) => ({ Status: 'Confirmado', Status_ClickUp: st, Valor_Contratado: '3.600,00', Valor_Pago: '0,00' });
  for (const st of ['closed', 'complete', 'fechado', 'cancelado', 'Concluído']) assert.equal(sit({ terceirizados: [t(st)] }).situacao, SITUACAO.CONCLUIDO_DO_PAR, st);
  assert.equal(sit({ terceirizados: [t('em andamento')] }).situacao, SITUACAO.CONCLUIDO_COM_SALDO);
});
