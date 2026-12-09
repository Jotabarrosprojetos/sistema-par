// Fluxo do cartão de crédito (09/12/2026): fatura não é terceirização, aprovação única, conferência com as compras do caixa Cartão. node --test
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/utils/cartaoCredito');
const { conferirPagamento } = require('../src/utils/conferenciaPagamento');
const R = require('../src/utils/reuniaoDiretoria');

const raw = (id, nome, valor, venc, extra = {}) => R.normalizarTitulo({ id_conta_pag: id, nome_conta: nome, valor_pag: valor, vencimento_pag: venc, nome_fornecedor: extra.forn || '', categoria_pag: extra.cat || '', nome_banco: extra.banco || '', liquidado_pag: extra.liq || 'Nao', id_pedido: extra.oc || '' }, 'pagar');
const fatura = (cat = '6.4.1. Cartão', extra = {}) => raw(1, 'CARTÃO DE CRÉDITO - NOVEMBRO/2026', 21152.94, '2026-12-02', { forn: 'CARTaO DE CRÉDITO - ITAU', cat, oc: '555', ...extra });
const compra = (id, valor, venc, forn = 'GOL LINHAS AEREAS') => raw(id, 'VIAGEM', valor, venc, { forn, cat: '3.4.1. Viagens', banco: 'CARTÃO DE CRÉDITO', liq: 'Sim' });

test('reconhece a fatura pelo nome e pelo mês/ano; compra no caixa Cartão não é fatura', () => {
  assert.equal(C.ehFaturaCartao(fatura()), true);
  assert.equal(C.cicloDaFatura(fatura()), '2026-11');
  assert.equal(C.ehFaturaCartao(compra(2, 100, '2026-11-10')), false);
  assert.equal(C.ehFaturaCartao(raw(3, 'ASSINATURA GITHUB', 65.88, '2026-11-10', { forn: 'GitHub' })), false);
});

test('fatura com ordem de compra não cai como "não bate" por falta de contrato de terceirização', () => {
  const r = conferirPagamento(fatura(), { contratos: [], titulosPagar: [fatura()] });
  assert.equal(r.tipo, 'FATURA_CARTAO');
  assert.notEqual(r.situacao, 'DIVERGE');
});

test('fatura como despesa 6.4.1 pede atenção (duplica o DRE); como transferência 6.4.3 não', () => {
  const compras = [compra(2, 10000, '2026-11-05'), compra(3, 11152.94, '2026-11-20')];
  const a = C.conferirFaturaCartao(fatura('6.4.1. X'), C.comprasDoCaixaCartao([...compras, fatura()]));
  assert.equal(a.situacao, 'ATENCAO');
  assert.ok(a.checks.find((k) => k.nome === 'Categoria da fatura').ok === null);
  const b = C.conferirFaturaCartao(fatura('6.4.3. Transferências entre Contas Bancárias'), C.comprasDoCaixaCartao(compras));
  assert.equal(b.situacao, 'CONFERE');
  assert.equal(b.comprasCentavos, 2115294); assert.equal(b.quantidade, 2);
});

test('diferença entre fatura e compras vira sinal com o valor, sem travar', () => {
  const r = C.conferirFaturaCartao(fatura('6.4.3. T'), C.comprasDoCaixaCartao([compra(2, 20000, '2026-11-05')]));
  assert.equal(r.situacao, 'ATENCAO');
  assert.match(r.checks.find((k) => k.nome === 'Compras do ciclo').texto, /diferença/);
});

test('sem o banco nos títulos lidos, a soma das compras fica indisponível e diz isso', () => {
  const r = C.conferirFaturaCartao(fatura('6.4.3. T'), C.comprasDoCaixaCartao([fatura('6.4.3. T')]));
  assert.equal(r.situacao, 'ATENCAO');
  assert.match(r.checks.find((k) => k.nome === 'Compras do ciclo').texto, /não trouxe o banco/);
  assert.equal(r.comprasCentavos, null);
});

test('conferência mensal: compras por mês, fatura e quanto está como despesa', () => {
  const t = [compra(2, 100, '2026-11-05'), compra(3, 50.5, '2026-11-20'), compra(4, 70, '2026-10-02'), fatura()];
  const m = C.conferenciaMensalCartao(t);
  assert.equal(m.comprasDisponivel, true);
  const nov = m.linhas.find((l) => l.mes === '2026-11');
  assert.equal(nov.comprasCentavos, 15050); assert.equal(nov.faturaCentavos, 2115294); assert.equal(nov.faturaComoDespesaCentavos, 2115294);
  assert.equal(m.duplicadoCentavos, 2115294);
  assert.equal(m.linhas[0].mes, '2026-11'); // mais recente primeiro
});

