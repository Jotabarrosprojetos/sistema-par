/**
 * Conferência automática de um pagamento da lista da Diretoria (pedido do Beto, 08/12/2026): faz o caminho que o Ricardo fazia à mão
 * (título do OPP -> ordem de compra -> contrato no Par -> tarefas do ClickUp -> parcela certa). Função PURA, só leitura:
 * quem busca os dados é a rota. Nada é aprovado, bloqueado nem escrito por aqui; o resultado é um sinal para quem decide.
 * Valores em CENTAVOS inteiros. Situação final: CONFERE, ATENCAO (falta algo a olhar), DIVERGE (algo não bate) ou SEM_OC (não é terceirização
 * ligada a ordem de compra: conferir à mão).
 */
const { parseDinheiro } = require('./dinheiro');
const { ativos } = require('./vinculoTerceirizacao');
const { ehFaturaCartao, comprasDoCaixaCartao, conferirFaturaCartao } = require('./cartaoCredito');
const { ehCentroAdministrativo } = require('./classificacaoPagamento');

const cent = (v) => Math.round(parseDinheiro(v) * 100);
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const TOLERANCIA = 1; // 1 centavo
/** Categorias do OPP que são terceirização de projeto: bloco 2.1 (Engenharia Especializada, Geologia, Topografia, Outros Serviços Técnicos) e qualquer
 *  categoria que diga "terceirizado" ou "subcontratado" no nome (ex.: 3.2.8 Serviços Terceirizados Gerais, lançada no centro de um projeto). Mesmo critério do planejamento. */
function ehCategoriaTerceirizacao(categoria) {
  const cat = String(categoria || '').trim();
  if (/^2\.1(\.|\s|$)/.test(cat)) return true;
  const n = semAcento(cat);
  return n.includes('terceiriz') || n.includes('subcontrat');
}

/** Mesmo fornecedor se um nome contém o outro (o OPP e o Par grafam razão social e nome fantasia de formas diferentes). Vazio não prova nada. */
function mesmoFornecedor(a, b) {
  const x = semAcento(a); const y = semAcento(b);
  if (!x || !y) return null;
  return x.includes(y) || y.includes(x);
}

const check = (nome, ok, texto) => ({ nome, ok, texto });

/**
 * @param titulo     título a pagar normalizado (utils/reuniaoDiretoria.normalizarTitulo), com `oc`
 * @param ctx        { contratos: Terceirizados, ordens: mapa OC -> {total,pago,situacao,fornecedor} (reais), vinculos: Vinculo_Terceirizacao,
 *                     titulosPagar: todos os títulos a pagar lidos do OPP (para achar parcela anterior em aberto da mesma OC) }
 */
