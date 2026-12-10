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
const { regrasDoPlano } = require('../src/utils/regrasPlanejamento');
const V1 = regrasDoPlano('2026-12-01'); // plano criado antes de 10/12/2026: regra antiga (30%, despesas gerais dentro do custo direto)

test('custo de produção soma as quatro parcelas e o teto de 30% vale sobre o total', () => {
  const base = { valorContrato: '100000,00', terceirizados: [{ custo: '10000,00' }], equipe: [{ horas: '100', mediaHora: '100,00' }], despesasInternas: [{ custo: '5000,00' }], despesas: [{ valor: '5000,00' }] };
  const t = calcularTotais(base, V1);
  assert.equal(t.custoProducao, 30000);
  assert.equal(t.custoProducaoPerc, 30);
  assert.equal(t.custoProducaoUltrapassou, false, '30% exato passa');
  const mais = calcularTotais({ ...base, despesas: [{ valor: '5000,01' }] }, V1);
  assert.equal(mais.custoProducaoUltrapassou, true, 'as despesas gerais agora contam para o teto');
  const sem = calcularTotais({ ...base, despesasInternas: [] }, V1);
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
    assert.equal(Math.round(custoProducaoDoPlano(p) * 100), Math.round(calcularTotais(p, V1).custoProducao * 100));
  }
  assert.equal(custoProducaoDoPlano(planos[1]), 10 * 36.4 + 1000 + 1234.56);
});

test('regras por data de criação do plano (Beto, 10/12/2026): v1 antes de 10/12, v2 até 31/12, v3 com margem de 25% em 2027', () => {
  assert.deepEqual(regrasDoPlano('2026-12-09T23:00:00Z'), { versao: 'v1', margemMinima: 23, tetoCustoProducao: 30, despesasGeraisNoCustoDireto: true, tetoDespesasGerais: 7.5 });
  assert.deepEqual(regrasDoPlano('2026-12-10T08:00:00Z'), { versao: 'v2', margemMinima: 23, tetoCustoProducao: 36, despesasGeraisNoCustoDireto: false, tetoDespesasGerais: 2 });
  assert.equal(regrasDoPlano('2026-12-31').margemMinima, 23);
  assert.deepEqual(regrasDoPlano('2027-01-01'), { versao: 'v3', margemMinima: 25, tetoCustoProducao: 36, despesasGeraisNoCustoDireto: false, tetoDespesasGerais: 2 });
  assert.equal(regrasDoPlano(null, '2027-03-05').margemMinima, 25, 'sem data = plano novo, vale a regra do dia');
  assert.equal(regrasDoPlano('lixo', '2026-12-20').versao, 'v1', 'data ilegível em plano existente = regra antiga');
});

test('plano novo (v2): custos diretos até 36% sem as despesas gerais; despesas gerais até 2% (Reserva de Contingência)', () => {
  const V2 = regrasDoPlano('2026-12-15');
  const base = { valorContrato: '100000,00', terceirizados: [{ custo: '20000,00' }], equipe: [{ horas: '100', mediaHora: '100,00' }], despesasInternas: [{ custo: '6000,00' }] };
  const t = calcularTotais(base, V2);
  assert.equal(t.custoProducao, 36000);
  assert.equal(t.custoProducaoUltrapassou, false, '36% exato passa');
  assert.equal(calcularTotais({ ...base, despesasInternas: [{ custo: '6000,01' }] }, V2).custoProducaoUltrapassou, true);
  // despesas gerais ficam fora do custo direto, mas contam no lucro
  const comGerais = calcularTotais({ ...base, despesas: [{ valor: '2000,00' }] }, V2);
  assert.equal(comGerais.custoProducao, 36000, 'despesas gerais não entram nos 36%');
  assert.equal(comGerais.despesasGeraisUltrapassou, false, '2% exato passa');
  assert.equal(comGerais.totalCustos, 38000, 'mas descontam do lucro');
  assert.equal(calcularTotais({ ...base, despesas: [{ valor: '2000,01' }] }, V2).despesasGeraisUltrapassou, true);
  // plano antigo: não há trava de despesas gerais no servidor
  assert.equal(calcularTotais({ ...base, despesas: [{ valor: '9000,00' }] }, V1).despesasGeraisUltrapassou, false);
});

test('margem mínima: 23% para planos de 2026 e 25% para os criados em 2027; o replanejamento mantém a regra do plano inicial', () => {
  // receita líquida = 100% - 16,33% - 12% - 7,5% = 64,17%; custo de 40% deixa 24,17% de lucro
  const dados = { valorContrato: '100000,00', terceirizados: [{ custo: '40000,00' }] };
  assert.equal(calcularTotais(dados, regrasDoPlano('2026-12-20')).margemAbaixoMinimo, false, '24,17% passa nos 23%');
  assert.equal(calcularTotais(dados, regrasDoPlano('2027-01-10')).margemAbaixoMinimo, true, '24,17% não passa nos 25%');
  // plano criado em 2026 e replanejado em 2027: Criado_Em continua o de 2026, então segue nos 23%
  const criadoEm = '2026-11-20T10:00:00Z';
  assert.equal(calcularTotais(dados, regrasDoPlano(criadoEm, '2027-02-01')).margemAbaixoMinimo, false);
});

test('corte pelo dia de Fortaleza (UTC-3) e plano com data ilegível nunca vira regra nova', () => {
  assert.equal(regrasDoPlano('2026-12-10T01:30:00Z').versao, 'v1', '22h30 do dia 9 em Fortaleza ainda é v1');
  assert.equal(regrasDoPlano('2026-12-10T03:00:00Z').versao, 'v2', '00h do dia 10 em Fortaleza é v2');
  assert.equal(regrasDoPlano('2027-01-01T02:59:00Z').versao, 'v2', '23h59 do dia 31/12 em Fortaleza ainda é v2');
  assert.equal(regrasDoPlano('2027-01-01T03:00:00Z').versao, 'v3');
  assert.equal(regrasDoPlano('09/12/2026').versao, 'v1', 'data ilegível em plano que existe = regra antiga');
  assert.equal(regrasDoPlano('', '2026-12-20').versao, 'v2', 'vazio = plano novo');
});
