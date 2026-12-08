// Custo de produção (Custo Direto) = terceirizados + equipe + despesas internas + despesas gerais; teto de 30% do contrato (Beto, 08/12/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const path = require('node:path');
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', new Proxy({}, { get: () => async () => [] }));
const { calcularTotais } = require('../src/routes/planejamento');

test('custo de produção soma as quatro parcelas e o teto de 30% vale sobre o total', () => {
  const base = { valorContrato: '100000,00', terceirizados: [{ custo: '10000,00' }], equipe: [{ horas: '100', mediaHora: '100,00' }], despesasInternas: [{ custo: '5000,00' }], despesas: [{ valor: '5000,00' }] };
  const t = calcularTotais(base);
  assert.equal(t.custoProducao, 30000);
  assert.equal(t.custoProducaoPerc, 30);
  assert.equal(t.custoProducaoUltrapassou, false, '30% exato passa');
  const mais = calcularTotais({ ...base, despesas: [{ valor: '5000,01' }] });
  assert.equal(mais.custoProducaoUltrapassou, true, 'as despesas gerais agora contam para o teto');
  const sem = calcularTotais({ ...base, despesasInternas: [] });
  assert.equal(sem.custoProducao, 25000);
});

test('o lucro do servidor desconta as despesas internas (igual à tela)', () => {
  const t = calcularTotais({ valorContrato: '100000,00', despesasInternas: [{ custo: '10000,00' }] });
  assert.equal(t.totalCustos, 10000);
});

test('o alerta usa a mesma conta do planejamento (quatro parcelas, hora do plano, vazia = 36,40)', () => {
  const { custoProducaoDoPlano } = require('../src/services/alertService');
  const planos = [
    { valorContrato: '100000,00', terceirizados: [{ custo: '10000,00' }], equipe: [{ horas: '100', mediaHora: '100,00' }], despesasInternas: [{ custo: '5000,00' }], despesas: [{ valor: '5000,00' }] },
    { valorContrato: '50000,00', equipe: [{ horas: '10' }, { horas: '20', mediaHora: '50,00' }], despesas: [{ valor: '1.234,56' }] },
    { valorContrato: '1000,00' },
  ];
  for (const p of planos) {
    assert.equal(Math.round(custoProducaoDoPlano(p) * 100), Math.round(calcularTotais(p).custoProducao * 100));
  }
  assert.equal(custoProducaoDoPlano(planos[1]), 10 * 36.4 + 1000 + 1234.56);
});
