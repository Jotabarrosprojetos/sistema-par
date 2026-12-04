const test = require('node:test');
const assert = require('node:assert');
const { listaDeOS, avaliarVinculo, OS_OCULTAS } = require('../src/utils/vinculoOS');

test('listaDeOS limpa espaços, vazios e repetidas', () => {
  assert.deepStrictEqual(listaDeOS(' 49, 154 ,,49'), ['49', '154']);
  assert.deepStrictEqual(listaDeOS(''), []);
  assert.deepStrictEqual(listaDeOS(null), []);
});

test('uma O.S. sempre pode, inclusive trocar e desvincular', () => {
  assert.strictEqual(avaliarVinculo('', '78').ok, true);
  assert.strictEqual(avaliarVinculo('78', '79').ok, true);
  assert.strictEqual(avaliarVinculo('78', '').ok, true);
  assert.strictEqual(avaliarVinculo('49,154', '49').ok, true);
});

test('projeto com uma O.S. não ganha segunda', () => {
  const r = avaliarVinculo('78', '78,113');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.codigo, 'UMA_OS_POR_CENTRO_DE_CUSTO');
});

test('projeto sem O.S. não recebe várias de uma vez (auto-vincular com sugestão múltipla)', () => {
  assert.strictEqual(avaliarVinculo('', '78,113,130').ok, false);
});

test('projeto antigo com várias pode perder O.S., não ganhar', () => {
  assert.strictEqual(avaliarVinculo('83,86,116', '83,86').ok, true);
  assert.strictEqual(avaliarVinculo('83,86,116', '83,86,116').ok, true);
  assert.strictEqual(avaliarVinculo('83,86,116', '83,86,999').ok, false);
  assert.strictEqual(avaliarVinculo('49,154', '49,154,155').ok, false);
});

test('lista de O.S. ocultas tem as 63 da Roberta e não inclui as dos 7 projetos antigos', () => {
  assert.strictEqual(OS_OCULTAS.size, 63);
  for (const o of ['83', '86', '116', '6', '7', '81', '43', '62', '63', '8', '30', '49', '154', '171', '173', '115', '190']) {
    assert.strictEqual(OS_OCULTAS.has(o), false, `O.S. ${o} não deveria estar oculta`);
  }
});

test('as 63 O.S. ocultas são exatamente as da lista A da Roberta (e-mail de 04/12/2026)', () => {
  const esperado = '1 4 5 10 11 12 13 14 15 17 20 22 24 25 26 29 31 32 34 35 36 41 42 47 48 50 52 53 54 55 60 61 74 76 80 82 85 87 88 96 97 98 99 100 101 102 110 112 118 122 132 133 136 139 141 142 147 153 156 157 165 189 200'.split(' ');
  assert.deepStrictEqual([...OS_OCULTAS].sort((a, b) => a - b), esperado.sort((a, b) => a - b).map(String));
});

test('listaDeOS aceita vírgula, ponto e vírgula e espaço, como o sugestaoOS', () => {
  assert.deepStrictEqual(listaDeOS('49 154'), ['49', '154']);
  assert.deepStrictEqual(listaDeOS('49;154, 155'), ['49', '154', '155']);
  assert.strictEqual(avaliarVinculo('78', '78 113').ok, false);
});
