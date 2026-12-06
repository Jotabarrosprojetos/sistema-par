// Motor de medições com a mudança B: etapa ligada ao título que a cobriu, valor pago, sem copiar o primeiro título. node --test
process.env.JWT_SECRET = 'x';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const f = require.resolve(path.join(__dirname, '..', 'src/services/oppService.js'));
const titulos = [
  { id_conta_rec: 1, id_centro_custos: 10, n_documento_rec: '113 - 1', valor_rec: '5.00', valor_pago: '5.00', liquidado_rec: 'Sim', data_pagamento: '2026-05-14', vencimento_rec: '2026-05-14' },
  { id_conta_rec: 2, id_centro_custos: 10, n_documento_rec: '78 - 1', valor_rec: '60.00', valor_pago: '55.00', liquidado_rec: 'Sim', data_pagamento: '2026-05-20', vencimento_rec: '2026-05-20' },
  { id_conta_rec: 3, id_centro_custos: 10, n_documento_rec: '78 - 2', valor_rec: '40.00', valor_pago: '40.00', liquidado_rec: 'Sim', data_pagamento: '2026-07-05', vencimento_rec: '2026-07-05' },
  { id_conta_rec: 4, id_centro_custos: 10, n_documento_rec: '78 - 3', valor_rec: '50.00', valor_pago: '0', liquidado_rec: 'Nao', vencimento_rec: '2026-12-20' },
];
require.cache[f] = { id: f, filename: f, loaded: true, exports: { oppRequest: async (m, p) => (/offset=0/.test(p) ? titulos : []) }, children: [], paths: [] };
const { calcularMedicoesComOPP, recebidoOPPPorProjeto } = require('../src/services/medicoesService');

const tabelas = {
  Medicoes: [],
  Projetos_Contratos: [{ ID_Projeto: 'p1', Nome: 'SAN-X', Cliente: 'C', Setor: 'Saneamento' }],
  Planejamentos: [{ ID_Projeto: 'p1', Status: 'Aprovado', ID_Centro_Custo_OPP: '10', Dados_JSON: JSON.stringify({ medicoes: [{ valor: '60,00', dataPrevisao: '2026-05-01' }, { valor: '40,00', dataPrevisao: '2026-06-01' }, { valor: '50,00', dataPrevisao: '2027-01-01' }] }) }],
  OrdensServico_OPP: [],
};
const db = { async readSheet(t) { return tabelas[t] || []; } };

test('cada etapa recebe o título que a cobriu, com a data do pagamento; nada de copiar o primeiro título do projeto', async () => {
  const r = (await calcularMedicoesComOPP(db, {})).filter((m) => m.ID_Projeto === 'p1').sort((a, b) => a.Data_Previsao.localeCompare(b.Data_Previsao));
  assert.equal(r.length, 3);
  // pago = 5 + 55 + 40 = 100 (o de face seria 105): a 1ª etapa (60) fecha no 78 - 1, a 2ª (acumulado 100) no 78 - 2
  assert.deepEqual(r.map((m) => m.Status_Financeiro), ['Recebido', 'Recebido', 'Atrasado' === r[2].Status_Financeiro ? 'Atrasado' : 'Pendente']);
  assert.equal(r[0].Nr_NF, '78 - 1'); assert.equal(r[0].Data_Recebimento, '2026-05-20'); assert.equal(r[0].ID_Conta_Receber_OPP, '2');
  assert.equal(r[1].Nr_NF, '78 - 2'); assert.equal(r[1].Data_Recebimento, '2026-07-05'); assert.equal(r[1].ID_Conta_Receber_OPP, '3');
  assert.equal(r[2].Nr_NF, ''); assert.equal(r[2].Data_Recebimento, '');
  assert.ok(!r.some((m) => m.Nr_NF === '113 - 1'));
});

test('rota de leitura: títulos do projeto com pago, aberto e vencido', async () => {
  const [p] = await recebidoOPPPorProjeto(db, { hoje: '2026-12-05' });
  assert.equal(p.ID_Projeto, 'p1');
  assert.equal(p.totalPago, 100); assert.equal(p.totalAberto, 50); assert.equal(p.totalVencido, 0);
  assert.equal(p.titulos.length, 4);
});

test.after(() => setTimeout(() => process.exit(process.exitCode || 0), 300).unref());
