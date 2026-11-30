// Previsto x recebido por medição (30/11/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
const { montarRecebimentos } = require('../src/utils/previstoRecebido');

const HOJE = new Date(2026, 10, 30); // 30/11/2026
const plano = [
  { etapa: 'Medição 1', percentual: 30, valor: 30000, dataPrevisao: '2026-08-10' },
  { etapa: 'Medição 2', percentual: 40, valor: 40000, dataPrevisao: '2026-10-10' },
  { etapa: 'Medição 3', percentual: 30, valor: 30000.5, dataPrevisao: '2027-01-10' },
];
const titulos = [
  { id: 't1', valor: 30000, vencimento: '2026-09-09', descricao: 'Medição 1', liquidado: true, dataPagamento: '2026-09-20', valorPago: 30000 },
  { id: 't2', valor: 40000, vencimento: '2026-11-09', descricao: 'Medição 2', liquidado: false },
  { id: 't9', valor: 1234, vencimento: '2026-11-01', descricao: 'Outro', liquidado: false },
];

test('recebida: mostra a data da baixa e os dias depois da previsão e do vencimento', () => {
  const r = montarRecebimentos({ medsPlan: plano, titulos, chave: '237', nomeProjeto: 'ARQ-1', hoje: HOJE });
  const l = r.linhas[0];
  assert.equal(l.situacao, 'recebida');
  assert.equal(l.dataRecebimento, '2026-09-20');
  assert.equal(l.valorRecebido, 30000);
  assert.equal(l.diasAposPrevisao, 41); // 10/08 -> 20/09
  assert.equal(l.diasAposVencimento, 11); // venc. 09/09 -> 20/09
});

test('título aberto e vencido vira atrasada, com os dias em atraso; sem título e a vencer fica como tal', () => {
  const r = montarRecebimentos({ medsPlan: plano, titulos, chave: '237', nomeProjeto: 'ARQ-1', hoje: HOJE });
  assert.equal(r.linhas[1].situacao, 'atrasada');
  assert.equal(r.linhas[1].diasEmAtraso, 21); // venc. 09/11 -> 30/11
  assert.equal(r.linhas[2].situacao, 'sem_titulo'); // previsão em 2027, ainda não lançada
});

test('título que não casa com nenhuma medição aparece à parte', () => {
  const r = montarRecebimentos({ medsPlan: plano, titulos, chave: '237', nomeProjeto: 'ARQ-1', hoje: HOJE });
  assert.equal(r.semMedicaoPrevista.length, 1);
  assert.equal(r.semMedicaoPrevista[0].tituloId, 't9');
});

test('resumo: contagens e prazo médio só das recebidas', () => {
  const r = montarRecebimentos({ medsPlan: plano, titulos, chave: '237', nomeProjeto: 'ARQ-1', hoje: HOJE });
  assert.deepStrictEqual(r.resumo, {
    previstas: 3, recebidas: 1, aReceber: 0, atrasadas: 1, prazoMedioAposPrevisaoDias: 41, prazoMedioAposVencimentoDias: 11,
  });
});

test('sem centro de custo ligado, nada é casado e as linhas dizem isso', () => {
  const r = montarRecebimentos({ medsPlan: plano, titulos, chave: null, nomeProjeto: 'ARQ-1', hoje: HOJE });
  assert.ok(r.linhas.every((l) => l.situacao === 'sem_vinculo' && l.valorRecebido === null));
  assert.equal(r.resumo.prazoMedioAposPrevisaoDias, null);
});

test('medição sem título e já vencida pela previsão é apontada como vencida sem título', () => {
  const r = montarRecebimentos({ medsPlan: plano, titulos: [], chave: '237', nomeProjeto: 'ARQ-1', hoje: HOJE });
  assert.equal(r.linhas[0].situacao, 'sem_titulo_vencida');
  assert.equal(r.linhas[0].diasEmAtraso, 112); // 10/08 -> 30/11
});
