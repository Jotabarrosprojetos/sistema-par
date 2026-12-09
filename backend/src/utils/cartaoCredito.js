/**
 * Fluxo do cartão de crédito no Par (Beto e Roberta, 09/12/2026). Funções PURAS, só leitura; valores em CENTAVOS.
 *
 * Processo novo: a compra entra no caixa "CARTÃO DE CRÉDITO" na data da compra, como despesa; a fatura NÃO é despesa: é paga pelo Itaú
 * como transferência para o caixa Cartão (categoria 6.4.3), no valor total. A Diretoria aprova UMA linha (a fatura) e abre a lista
 * das compras à parte, se quiser. Hoje (antes da auditoria) a fatura ainda é lançada como despesa na categoria 6.4.1, o que dobra o DRE.
 */
const { parseDinheiro } = require('./dinheiro');

const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const TOLERANCIA_CENT = 1;

const cent = (v) => Math.round(parseDinheiro(v) * 100);
const reais = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Nome do caixa/banco do cartão (o OPP cadastra "CARTÃO DE CRÉDITO" como Carteira). */
function ehCaixaCartao(nome) { return /cartao de credito|cartoes de credito/.test(semAcento(nome)); }

/** Prefixo numérico da categoria ("6.4.1. Cartão..." -> "6.4.1"). */
function codigoCategoria(cat) { const m = String(cat || '').trim().match(/^(\d+(?:\.\d+)*)/); return m ? m[1] : ''; }

/** Mês da fatura a partir do texto "CARTÃO DE CRÉDITO - NOVEMBRO/2026" (ou "11/2026"). Devolve "AAAA-MM" ou ''. */
function cicloDaFatura(titulo) {
  const t = semAcento(`${titulo.descricao || ''} ${titulo.parte || ''}`);
  for (const m of t.matchAll(/([a-z]+)\s*\/\s*(\d{4})/g)) { const i = MESES.indexOf(m[1]); if (i >= 0) return `${m[2]}-${String(i + 1).padStart(2, '0')}`; }
  let m;
  m = t.match(/\b(\d{1,2})\s*\/\s*(\d{4})\b/);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return `${m[2]}-${String(Number(m[1])).padStart(2, '0')}`;
  return '';
}

/**
 * É fatura do cartão (e não compra no cartão): o fornecedor ou a descrição citam "cartão de crédito" E há marca de fatura
 * (mês/ano no nome ou categoria 6.4.x). Compra no cartão tem o banco = caixa Cartão e fornecedor de verdade (ex.: GOL, GitHub).
 */
function ehFaturaCartao(titulo) {
  if (!titulo) return false;
  const texto = semAcento(`${titulo.descricao || ''} ${titulo.parte || ''}`);
  if (!/cartao de credito|cartoes de credito/.test(texto)) return false;
  if (ehCaixaCartao(titulo.banco)) return false; // lançada dentro do caixa Cartão: é compra
  return !!cicloDaFatura(titulo) || /^6\.4\./.test(codigoCategoria(titulo.categoria)) || /fatura/.test(texto);
}

/** Compras do caixa Cartão (já pagas no caixa) de um conjunto de títulos. Sem o campo do banco nos títulos, devolve disponivel:false. */
function comprasDoCaixaCartao(titulos) {
  const lista = titulos || [];
  const temBanco = lista.some((t) => t.banco);
  if (!temBanco) return { disponivel: false, compras: [] };
  return { disponivel: true, compras: lista.filter((t) => !t.lixeira && !t.estornado && ehCaixaCartao(t.banco)) };
}

const mesDe = (iso) => String(iso || '').slice(0, 7);
/** Compras do caixa Cartão que vencem no mês do ciclo da fatura (AAAA-MM). */
const comprasDoCiclo = (compras, ciclo) => (compras || []).filter((c) => mesDe(c.vencimento) === ciclo);

/**
 * Confere a fatura: o ciclo é o mês do nome da fatura (ex.: NOVEMBRO/2026); as compras do ciclo são as do caixa Cartão com
 * competência/vencimento naquele mês. A conferência é um SINAL (diferença pode ser juros, IOF, anuidade, estorno, compra baixada em outra data).
 * @returns {{ situacao, resumo, checks, comprasCentavos, faturaCentavos, quantidade }}
 */
