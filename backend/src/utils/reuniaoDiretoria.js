/**
 * Reunião da diretoria (pedido do Beto, 01/12/2026): organiza o que o OPP devolve (contas a pagar e a receber) nos blocos que a
 * diretoria olha toda semana. Funções PURAS: quem busca no OPP é o serviço (services/reuniaoDiretoriaService.js).
 * Valores sempre em CENTAVOS inteiros (nunca float); datas em "AAAA-MM-DD".
 */
const { parseDinheiro } = require('./dinheiro');

const DIA_MS = 86400000;

/** Aceita "2026-12-04", "2026-12-04T10:00:00", "04/12/2026" e Date; devolve "AAAA-MM-DD" ou ''. */
function dataISO(v) {
  if (!v) return '';
  if (v instanceof Date) return isNaN(v) ? '' : v.toISOString().slice(0, 10);
  const t = String(v).trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return '';
}

function diasEntre(deISO, ateISO) {
  return Math.round((Date.parse(ateISO + 'T00:00:00Z') - Date.parse(deISO + 'T00:00:00Z')) / DIA_MS);
}

function somaDias(iso, n) {
  return new Date(Date.parse(iso + 'T00:00:00Z') + n * DIA_MS).toISOString().slice(0, 10);
}

const centavos = (v) => Math.round(parseDinheiro(v) * 100);

/** Período padrão da reunião: hoje até daqui a 6 dias (uma semana). O Beto muda na tela (ex.: 14 dias quando alguém viaja). */
function periodoPadrao(hojeISO) {
  return { de: hojeISO, ate: somaDias(hojeISO, 6) };
}

/**
 * Título do OPP (conta a pagar ou a receber, como a API devolve) no formato do painel.
 * `aberto` = valor ainda não baixado, em centavos (baixa parcial deixa o resto em aberto, como no relatório do Paulo).
 */
/** Ordem de compra do título a pagar: campo direto do OPP e, na falta, o texto das observações ou do nome ("Ordem nro. 12", "OC: 12", "Pedido nº 12"); mesmo critério do sync em oppService. */
function ordemDeCompraDoTitulo(raw) {
  const direto = raw.id_pedido || raw.id_pedido_compra || raw.id_ordem_compra || raw.numero_pedido || raw.pedido || raw.nr_pedido || '';
  if (direto) return String(direto).trim();
  const obs = String(raw.observacoes_pag || ''); const nome = String(raw.nome_conta || '');
  const m = obs.match(/ordem(?:\s+de\s+compra)?\s+n(?:r?o\.?|[º°])\s*(\d+)/i) || obs.match(/\boc\s*[:\-]?\s*(\d+)/i)
    || obs.match(/\bpedido\s+n[º°]?\s*(\d+)/i) || nome.match(/\boc\s*[:\-]?\s*(\d+)/i);
  return m ? m[1] : '';
}

const { centrosDoLancamento } = require('./classificacaoPagamento');

/** Número da NF escrito no texto do título a receber ("2ª MEDIÇÃO - NF_Nº 417", "NF_ Nº 12"); vazio se o texto não traz número. */
function nfDoTexto(texto) {
  const m = /(?:^|[^A-Za-z])NF[\s_.\-]*(?:N[º°o.]*)?[\s_.:\-]*(\d+)/i.exec(String(texto || ''));
  return m ? m[1] : '';
}

function normalizarTitulo(raw, tipo) {
  const pagar = tipo === 'pagar';
  const valor = centavos(pagar ? raw.valor_pag : raw.valor_rec);
  const liquidado = (pagar ? raw.liquidado_pag : raw.liquidado_rec) === 'Sim';
  const baixado = liquidado
    ? (centavos(raw.valor_pago || raw.valor_baixa) || valor)
    : centavos(raw.valor_baixa || raw.valor_pago); // baixa parcial: o título segue "não liquidado" com parte já baixada
  const aberto = liquidado ? 0 : Math.max(0, valor - baixado);
  return {
    id: String((pagar ? raw.id_conta_pag : raw.id_conta_rec) || ''),
    tipo,
    vencimento: dataISO(pagar ? raw.vencimento_pag : raw.vencimento_rec),
    parte: String((pagar ? raw.nome_fornecedor : raw.nome_cliente) || '').trim(), // fornecedor (pagar) ou cliente (receber)
    descricao: String(raw.nome_conta || '').trim(),
    observacao: String((pagar ? raw.observacoes_pag : raw.observacoes_rec) || '').trim(),
    nrDocumento: String((pagar ? raw.n_documento_pag : raw.n_documento_rec) || '').trim(),
    // No contas a receber o n_documento_rec do OPP é "OS - parcela" (ex.: "79 - 3") e vem em todo título; a NF mesmo está no texto ("3ª MEDIÇÃO - NF_Nº 009"). Sem número no texto = a faturar (ex.: "MEDIÇÃO*").
    nrNF: pagar ? '' : nfDoTexto(raw.nome_conta),
    categoria: String((pagar ? raw.categoria_pag : raw.categoria_rec) || '').trim(),
    centros: pagar ? centrosDoLancamento(raw) : [], // centro(s) de custo do lançamento (rateio = vários), para agrupar a lista de pagamentos
    // caixa/banco da baixa (nome do campo a confirmar com dado real do OPP: tenta os nomes prováveis; vazio se não vier)
    banco: String(raw.nome_banco || raw.nome_banco_cad || raw.banco || raw.nome_banco_pag || raw.nome_conta_bancaria || raw.conta_bancaria || '').trim(),
    // ordem de compra do título a pagar (campos diretos que o OPP devolve; o mesmo critério do sync em oppService)
    oc: pagar ? ordemDeCompraDoTitulo(raw) : '',
    valor,
    baixado,
    aberto,
    liquidado,
    lixeira: raw.lixeira === 'Sim',
    estornado: /estorn/i.test(String(raw.situacao || '')), // como o código antigo do Par: ignora só estornada ("Baixa cancelada" segue em aberto)
  };
}

