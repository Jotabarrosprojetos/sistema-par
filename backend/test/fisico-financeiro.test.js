// Regras do físico x financeiro (Beto, 02/12/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
const F = require('../src/utils/fisicoFinanceiro');

const T = (id, tipo, extra = {}) => ({ id, nome: 't' + id, data: '2026-12-10', tipo, ...extra });

test('só tarefa do tipo certo conta; subtarefa e arquivada ficam de fora (pendência é subtarefa da terceirização)', () => {
  const tarefas = [T('1', 1006), T('2', 1017), T('3', 1017, { pai: '2' }), T('4', 1006, { arquivada: true }), T('5', 7), T('6', 1006)];
  assert.deepEqual(F.tarefasDoTipo(tarefas, F.TIPO_MEDICAO).map((t) => t.id), ['1', '6']);
  assert.deepEqual(F.tarefasDoTipo(tarefas, F.TIPO_TERCEIRIZACAO).map((t) => t.id), ['2'], 'a subtarefa 3 não vira terceirizado');
});

test('tudo bate: consistente, mesmo que a data tenha mudado (só vai para a lista de mudança de data)', () => {
  const r = F.compararFisicoComFinanceiro({
    tipo: F.TIPO_MEDICAO,
    tarefas: [T('1', 1006, { data: '2026-12-20' }), T('2', 1006)],
    linhas: [{ id: 'm1', idTarefa: '1', data: '2026-12-10' }, { id: 'm2', idTarefa: '2', data: '2026-12-10' }],
  });
  assert.equal(r.inconsistente, false);
  assert.equal(r.dataMudou.length, 1);
  assert.equal(r.dataMudou[0].linha.id, 'm1');
});

test('tarefa de medição excluída deixa o projeto inconsistente; faturada ou paga fica marcada, nada some', () => {
  const r = F.compararFisicoComFinanceiro({
    tipo: F.TIPO_MEDICAO,
    tarefas: [T('1', 1006)],
    linhas: [{ id: 'm1', idTarefa: '1' }, { id: 'm2', idTarefa: '2', comMovimento: true }, { id: 'm3', idTarefa: '3', comMovimento: false }],
  });
  assert.equal(r.inconsistente, true);
  assert.deepEqual(r.excluidas.map((l) => l.id), ['m2', 'm3']);
  assert.deepEqual(r.marcadasSemTarefa.map((l) => l.id), ['m2']);
});

test('tarefa de medição nova (sem linha no financeiro) deixa o projeto inconsistente', () => {
  const r = F.compararFisicoComFinanceiro({ tipo: F.TIPO_MEDICAO, tarefas: [T('1', 1006), T('9', 1006)], linhas: [{ id: 'm1', idTarefa: '1' }] });
  assert.equal(r.inconsistente, true);
  assert.deepEqual(r.novas.map((t) => t.id), ['9']);
});

test('linha sem ID de tarefa (medição de antes da regra) não prova inconsistência, mas aparece à parte', () => {
  const r = F.compararFisicoComFinanceiro({ tipo: F.TIPO_MEDICAO, tarefas: [], linhas: [{ id: 'velha' }] });
  assert.equal(r.inconsistente, false);
  assert.deepEqual(r.semVinculo.map((l) => l.id), ['velha']);
});

test('mesma regra para terceirizados; mudar fornecedor ou valor não entra aqui (só tarefa nova ou excluída)', () => {
  const r = F.compararFisicoComFinanceiro({
    tipo: F.TIPO_TERCEIRIZACAO,
    tarefas: [T('2', 1017), T('3', 1017, { pai: '2' }), T('4', 1017)],
    linhas: [{ id: 'x', idTarefa: '2', fornecedor: 'mudou', valor: 1 }],
  });
  assert.deepEqual(r.novas.map((t) => t.id), ['4']);
  assert.equal(r.inconsistente, true);
});

test('prazo: 3 dias úteis a partir da detecção; passou do prazo, avisa a Diretoria', () => {
  assert.equal(F.somarDiasUteis('2026-12-02', 3), '2026-12-07', 'quarta + 3 úteis = segunda');
  assert.equal(F.somarDiasUteis('2026-12-04', 3), '2026-12-09', 'sexta + 3 úteis = quarta');
  assert.deepEqual(F.prazoDoReplanejamento('2026-12-02', '2026-12-07'), { limite: '2026-12-07', vencido: false, avisaDiretoria: false });
  assert.equal(F.prazoDoReplanejamento('2026-12-02', '2026-12-08').avisaDiretoria, true);
});

// ── Tarefa comercial (Demanda 1010) x terceirização do físico (1017), por tarefa ligada ──
test('comercial sem física: só olhando os vínculos, comercial sem tarefa ligada alerta e arquivada ou subtarefa não conta', () => {
  const F2 = require('../src/utils/fisicoFinanceiro');
  const c = (id, extra = {}) => ({ id, nome: 'C' + id, tipo: 1010, ligadas: [], ...extra });
  const r = F2.compararComercialComFisico({ comerciais: [c('a', { ligadas: ['t1'] }), c('b'), c('c', { arquivada: true }), c('d', { pai: 'a' }), { id: 'x', tipo: 0, ligadas: [] }] });
  assert.deepEqual(r.comercialSemFisica.map((t) => t.id), ['b']);
  assert.equal(r.inconsistente, true);
});

test('comercial x física com as duas listas: ligação tem que ser com terceirização; física sem comercial é só informação', () => {
  const F2 = require('../src/utils/fisicoFinanceiro');
  const fisicas = [{ id: 't1', tipo: 1017, ligadas: ['a'] }, { id: 't2', tipo: 1017, ligadas: [] }, { id: 'm1', tipo: 1006, ligadas: [] }];
  const comerciais = [{ id: 'a', tipo: 1010, ligadas: ['t1'] }, { id: 'b', tipo: 1010, ligadas: ['m1'] }];
  const r = F2.compararComercialComFisico({ comerciais, fisicas });
  assert.deepEqual(r.comercialSemFisica.map((t) => t.id), ['b']);
  assert.deepEqual(r.fisicaSemComercial.map((t) => t.id), ['t2']);
});
