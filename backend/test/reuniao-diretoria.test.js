// Lógica da reunião da diretoria (Beto, 01/12/2026): blocos a pagar, a receber, período e balanço do mês seguinte. node --test
const test = require('node:test');
const assert = require('node:assert');
const R = require('../src/utils/reuniaoDiretoria');

const HOJE = '2026-12-01'; // terça-feira

// Títulos no formato em que a API do OPP devolve (campos reais usados pelo Par).
const pag = (id, venc, fornecedor, valor, extra = {}) => ({ id_conta_pag: id, vencimento_pag: venc, nome_fornecedor: fornecedor, valor_pag: valor, liquidado_pag: 'Nao', nome_conta: 'Conta ' + id, observacoes_pag: 'Ordem nro. ' + id, lixeira: 'Nao', ...extra });
const rec = (id, venc, cliente, valor, extra = {}) => ({ id_conta_rec: id, vencimento_rec: venc, nome_cliente: cliente, valor_rec: valor, liquidado_rec: 'Nao', nome_conta: 'NF ' + id, observacoes_rec: 'OS nro. ' + id, lixeira: 'Nao', ...extra });
const P = (arr) => arr.map((r) => R.normalizarTitulo(r, 'pagar'));
const C = (arr) => arr.map((r) => R.normalizarTitulo(r, 'receber'));

test('datas: aceita ISO, BR e com hora; período padrão é uma semana a partir de hoje', () => {
  assert.equal(R.dataISO('2026-12-04'), '2026-12-04');
  assert.equal(R.dataISO('2026-12-04T09:00:00'), '2026-12-04');
  assert.equal(R.dataISO('04/12/2026'), '2026-12-04');
  assert.equal(R.dataISO(''), '');
  assert.equal(R.dataISO('lixo'), '');
  assert.deepEqual(R.periodoPadrao(HOJE), { de: '2026-12-01', ate: '2026-12-07' });
  assert.equal(R.diasEntre('2025-01-20', '2026-12-01'), 680, 'os 680 dias da NF 225 de General Sampaio');
});

test('normalizar: dinheiro em centavos, BR e EN; baixa parcial deixa o resto em aberto', () => {
  const [a, b, c] = P([pag('1', '2026-12-04', 'FORN', '13.000,00'), pag('2', '2026-12-04', 'FORN', 13000.5), pag('3', '2026-12-04', 'FORN', '116.246,00', { valor_baixa: '106.000,00' })]);
  assert.equal(a.valor, 1300000);
  assert.equal(a.aberto, 1300000);
  assert.equal(b.valor, 1300050);
  assert.equal(c.aberto, 1024600, 'original 116.246,00 e baixado 106.000,00: sobra R$ 10.246,00 (caso Croatá)');
  const [l] = P([pag('4', '2026-12-04', 'FORN', '100,00', { liquidado_pag: 'Sim', valor_pago: '100,00' })]);
  assert.equal(l.aberto, 0);
  assert.equal(l.liquidado, true);
  assert.equal(P([{}])[0].id, '', 'sem id não vira "undefined"');
});