/** Só o que está de verdade em aberto: fora da lixeira, não liquidado e com saldo a pagar ou receber. */
function emAberto(titulos) {
  return titulos.filter((t) => !t.lixeira && !t.estornado && !t.liquidado && t.aberto > 0 && t.vencimento);
}

const soma = (itens) => itens.reduce((s, t) => s + t.aberto, 0);

function comAtraso(t, hojeISO) {
  return { ...t, diasAtraso: t.vencimento < hojeISO ? diasEntre(t.vencimento, hojeISO) : 0 };
}

/**
 * Contas a pagar: o que vence dentro do período, o atrasado (vencido e não pago) e o total do mês.
 * `ignorarFornecedores`: textos (minúsculos, sem acento) cujo fornecedor sai da lista, como o "Itaú Investimento" do relatório do Paulo.
 */
function montarPagar(titulosPagar, { hoje, de, ate, ignorarFornecedores = [] }) {
  const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const ignora = (t) => ignorarFornecedores.some((x) => semAcento(`${t.parte} ${t.descricao}`).includes(semAcento(x)));
  const abertos = emAberto(titulosPagar).filter((t) => !ignora(t)).map((t) => comAtraso(t, hoje));
  const ordem = (a, b) => a.vencimento.localeCompare(b.vencimento) || a.parte.localeCompare(b.parte);
  const atrasadas = abertos.filter((t) => t.vencimento < de && t.vencimento < hoje).sort(ordem);
  const noPeriodo = abertos.filter((t) => t.vencimento >= de && t.vencimento <= ate).sort(ordem);
  // Período que começa depois de hoje (ex.: reunião de terça escolhendo a semana seguinte): o que vence entre hoje e o início não pode sumir.
  const antesDoPeriodo = abertos.filter((t) => t.vencimento >= hoje && t.vencimento < de).sort(ordem);
  const hojeMes = hoje.slice(0, 7);
  const doMes = abertos.filter((t) => t.vencimento.slice(0, 7) === hojeMes);
  const porDia = [];
  for (const t of noPeriodo) {
    let g = porDia[porDia.length - 1];
    if (!g || g.data !== t.vencimento) { g = { data: t.vencimento, total: 0, itens: [] }; porDia.push(g); }
    g.itens.push(t); g.total += t.aberto;
  }
  return {
    atrasadas, noPeriodo, antesDoPeriodo, porDia,
    totais: { atrasadas: soma(atrasadas), noPeriodo: soma(noPeriodo), antesDoPeriodo: soma(antesDoPeriodo), qtdAntesDoPeriodo: antesDoPeriodo.length, mesInteiro: soma(doMes), qtdAtrasadas: atrasadas.length, qtdNoPeriodo: noPeriodo.length },
  };
}

/** Contas a receber: atrasado agrupado por cliente, o que vence no período e o total por mês dos próximos meses. */
function montarReceber(titulosReceber, { hoje, de, ate }) {
  const abertos = emAberto(titulosReceber).map((t) => comAtraso(t, hoje));
  const atrasados = abertos.filter((t) => t.vencimento < hoje);
  const porCliente = new Map();
  for (const t of atrasados) {
    const k = t.parte || '(sem cliente)';
    if (!porCliente.has(k)) porCliente.set(k, { cliente: k, total: 0, qtd: 0, maisAntigoDias: 0, itens: [] });
    const g = porCliente.get(k);
    g.total += t.aberto; g.qtd += 1; g.maisAntigoDias = Math.max(g.maisAntigoDias, t.diasAtraso); g.itens.push(t);
  }
  const atrasadoPorCliente = [...porCliente.values()]
    .map((g) => ({ ...g, itens: g.itens.sort((a, b) => a.vencimento.localeCompare(b.vencimento)) }))
    .sort((a, b) => b.total - a.total);
  const noPeriodo = abertos.filter((t) => t.vencimento >= de && t.vencimento <= ate).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const porMes = new Map();
  for (const t of abertos.filter((x) => x.vencimento >= hoje)) {
    const mes = t.vencimento.slice(0, 7);
    porMes.set(mes, (porMes.get(mes) || 0) + t.aberto);
  }
  const proximosMeses = [...porMes.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([mes, total]) => ({ mes, total }));
  return {
    atrasadoPorCliente, noPeriodo, proximosMeses,
    totais: { atrasado: soma(atrasados), qtdAtrasado: atrasados.length, clientesAtrasados: atrasadoPorCliente.length, noPeriodo: soma(noPeriodo), aVencer: soma(abertos.filter((t) => t.vencimento >= hoje)) },
  };
}