function conferirFaturaCartao(fatura, comprasInfo) {
  const checks = [];
  checks.push({ nome: 'Fatura do cartão', ok: true, texto: 'Aprovação única: a Diretoria decide o valor total da fatura; as compras ficam na lista à parte.' });
  const cod = codigoCategoria(fatura.categoria);
  if (/^6\.4\.1$/.test(cod)) checks.push({ nome: 'Categoria da fatura', ok: null, texto: 'A fatura está como despesa (6.4.1): duplica a compra no DRE. No processo novo ela é transferência entre contas (6.4.3).' });
  else if (cod === '6.4.3') checks.push({ nome: 'Categoria da fatura', ok: true, texto: 'Transferência entre contas (6.4.3): não duplica o DRE.' });
  else checks.push({ nome: 'Categoria da fatura', ok: null, texto: `Categoria ${cod || 'sem código'}: conferir se é transferência entre contas (6.4.3).` });

  const ciclo = cicloDaFatura(fatura);
  let comprasCentavos = null; let quantidade = 0;
  if (!comprasInfo || !comprasInfo.disponivel) {
    checks.push({ nome: 'Compras do ciclo', ok: null, texto: 'Ainda não dá para somar as compras do caixa Cartão: o OPP não trouxe o banco nos títulos lidos. Conferir no extrato do caixa Cartão.' });
  } else if (!ciclo) {
    checks.push({ nome: 'Compras do ciclo', ok: null, texto: 'Não consegui identificar o mês da fatura no nome. Conferir no extrato do caixa Cartão.' });
  } else {
    const doCiclo = comprasDoCiclo(comprasInfo.compras, ciclo);
    quantidade = doCiclo.length;
    comprasCentavos = doCiclo.reduce((s, c) => s + (c.valor || 0), 0);
    const dif = fatura.valor - comprasCentavos;
    if (quantidade === 0) checks.push({ nome: 'Compras do ciclo', ok: null, texto: `Nenhuma compra do caixa Cartão em ${ciclo.split('-').reverse().join('/')} na leitura do OPP. Conferir no extrato.` });
    else if (Math.abs(dif) <= TOLERANCIA_CENT) checks.push({ nome: 'Compras do ciclo', ok: true, texto: `${quantidade} compra(s) somam ${reais(comprasCentavos)}, o valor da fatura.` });
    else checks.push({ nome: 'Compras do ciclo', ok: null, texto: `${quantidade} compra(s) somam ${reais(comprasCentavos)}; a fatura é ${reais(fatura.valor)} (diferença ${reais(dif)}). Pode ser juros, IOF, anuidade, estorno ou compra baixada em outra data: conferir no extrato.` });
  }
  const diverge = checks.filter((k) => k.ok === false); const atencao = checks.filter((k) => k.ok === null);
  const situacao = diverge.length ? 'DIVERGE' : atencao.length ? 'ATENCAO' : 'CONFERE';
  const resumo = situacao === 'CONFERE' ? 'Fatura do cartão: confere com as compras do ciclo.' : 'Fatura do cartão: ' + (diverge.concat(atencao)).map((k) => k.nome).join(', ') + ': conferir.';
  return { situacao, resumo, checks, tipo: 'FATURA_CARTAO', faturaCentavos: fatura.valor, comprasCentavos, quantidade, ciclo };
}

/**
 * Conferência mensal só leitura: para cada mês, soma das compras do caixa Cartão, fatura(s) lançada(s) e se a fatura está como despesa (duplicidade).
 * `titulos`: títulos a pagar normalizados (com `banco`). Devolve linhas por mês, mais recentes primeiro.
 */
function conferenciaMensalCartao(titulos) {
  const info = comprasDoCaixaCartao(titulos);
  const faturas = (titulos || []).filter((t) => !t.lixeira && !t.estornado && ehFaturaCartao(t));
  const meses = new Map();
  const linha = (m) => { if (!meses.has(m)) meses.set(m, { mes: m, comprasCentavos: 0, comprasQtd: 0, faturaCentavos: 0, faturasQtd: 0, faturaComoDespesaCentavos: 0 }); return meses.get(m); };
  if (info.disponivel) for (const c of info.compras) { const l = linha(mesDe(c.vencimento)); l.comprasCentavos += c.valor; l.comprasQtd += 1; }
  for (const f of faturas) {
    const m = cicloDaFatura(f) || mesDe(f.vencimento); const l = linha(m);
    l.faturaCentavos += f.valor; l.faturasQtd += 1;
    if (/^6\.4\.1$/.test(codigoCategoria(f.categoria))) l.faturaComoDespesaCentavos += f.valor;
  }
  const linhas = [...meses.values()].filter((l) => l.mes).sort((a, b) => b.mes.localeCompare(a.mes)).map((l) => ({ ...l, diferencaCentavos: l.faturaCentavos - l.comprasCentavos }));
  return { comprasDisponivel: info.disponivel, linhas, duplicadoCentavos: linhas.reduce((s, l) => s + l.faturaComoDespesaCentavos, 0) };
}

/**
 * Lista das compras de uma fatura, para a Diretoria abrir à parte (a aprovação é uma linha só). Ordenada por data e valor decrescente.
 * @returns {{ disponivel, ciclo, faturaCentavos, totalCentavos, quantidade, compras: [{ id, data, fornecedor, descricao, categoria, valorCentavos }] }}
 */
function comprasDaFatura(fatura, comprasInfo) {
  const ciclo = cicloDaFatura(fatura);
  const base = { ciclo, faturaCentavos: fatura.valor };
  if (!comprasInfo || !comprasInfo.disponivel) return { ...base, disponivel: false, motivo: 'O OPP não trouxe o banco nos títulos lidos: não dá para separar as compras do caixa Cartão. Veja o extrato do caixa Cartão no OPP.', totalCentavos: 0, quantidade: 0, compras: [] };
  if (!ciclo) return { ...base, disponivel: false, motivo: 'Não consegui identificar o mês da fatura no nome. Veja o extrato do caixa Cartão no OPP.', totalCentavos: 0, quantidade: 0, compras: [] };
  const compras = comprasDoCiclo(comprasInfo.compras, ciclo)
    .map((c) => ({ id: c.id, data: c.vencimento, fornecedor: c.parte, descricao: c.descricao, categoria: c.categoria, valorCentavos: c.valor }))
    .sort((a, b) => String(a.data).localeCompare(String(b.data)) || b.valorCentavos - a.valorCentavos);
  return { ...base, disponivel: true, totalCentavos: compras.reduce((s, c) => s + c.valorCentavos, 0), quantidade: compras.length, compras };
}

module.exports = { comprasDaFatura, comprasDoCiclo, ehCaixaCartao, ehFaturaCartao, cicloDaFatura, codigoCategoria, comprasDoCaixaCartao, conferirFaturaCartao, conferenciaMensalCartao };