test('título normalizado traz o banco quando o OPP envia e vazio quando não envia', () => {
  assert.equal(compra(9, 1, '2026-11-01').banco, 'CARTÃO DE CRÉDITO');
  assert.equal(fatura().banco, '');
});

test('casos negativos: cartão sem "de crédito", fornecedor com "fatura" e "cartão" soltos', () => {
  assert.equal(C.ehFaturaCartao(raw(10, 'CARTÃO BNDES - PARCELA', 100, '2026-11-10', { forn: 'BNDES' })), false);
  assert.equal(C.ehFaturaCartao(raw(11, 'Fatura Enel paga no cartão', 100, '2026-11-10', { forn: 'Enel' })), false);
});

test('ciclo: março com acento, "11/2026" e texto com outra barra antes', () => {
  assert.equal(C.cicloDaFatura(raw(12, 'CARTÃO DE CRÉDITO - MARÇO/2026', 1, '2026-04-02')), '2026-03');
  assert.equal(C.cicloDaFatura(raw(13, 'CARTÃO DE CRÉDITO 11/2026', 1, '2026-12-02')), '2026-11');
  assert.equal(C.cicloDaFatura(raw(14, 'NF/2026 CARTÃO DE CRÉDITO - NOVEMBRO/2026', 1, '2026-12-02')), '2026-11');
});

test('compra estornada ou na lixeira não entra na soma; formato "21.152,94" do OPP vira centavos', () => {
  const est = R.normalizarTitulo({ id_conta_pag: 20, nome_conta: 'X', valor_pag: '100,00', vencimento_pag: '2026-11-05', nome_banco: 'CARTÃO DE CRÉDITO', situacao: 'Conta estornada.' }, 'pagar');
  const lix = R.normalizarTitulo({ id_conta_pag: 21, nome_conta: 'X', valor_pag: '100,00', vencimento_pag: '2026-11-05', nome_banco: 'CARTÃO DE CRÉDITO', lixeira: 'Sim' }, 'pagar');
  assert.equal(C.comprasDoCaixaCartao([est, lix, compra(22, 50, '2026-11-06')]).compras.length, 1);
  const f = R.normalizarTitulo({ id_conta_pag: 23, nome_conta: 'CARTÃO DE CRÉDITO - NOVEMBRO/2026', valor_pag: '21.152,94', vencimento_pag: '2026-12-02', categoria_pag: '6.4.3. T' }, 'pagar');
  assert.equal(f.valor, 2115294);
});

test('banco do OPP também pelo nome_banco_cad', () => {
  assert.equal(R.normalizarTitulo({ id_conta_pag: 30, nome_banco_cad: 'CARTÃO DE CRÉDITO' }, 'pagar').banco, 'CARTÃO DE CRÉDITO');
});

test('lista das compras da fatura: só as do ciclo, em ordem de data, com a soma', () => {
  const t = [compra(2, 100, '2026-11-20', 'GOL'), compra(3, 50.5, '2026-11-05', 'GitHub'), compra(4, 70, '2026-10-02', 'Outro mês'), fatura()];
  const r = C.comprasDaFatura(fatura(), C.comprasDoCaixaCartao(t));
  assert.equal(r.disponivel, true); assert.equal(r.ciclo, '2026-11'); assert.equal(r.quantidade, 2);
  assert.deepEqual(r.compras.map((x) => x.fornecedor), ['GitHub', 'GOL']);
  assert.equal(r.totalCentavos, 15050); assert.equal(r.faturaCentavos, 2115294);
});

test('lista das compras indisponível sem o banco nos títulos ou sem o mês no nome, e diz por quê', () => {
  const sem = C.comprasDaFatura(fatura(), C.comprasDoCaixaCartao([fatura()]));
  assert.equal(sem.disponivel, false); assert.match(sem.motivo, /não trouxe o banco/);
  const semMes = raw(40, 'CARTÃO DE CRÉDITO - ITAÚ FATURA', 100, '2026-12-02', { forn: 'X' });
  const r = C.comprasDaFatura(semMes, C.comprasDoCaixaCartao([compra(41, 1, '2026-11-01')]));
  assert.equal(r.disponivel, false); assert.match(r.motivo, /mês da fatura/);
});