function conferirPagamento(titulo, ctx = {}) {
  // Fatura do cartão tem ordem de compra, mas não é terceirização: confere pelas compras do caixa Cartão (09/12/2026)
  if (ehFaturaCartao(titulo)) return conferirFaturaCartao(titulo, ctx.comprasCartao || comprasDoCaixaCartao(ctx.titulosPagar));
  const oc = String(titulo.oc || '').trim();
  // Despesa da empresa (centro de custo ADMINISTRATIVO): não é de projeto, então não há contrato ativo no Par para conferir (Beto, 10/12/2026).
  // Com ordem de compra, vale conferir o centro de custo: pode ser despesa de um projeto lançada no administrativo por engano (ex.: assinatura pedida por um projeto).
  if (ehCentroAdministrativo(titulo.centros)) {
    return {
      situacao: 'ADMINISTRATIVO', revisarCentro: !!oc,
      resumo: oc ? `Centro de custo ADMINISTRATIVO com a ordem de compra ${oc}: confirmar se é despesa da empresa ou se deveria estar no centro de custo do projeto que a solicitou.` : 'Despesa da empresa (centro de custo ADMINISTRATIVO): não há contrato de projeto a conferir.',
      checks: [],
    };
  }
  if (!oc) {
    return { situacao: 'SEM_OC', resumo: 'Sem ordem de compra no título do OPP: não é terceirização ligada a contrato. Conferir à mão.', checks: [] };
  }
  const contratos = (ctx.contratos || []).filter((c) => String(c.OC || '').trim() === oc && String(c.Status || '').toLowerCase() !== 'cancelado');
  const checks = [];
  if (contratos.length === 0) {
    // Despesa do centro de custo (Beto, 11/12/2026): só as categorias 2.1.x (terceirização) ligam a contrato. Comissão, software, viagem e demais
    // despesas lançadas no centro de um projeto já vêm ajustadas e não têm contrato no Par. Se a ordem TEM contrato, confere como sempre (acima).
    const cat = String(titulo.categoria || '').trim();
    if (cat && !ehCategoriaTerceirizacao(cat)) {
      return { situacao: 'DESPESA_CENTRO', resumo: `Despesa do centro de custo (categoria ${cat}): não é terceirização, não exige contrato no Par.`, checks: [] };
    }
    checks.push(check('Contrato no Par', false, `Nenhum contrato ativo no Par com a ordem de compra ${oc}.`));
    return fechar(checks);
  }
  if (contratos.length > 1) {
    checks.push(check('Contrato no Par', null, `Mais de um contrato ativo com a ordem de compra ${oc}: ${contratos.map((c) => c.Servico || c.Descricao_Servico || c.ID).join('; ')}. Conferir à mão qual vale.`));
    return fechar(checks);
  }
  const c = contratos[0];
  checks.push(check('Contrato no Par', true, `${c.Servico || c.Descricao_Servico || 'Contrato'} · ${c.Fornecedor || 'sem fornecedor'}${c.ID_Projeto ? ` · projeto ${c.ID_Projeto}` : ''}.`));

  const forn = mesmoFornecedor(titulo.parte, c.Fornecedor);
  checks.push(forn === null ? check('Fornecedor', null, 'Sem nome de fornecedor de um dos lados para comparar.')
    : check('Fornecedor', forn, forn ? 'O fornecedor do título é o do contrato.' : `Título de "${titulo.parte}" e contrato de "${c.Fornecedor}": nomes diferentes.`));

  const ordem = (ctx.ordens || {})[oc];
  if (!ordem) {
    checks.push(check('Ordem de compra no OPP', null, `A ordem de compra ${oc} não está na cópia do OPP (sincroniza a cada 2 horas). Conferir no OPP.`));
  } else {
    const total = Math.round((Number(ordem.total) || 0) * 100);
    // pago vazio no OPP é "desconhecido" (só parte das ordens vem preenchida), nunca zero: sem ele não dá para afirmar que o título cabe
    const pagoConhecido = ordem.pago !== null && ordem.pago !== undefined;
    const pago = pagoConhecido ? Math.round((Number(ordem.pago) || 0) * 100) : 0;
    const aPagar = Math.max(0, total - pago);
    if (!pagoConhecido) checks.push(check('Saldo da ordem de compra', titulo.aberto > total ? false : null, titulo.aberto > total ? `Este título (${reais(titulo.aberto)}) passa do total da ordem de compra (${reais(total)}).` : `O OPP não informa quanto da ordem de compra já foi pago: não dá para afirmar o saldo. Total da ordem: ${reais(total)}. Conferir no OPP.`));
    else checks.push(check('Saldo da ordem de compra', titulo.aberto <= aPagar,
      titulo.aberto <= aPagar ? `Este título cabe no saldo da ordem de compra (falta pagar ${reais(aPagar)} de ${reais(total)}).`
        : `Este título (${reais(titulo.aberto)}) passa do que falta pagar da ordem de compra (${reais(aPagar)} de ${reais(total)}).`));
    const contratado = cent(c.Valor_Contratado);
    if (!(contratado > 0)) checks.push(check('Valor do contrato', null, 'O contrato no Par está sem valor contratado: não dá para comparar com a ordem de compra.'));
    else if (total > 0) {
      const igual = Math.abs(contratado - total) <= TOLERANCIA;
      checks.push(check('Valor do contrato', igual, igual ? 'O valor contratado no Par é o da ordem de compra do OPP.' : `Contrato no Par ${reais(contratado)} e ordem de compra no OPP ${reais(total)}: valores diferentes.`));
    }
  }

  // Parcela: se há outra parcela da mesma OC em aberto com vencimento anterior, esta pode não ser a da vez.
  const irmaos = (ctx.titulosPagar || []).filter((t) => String(t.oc || '').trim() === oc && String(t.id) !== String(titulo.id) && !t.lixeira && !t.estornado && !t.liquidado && t.aberto > 0 && t.vencimento && t.vencimento < titulo.vencimento);
  checks.push(irmaos.length === 0 ? check('Parcela da vez', true, 'Não há parcela mais antiga da mesma ordem de compra em aberto.')
    : check('Parcela da vez', null, `Há ${irmaos.length} parcela(s) mais antiga(s) da mesma ordem de compra ainda em aberto (a mais antiga vence em ${irmaos.map((t) => t.vencimento).sort()[0]}). Confirmar que esta é a que se quer pagar.`));

  // ClickUp: as duas tarefas (comercial = solicitação do contrato; física = item do plano ligado pelo vínculo)
  checks.push(c.ID_Tarefa_ClickUp ? check('Tarefa comercial (ClickUp)', true, `Solicitação ${c.ID_Tarefa_ClickUp}${c.Status_ClickUp ? ` · situação no ClickUp: ${c.Status_ClickUp}` : ''}.`)
    : check('Tarefa comercial (ClickUp)', false, 'O contrato não tem a tarefa comercial do ClickUp ligada.'));
  const vinc = ativos((ctx.vinculos || []).filter((v) => String(v.ID_Terceirizado) === String(c.ID)));
  if (ctx.vinculoLigado === false) checks.push(check('Tarefa física (ClickUp)', null, 'O vínculo do contrato com o item do plano ainda não está ligado no Par: conferir a tarefa física à mão.'));
  else checks.push(vinc.length === 1 ? check('Tarefa física (ClickUp)', true, `Ligado ao item do plano: ${vinc[0].Item_Nome || vinc[0].Item_Chave}.`)
    : vinc.length === 0 ? check('Tarefa física (ClickUp)', false, 'O contrato não está ligado a nenhum item do plano aprovado (sem tarefa física).')
      : check('Tarefa física (ClickUp)', null, 'O contrato está ligado a mais de um item do plano. Exceção que só a Diretoria faz: conferir.'));
  return fechar(checks);
}

function reais(c) { return (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }

function fechar(checks) {
  const diverge = checks.filter((k) => k.ok === false); const atencao = checks.filter((k) => k.ok === null);
  const situacao = diverge.length ? 'DIVERGE' : atencao.length ? 'ATENCAO' : 'CONFERE';
  const resumo = situacao === 'CONFERE' ? 'Tudo confere: contrato, saldo, parcela e as duas tarefas.'
    : situacao === 'DIVERGE' ? diverge.map((k) => k.nome).join(', ') + ': não bate.' : atencao.map((k) => k.nome).join(', ') + ': conferir.';
  return { situacao, resumo, checks };
}

module.exports = { conferirPagamento, mesmoFornecedor };