test('a pagar: o período, o atrasado, o mês e o total por dia; lixeira, liquidado e investimento ficam de fora', () => {
  const t = P([
    pag('a', '2026-11-27', 'TOK LIMP', '205,50'),                      // atrasada
    pag('b', '2026-12-02', 'CARTÃO DE CRÉDITO', '21.152,94'),         // no período
    pag('c', '2026-12-04', 'FOLHA DE PAGAMENTO', '66.457,31'),
    pag('d', '2026-12-04', 'CLAUDIO', '13.000,00'),
    pag('e', '2026-12-20', 'FORNECEDOR LONGE', '1.000,00'),             // fora do período, dentro do mês
    pag('f', '2026-12-03', 'ITAÚ INVESTIMENTO', '50.000,00'),           // sai da lista
    pag('g', '2026-12-03', 'LIXO', '999,00', { lixeira: 'Sim' }),
    pag('h', '2026-12-03', 'JÁ PAGO', '300,00', { liquidado_pag: 'Sim', valor_pago: '300,00' }),
  ]);
  const r = R.montarPagar(t, { hoje: HOJE, de: '2026-12-01', ate: '2026-12-07', ignorarFornecedores: ['itau investimento'] });
  assert.deepEqual(r.noPeriodo.map((x) => x.id), ['b', 'd', 'c'], 'por vencimento e, no mesmo dia, por fornecedor (CLAUDIO antes de FOLHA)');
  assert.deepEqual(r.atrasadas.map((x) => x.id), ['a']);
  assert.equal(r.atrasadas[0].diasAtraso, 4);
  assert.equal(r.totais.noPeriodo, 2115294 + 6645731 + 1300000);
  assert.equal(r.totais.atrasadas, 20550);
  assert.equal(r.totais.mesInteiro, 20550 * 0 + 2115294 + 6645731 + 1300000 + 100000, 'o mês de dezembro: só os de 2026-12 (a de 27/11 é de novembro)');
  assert.deepEqual(r.porDia.map((g) => [g.data, g.itens.length]), [['2026-12-02', 1], ['2026-12-04', 2]]);
  assert.equal(r.porDia[1].total, 6645731 + 1300000);
});

test('período maior (viagem): duas semanas trazem mais títulos; o atrasado não depende do período', () => {
  const t = P([pag('a', '2026-12-10', 'X', '100,00'), pag('b', '2026-11-20', 'Y', '50,00')]);
  const curto = R.montarPagar(t, { hoje: HOJE, de: '2026-12-01', ate: '2026-12-07' });
  const longo = R.montarPagar(t, { hoje: HOJE, de: '2026-12-01', ate: '2026-12-14' });
  assert.equal(curto.noPeriodo.length, 0);
  assert.equal(longo.noPeriodo.length, 1);
  assert.equal(curto.atrasadas.length, 1);
  assert.equal(longo.atrasadas.length, 1);
});

test('a receber: atrasado agrupado por cliente (maior primeiro), dias do mais antigo, baixa parcial e próximos meses', () => {
  const t = C([
    rec('225', '2025-01-20', 'PREFEITURA GENERAL SAMPAIO', '25.650,00'),
    rec('224', '2025-01-20', 'PREFEITURA GENERAL SAMPAIO', '49.412,00'),
    rec('410', '2025-06-30', 'PREFEITURA CROATÁ', '116.246,00', { valor_baixa: '106.000,00' }),
    rec('500', '2026-12-03', 'PREFEITURA CARIDADE', '7.840,00'),
    rec('600', '2026-12-28', 'PREFEITURA IPU', '62.510,00'),
    rec('601', '2027-01-15', 'PREFEITURA IPU', '10.000,00'),
    rec('900', '2026-10-01', 'JÁ RECEBIDO', '5.000,00', { liquidado_rec: 'Sim', valor_pago: '5.000,00' }),
  ]);
  const r = R.montarReceber(t, { hoje: HOJE, de: '2026-12-01', ate: '2026-12-07' });
  assert.deepEqual(r.atrasadoPorCliente.map((g) => g.cliente), ['PREFEITURA GENERAL SAMPAIO', 'PREFEITURA CROATÁ']);
  assert.equal(r.atrasadoPorCliente[0].total, 2565000 + 4941200);
  assert.equal(r.atrasadoPorCliente[0].qtd, 2);
  assert.equal(r.atrasadoPorCliente[0].maisAntigoDias, 680);
  assert.equal(r.atrasadoPorCliente[1].total, 1024600, 'Croatá: só o que falta receber');
  assert.deepEqual(r.noPeriodo.map((x) => x.id), ['500']);
  assert.deepEqual(r.proximosMeses, [{ mes: '2026-12', total: 784000 + 6251000 }, { mes: '2027-01', total: 1000000 }]);
  assert.equal(r.totais.atrasado, 2565000 + 4941200 + 1024600);
  assert.equal(r.totais.clientesAtrasados, 2);
});

