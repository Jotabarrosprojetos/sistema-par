// Fila "O que fazer" da Conciliação (Beto, 06/12/2026): junta as pendências dos projetos e das ordens de serviço numa lista só,
// cada uma com a ação e o lugar onde se faz. Função pura; só lê o que as duas conciliações já devolvem.
const reais = (n) => 'R$ ' + Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const ACAO = {
  COBRAR: 'Cobrar título vencido',
  LANCAR: 'Lançar título no OPP',
  ATENDER: 'Mudar a O.S. para Atendido',
  CONFERIR: 'Conferir valor',
  CORRIGIR_PAR: 'Corrigir no Par',
};
const ORDEM = [ACAO.COBRAR, ACAO.LANCAR, ACAO.ATENDER, ACAO.CONFERIR, ACAO.CORRIGIR_PAR];

function montarFila({ linhas, ordensServico }) {
  const fila = [];
  for (const l of linhas || []) {
    const item = l.nome;
    const base = { tipo: 'Projeto', chave: 'P' + l.idProjeto, item, setor: l.setor || '' };
    if (l.situacao === 'Sem centro de custo confirmado') fila.push({ ...base, acao: ACAO.CORRIGIR_PAR, onde: 'Par', valor: l.valorContrato, oQueFazer: 'Confirmar o centro de custo do OPP no planejamento aprovado do projeto. Sem ele, o recebido e o lançado não podem ser conferidos.' });
    else if (l.situacao === 'Sem valor de contrato') fila.push({ ...base, acao: ACAO.CORRIGIR_PAR, onde: 'Par', valor: null, oQueFazer: 'Preencher o valor do contrato no planejamento aprovado.' });
    else if (l.situacao === 'Falta lançar no OPP') fila.push({ ...base, acao: ACAO.LANCAR, onde: 'OPP', valor: l.aLancar, oQueFazer: `Lançar ${reais(l.aLancar)} em contas a receber, no centro de custo do projeto (contrato ${reais(l.valorContrato)}, recebido ${reais(l.recebido)}, já lançado em aberto ${reais(l.emAberto)}).` });
    else if (l.situacao === 'Lançado acima do contrato') fila.push({ ...base, acao: ACAO.CONFERIR, onde: 'OPP', valor: -l.aLancar, oQueFazer: `Os títulos passam do contrato em ${reais(-l.aLancar)}. Conferir se há aditivo (corrigir o contrato no Par), título duplicado ou centro de custo trocado.` });
    if (l.vencido > 0) fila.push({ ...base, chave: 'V' + l.idProjeto, acao: ACAO.COBRAR, onde: 'OPP', valor: l.vencido, oQueFazer: `Há ${reais(l.vencido)} vencidos em aberto neste projeto. Cobrar o cliente ou ajustar o vencimento no OPP.` });
  }
  for (const o of (ordensServico && ordensServico.linhas) || []) {
    const base = { tipo: 'O.S.', chave: 'O' + o.idOrdem, item: `O.S. ${o.idOrdem} · ${o.cliente}`, setor: '', onde: 'OPP' };
    const ref = o.referencia ? ` (${o.referencia})` : '';
    if (o.situacao === 'Quitada e ainda Em Aberto') fila.push({ ...base, acao: ACAO.ATENDER, valor: o.valorOrdem, oQueFazer: `Os ${o.qtdTitulos} título(s) estão pagos e a ordem segue Em Aberto${ref}. Mudar a situação para Atendido.` });
    else if (o.situacao === 'Atendido sem estar quitada') fila.push({ ...base, acao: ACAO.CONFERIR, valor: o.valorOrdem, oQueFazer: `Ordem Atendida, mas só ${o.qtdPagos} de ${o.qtdTitulos} título(s) estão pagos${ref}. Ver se falta receber ou se a situação foi mudada antes da hora.` });
    else fila.push({ ...base, acao: ACAO.LANCAR, valor: o.valorOrdem, oQueFazer: `Ordem ${o.statusNoOPP === 'Atendido' ? 'Atendida' : 'Em Aberto'} sem título a receber ligado${ref}. Lançar o título ou ligar o que já existe à ordem.` });
  }
  fila.sort((a, b) => ORDEM.indexOf(a.acao) - ORDEM.indexOf(b.acao) || (b.valor || 0) - (a.valor || 0));
  const porAcao = {};
  for (const f of fila) porAcao[f.acao] = (porAcao[f.acao] || 0) + 1;
  return { itens: fila, porAcao, total: fila.length };
}

module.exports = { montarFila, ACAO };
