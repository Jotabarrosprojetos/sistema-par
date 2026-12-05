// Evolução semana a semana: percentuais, resolvidas/novas/adiadas, idade e lista do que mudou. node --test
const test = require('node:test');
const assert = require('node:assert');
const { montarEvolucao, mudancasEntre, idadeDasAtrasadas } = require('../src/utils/evolucao');

const dia = (data, setor, bloco, medida, valor, origem = 'real') => ({ Data: data, Setor: setor, Bloco: bloco, Medida: medida, Valor: String(valor), Origem: origem });
const marco = (data, id, setor, dias, venc, origem = 'real', extra = {}) => ({ Data: data, ID_Tarefa: id, ID_Projeto: 'p' + setor, Setor: setor, Cliente: 'C', Tipo: 'Aprovação', Nome: 'T' + id, Vencimento: venc, Dias: String(dias), Atrasada: dias < 0 ? '1' : '0', Origem: origem, ...extra });

const f1 = { data: '2026-12-07', dia: [dia('2026-12-07', 'Arquitetura', 'aprovacao', 'abertas', 10), dia('2026-12-07', 'Arquitetura', 'aprovacao', 'atrasadas', 4), dia('2026-12-07', 'Saneamento', 'aprovacao', 'abertas', 10), dia('2026-12-07', 'Saneamento', 'aprovacao', 'atrasadas', 1)],
  marcos: [marco('2026-12-07', 'a', 'Arquitetura', -3, '2026-12-04'), marco('2026-12-07', 'b', 'Arquitetura', -10, '2026-11-27'), marco('2026-12-07', 'c', 'Arquitetura', -40, '2026-10-28'), marco('2026-12-07', 'd', 'Saneamento', -20, '2026-11-17')] };
const f2 = { data: '2026-12-14', dia: [dia('2026-12-14', 'Arquitetura', 'aprovacao', 'abertas', 10), dia('2026-12-14', 'Arquitetura', 'aprovacao', 'atrasadas', 2), dia('2026-12-14', 'Saneamento', 'aprovacao', 'abertas', 10), dia('2026-12-14', 'Saneamento', 'aprovacao', 'atrasadas', 0)],
  marcos: [marco('2026-12-14', 'b', 'Arquitetura', -17, '2026-11-27'), marco('2026-12-14', 'e', 'Arquitetura', -1, '2026-12-13'), marco('2026-12-14', 'd', 'Saneamento', 6, '2026-12-20'), marco('2026-12-14', 'c', 'Arquitetura', 5, '2026-12-19')] };

test('percentual por semana e total somando os setores', () => {
  const r = montarEvolucao({ fotos: [f2, f1] });
  assert.deepEqual(r.pontos.map((p) => p.data), ['2026-12-07', '2026-12-14']);
  assert.equal(r.pontos[0].aprovacao.pct, 25); // 5 de 20
  assert.equal(r.pontos[1].aprovacao.pct, 10); // 2 de 20
});

test('resolvida, nova e adiada entre duas fotos reais', () => {
  const m = mudancasEntre(f1, f2, null);
  const tipos = Object.fromEntries(m.lista.map((x) => [x.tarefa, x.tipo]));
  assert.deepEqual(tipos, { Ta: 'resolvida', Td: 'adiada', Tc: 'adiada', Te: 'nova' });
  assert.equal(m.resolvidas, 1); assert.equal(m.novas, 1); assert.equal(m.adiadas, 2);
});

test('adiada não se mede com foto reconstruída; a tarefa que sai da lista conta só como resolvida se sumiu', () => {
  const rec = { ...f1, marcos: f1.marcos.map((x) => ({ ...x, Origem: 'reconstruido' })), dia: f1.dia.map((x) => ({ ...x, Origem: 'reconstruido' })) };
  const m = mudancasEntre(rec, f2, null);
  assert.equal(m.adiadas, null);
  assert.ok(!m.lista.some((x) => x.tipo === 'adiada'));
  assert.equal(montarEvolucao({ fotos: [rec, f2] }).pontos[0].origem, 'reconstruido');
});

test('filtro por setor (PO) corta pontos, mudanças e idade', () => {
  const r = montarEvolucao({ fotos: [f1, f2], setores: new Set(['Saneamento']) });
  assert.equal(r.pontos[0].aprovacao.atrasadas, 1);
  assert.ok(r.mudancas.lista.every((x) => x.setor === 'Saneamento'));
  assert.equal(r.idade.reduce((n, x) => n + x.quantidade, 0), 0);
});

test('idade das atrasadas em faixas', () => {
  const idade = idadeDasAtrasadas(f1, null);
  assert.deepEqual(idade.map((x) => x.quantidade), [1, 1, 1, 1]);
});

test('uma foto só: sem comparação e sem quebrar', () => {
  const r = montarEvolucao({ fotos: [f1] });
  assert.equal(r.mudancas, null); assert.equal(r.semanas.length, 0);
  assert.equal(montarEvolucao({ fotos: [] }).pontos.length, 0);
});
