// Resumo da lista do Extrato por Projeto (30/11/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
const { resumoFinanceiro, alertasDoProjeto } = require('../src/utils/extratoResumo');

const tx = (tipo, situacao, valor) => ({ tipo, situacao, valor });

test('recebido, a receber, pago e a pagar separam o liquidado do lançado em aberto', () => {
  const r = resumoFinanceiro([
    tx('Receita', 'Liquidado', 1000), tx('Receita', 'Aberto', 500), tx('Receita', 'Liquidado', 250.5),
    tx('Despesa', 'Liquidado', 400), tx('Despesa', 'Aberto', 300),
  ], 5000);
  assert.deepStrictEqual([r.recebido, r.aReceber, r.pago, r.aPagar], [1250.5, 500, 400, 300]);
  assert.equal(r.receitasLancadas, 1750.5);
});

test('margem efetivada é só sobre o recebido e o pago; sem recebido não há margem (o Túnel não tem 69%)', () => {
  const r = resumoFinanceiro([tx('Receita', 'Liquidado', 1000), tx('Despesa', 'Liquidado', 250), tx('Despesa', 'Aberto', 9999)], 5000);
  assert.equal(r.margemEfetivada, 75);
  const semRecebido = resumoFinanceiro([tx('Receita', 'Aberto', 1830307), tx('Despesa', 'Liquidado', 100)], 1813616);
  assert.equal(semRecebido.margemEfetivada, null);
  assert.equal(semRecebido.recebido, 0);
});

test('valor com centavos não vira erro de ponto flutuante', () => {
  const r = resumoFinanceiro([tx('Receita', 'Liquidado', 0.1), tx('Receita', 'Liquidado', 0.2)], 100);
  assert.equal(r.recebido, 0.3);
});

test('alertas: sem centro de custo, sem plano e receita acima do contrato', () => {
  assert.deepStrictEqual(alertasDoProjeto({ ccLigado: false, temPlano: false, receitasLancadas: 0, valorContrato: 1000 }), ['sem_centro_de_custo', 'sem_plano']);
  assert.deepStrictEqual(alertasDoProjeto({ ccLigado: true, temPlano: true, receitasLancadas: 1830307, valorContrato: 1813616 }), ['receita_acima_do_contrato']);
  assert.deepStrictEqual(alertasDoProjeto({ ccLigado: true, temPlano: true, receitasLancadas: 1000, valorContrato: 1000 }), []);
  // arredondamento de centavos não gera alarme
  assert.deepStrictEqual(alertasDoProjeto({ ccLigado: true, temPlano: true, receitasLancadas: 1000.4, valorContrato: 1000 }), []);
});

test('recebido usa a baixa de fato (parcial ou com desconto) e cancelada não conta', () => {
  const r = resumoFinanceiro([
    { tipo: 'Receita', situacao: 'Liquidado', valor: 1000, valorBaixado: 950 },
    { tipo: 'Receita', situacao: 'Liquidado', valor: 500 },
    { tipo: 'Receita', situacao: 'Cancelado', valor: 777 },
    { tipo: 'Despesa', situacao: 'Cancelada', valor: 333 },
  ], 5000);
  assert.deepStrictEqual([r.recebido, r.aReceber, r.pago, r.aPagar], [1450, 0, 0, 0]);
});

test('valor em texto BR ou EN é lido pelo parseDinheiro nas quatro leituras da rota', () => {
  const { parseDinheiro } = require('../src/utils/dinheiro');
  assert.equal(parseDinheiro('1.800,00'), 1800);
  assert.equal(parseDinheiro('201199.69'), 201199.69);
  const fs = require('fs'); const path = require('path');
  const opp = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'opp.js'), 'utf8');
  const ini = opp.indexOf('const normReceita = (r) => {', opp.indexOf("router.get('/extrato-por-projeto'"));
  const trecho = opp.slice(ini, opp.indexOf('const todasTxs', ini));
  assert.ok(trecho.length > 500);
  assert.doesNotMatch(trecho, /parseFloat[(]/);
});

test('a rota da lista usa o resumo e o devolve junto com os campos antigos', () => {
  const fs = require('fs'); const path = require('path');
  const opp = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'opp.js'), 'utf8');
  assert.match(opp, /resumoFinanceiro\(txs, valorGlobalNum\)/);
  assert.match(opp, /alertasDoProjeto\(/);
  assert.match(opp, /margemReal: margemReal !== null/); // campo antigo continua
});