test('balanço do mês seguinte e última reunião do mês', () => {
  const pagar = P([pag('a', '2027-01-05', 'F', '1.000,00'), pag('b', '2026-12-30', 'G', '500,00')]);
  const receber = C([rec('c', '2027-01-20', 'H', '4.000,00'), rec('d', '2026-12-10', 'I', '700,00')]);
  const b = R.proximoMes(pagar, receber, '2026-12-29');
  assert.deepEqual([b.mes, b.pagar, b.receber, b.saldo], ['2027-01', 100000, 400000, 300000]);
  assert.equal(R.ultimaReuniaoDoMes('2026-12-29'), true);
  assert.equal(R.ultimaReuniaoDoMes('2026-12-01'), false);
  assert.equal(R.ultimaReuniaoDoMes('2026-12-22'), false, 'terça 22: a próxima reunião (29) ainda é de dezembro');
  assert.equal(R.ultimaReuniaoDoMes('2026-12-30'), true);
});

test('período que começa depois de hoje: o que vence entre hoje e o início aparece à parte, não some', () => {
  const t = P([pag('a', '2026-12-03', 'X', '100,00'), pag('b', '2026-12-09', 'Y', '200,00'), pag('c', '2026-11-20', 'Z', '50,00')]);
  const r = R.montarPagar(t, { hoje: HOJE, de: '2026-12-08', ate: '2026-12-14' });
  assert.deepEqual(r.noPeriodo.map((x) => x.id), ['b']);
  assert.deepEqual(r.antesDoPeriodo.map((x) => x.id), ['a'], 'vence em 03/12, entre hoje (01/12) e o início (08/12)');
  assert.deepEqual(r.atrasadas.map((x) => x.id), ['c']);
  assert.equal(r.totais.qtdAntesDoPeriodo, 1);
  assert.equal(r.totais.antesDoPeriodo, 10000);
  const normal = R.montarPagar(t, { hoje: HOJE, de: HOJE, ate: '2026-12-07' });
  assert.deepEqual(normal.antesDoPeriodo, [], 'período que começa hoje não tem "antes"');
});

test('contas a receber: a NF vem do texto do título; n_documento_rec ("OS - parcela") não é NF (10/12/2026)', () => {
  const { normalizarTitulo, nfDoTexto } = require('../src/utils/reuniaoDiretoria');
  assert.equal(nfDoTexto('3ª MEDIÇÃO - NF_Nº 009'), '009');
  assert.equal(nfDoTexto('1ª MEDIÇÃO - NF_ Nº 12'), '12');
  assert.equal(nfDoTexto('PLANO DE TRABALHO - NF_Nº 13'), '13');
  assert.equal(nfDoTexto('NF 417'), '417');
  assert.equal(nfDoTexto('10ª MEDIÇÃO - NF_Nº'), '', 'NF_Nº sem número = a faturar');
  assert.equal(nfDoTexto('12ª MEDIÇÃO*'), '', 'MEDIÇÃO* = a faturar');
  assert.equal(nfDoTexto('INFRAESTRUTURA 12'), '', 'NF dentro de palavra não conta');
  assert.equal(nfDoTexto(''), '');
  const base = { id_conta_rec: '1', vencimento_rec: '2026-12-11', valor_rec: '100,00', nome_cliente: 'CLIENTE', n_documento_rec: '207 - 1' };
  assert.equal(normalizarTitulo({ ...base, nome_conta: '10ª MEDIÇÃO - NF_Nº' }, 'receber').nrNF, '', 'o documento "207 - 1" não vira NF');
  assert.equal(normalizarTitulo({ ...base, nome_conta: '3ª MEDIÇÃO - NF_Nº 009' }, 'receber').nrNF, '009');
});
