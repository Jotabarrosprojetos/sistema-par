// Leitura única do OPP com cache de 15 min, stale-while-revalidate e leitura compartilhada. node --test
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

let chamadas = 0; let falha = false; let paginas = [[{ id: 1 }]];
const f = require.resolve(path.join(__dirname, '..', 'src/services/oppService.js'));
require.cache[f] = { id: f, filename: f, loaded: true, children: [], paths: [], exports: { oppRequest: async (m, url) => {
  chamadas++; await new Promise((r) => setTimeout(r, 15));
  if (falha) throw new Error('OPP fora do ar');
  const off = Number(/offset=(\d+)/.exec(url)[1]) / 250;
  return { data: paginas[off] || [] };
} } };
const L = require('../src/services/oppLeitura');
test.beforeEach(() => { L.limparCache(); chamadas = 0; falha = false; paginas = [[{ id: 1 }]]; });

test('segunda leitura sai do cache: uma só ida ao OPP', async () => {
  assert.equal((await L.receitas()).length, 1);
  assert.equal((await L.receitas()).length, 1);
  assert.equal(chamadas, 1);
  assert.equal(L.info('receitas').registros, 1);
});

test('leituras simultâneas dividem a mesma busca', async () => {
  await Promise.all([L.receitas(), L.receitas(), L.receitas()]);
  assert.equal(chamadas, 1);
});

test('forcar ignora o cache e lê de novo', async () => {
  await L.receitas();
  paginas = [[{ id: 1 }, { id: 2 }]];
  assert.equal((await L.receitas({ forcar: true })).length, 2);
  assert.equal(chamadas, 2);
});

test('lê todas as páginas (250 por página)', async () => {
  paginas = [Array.from({ length: 250 }, (_, i) => ({ id: i })), Array.from({ length: 250 }, (_, i) => ({ id: 250 + i })), [{ id: 999 }]];
  assert.equal((await L.receitas()).length, 501);
  assert.equal(chamadas, 3);
});

test('falha sem nenhum dado antigo sobe o erro; com dado antigo, forçar e falhar também sobe, mas o cache antigo não é perdido', async () => {
  falha = true;
  await assert.rejects(() => L.receitas(), /fora do ar/);
  falha = false;
  await L.receitas();
  falha = true;
  await assert.rejects(() => L.receitas({ forcar: true }), /fora do ar/);
  assert.equal((await L.receitas()).length, 1); // o dado bom continua no cache
});

test('leitura vazia não derruba um dado bom', async () => {
  await L.receitas();
  paginas = [[]];
  assert.equal((await L.receitas({ forcar: true })).length, 1);
});