const semAcentoMin = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Empréstimos e financiamentos (pedido do Beto, 08/12/2026): entre as contas a pagar em aberto, as de categoria que contenha um dos `termos`
 * (sem acento, sem maiúscula). Agrupa por credor e categoria: parcelas que faltam, saldo da dívida (soma do em aberto), próxima parcela
 * e último vencimento. `categoriasVistas` lista todas as categorias das contas a pagar em aberto, para conferir se o filtro pegou certo.
 */
function montarFinanciamentos(titulosPagar, { hoje, termos = [] }) {
  const abertos = emAberto(titulosPagar);
  const termosN = termos.map(semAcentoMin).filter(Boolean);
  const ehFinanciamento = (t) => termosN.some((x) => semAcentoMin(t.categoria).includes(x));
  const grupos = new Map();
  for (const t of abertos.filter(ehFinanciamento)) {
    const k = `${t.parte}|${t.categoria}`;
    if (!grupos.has(k)) grupos.set(k, { credor: t.parte || '(sem credor)', categoria: t.categoria, parcelasFaltando: 0, saldo: 0, atrasadas: 0, itens: [] });
    const g = grupos.get(k);
    g.parcelasFaltando += 1; g.saldo += t.aberto; g.itens.push(t);
    if (t.vencimento < hoje) g.atrasadas += 1;
  }
  const lista = [...grupos.values()].map((g) => {
    const itens = g.itens.sort((a, b) => a.vencimento.localeCompare(b.vencimento));
    const proxima = itens.find((i) => i.vencimento >= hoje) || itens[0];
    return { credor: g.credor, categoria: g.categoria, parcelasFaltando: g.parcelasFaltando, saldo: g.saldo, atrasadas: g.atrasadas,
      proximoVencimento: proxima.vencimento, valorProximaParcela: proxima.aberto, ultimoVencimento: itens[itens.length - 1].vencimento };
  }).sort((a, b) => b.saldo - a.saldo);
  const porCat = new Map();
  for (const t of abertos) {
    const c = t.categoria || '(sem categoria)';
    const x = porCat.get(c) || { categoria: c, qtd: 0, total: 0 };
    x.qtd += 1; x.total += t.aberto; porCat.set(c, x);
  }
  return {
    lista,
    totais: { saldo: lista.reduce((s, g) => s + g.saldo, 0), parcelasFaltando: lista.reduce((s, g) => s + g.parcelasFaltando, 0), dividas: lista.length },
    termos,
    categoriasVistas: [...porCat.values()].sort((a, b) => b.total - a.total).slice(0, 60),
  };
}

/** Balanço do mês seguinte (última reunião do mês): o que vence a pagar e a receber de 1º a último dia do próximo mês. */
function proximoMes(titulosPagar, titulosReceber, hojeISO, opcoes = {}) {
  const [a, m] = hojeISO.split('-').map(Number);
  const ano = m === 12 ? a + 1 : a; const mes = m === 12 ? 1 : m + 1;
  const prefixo = `${ano}-${String(mes).padStart(2, '0')}`;
  const noMes = (t) => t.vencimento.slice(0, 7) === prefixo;
  const pagar = montarPagar(titulosPagar, { hoje: hojeISO, de: '0000-00-00', ate: '9999-99-99', ...opcoes }).noPeriodo.filter(noMes);
  const receber = emAberto(titulosReceber).filter(noMes);
  return { mes: prefixo, pagar: soma(pagar), receber: soma(receber), saldo: soma(receber) - soma(pagar), qtdPagar: pagar.length, qtdReceber: receber.length };
}

/** É a última reunião do mês? (a semana de hoje alcança o fim do mês): aí o painel traz o balanço do mês seguinte. */
function ultimaReuniaoDoMes(hojeISO) {
  return somaDias(hojeISO, 7).slice(0, 7) !== hojeISO.slice(0, 7);
}

module.exports = { nfDoTexto, dataISO, diasEntre, somaDias, centavos, periodoPadrao, normalizarTitulo, emAberto, montarPagar, montarFinanciamentos, montarReceber, proximoMes, ultimaReuniaoDoMes };
