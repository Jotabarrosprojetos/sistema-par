// Vínculo por parcela: regras puras. node --test
const test = require('node:test');
const assert = require('node:assert');
const V = require('../src/utils/vinculoParcela');

const titulos = [
  { doc: '113 - 1', idConta: '901', face: 1000, pago: 1000, liquidado: true },
  { doc: 'NF77', idConta: '902', face: 2500, pago: 0, liquidado: false },
  { doc: 'X', idConta: '903', face: 3000, pago: 3000, liquidado: true },
];
const parcelas = [
  { id: 'plan_p_0', idx: 0, valor: 1000, nf: '', nrOS: '' },
  { id: 'plan_p_1', idx: 1, valor: 2500.5, nf: 'NF77', nrOS: '' },
  { id: 'plan_p_2', idx: 2, valor: 3000, nf: '', nrOS: '' },
  { id: 'os_9', idx: null, valor: 3000, nf: '', nrOS: '' },
];

test('documento O.S. – parcela é lido; outro formato não', () => {
  assert.deepStrictEqual(V.lerDocumento('113 - 4'), { os: '113', parcela: 4 });
  assert.strictEqual(V.lerDocumento('NF77'), null);
});

test('sugestão: alta pelo documento, média por NF e valor, baixa só por valor; título usado uma vez', () => {
  const s = V.sugerir({ parcelas, titulos });
  assert.strictEqual(s.get('plan_p_0').confianca, 'alta');
  assert.strictEqual(s.get('plan_p_1').confianca, 'media');
  assert.strictEqual(s.get('plan_p_2').confianca, 'baixa');
  assert.strictEqual(s.get('plan_p_2').idConta, '903');
  assert.ok(!s.has('os_9')); // o título 903 já foi usado
});

test('título já ligado em qualquer parcela não é sugerido; valor fora de R$ 1 não casa', () => {
  const s = V.sugerir({ parcelas, titulos, idsJaLigados: new Set(['901']) });
  assert.ok(!s.has('plan_p_0'));
  const t = V.sugerir({ parcelas: [{ id: 'a', idx: 5, valor: 3002.5, nf: '', nrOS: '' }], titulos });
  assert.ok(!t.has('a'));
});

test('documento de outra O.S. não vira alta quando a parcela já tem O.S.', () => {
  const s = V.sugerir({ parcelas: [{ id: 'a', idx: 0, valor: 50, nf: '', nrOS: '200' }], titulos });
  assert.ok(!s.has('a'));
});

test('recebido da parcela soma os pagos dos títulos ativos e mostra a diferença a conciliar', () => {
  const mapa = V.titulosPorId(titulos);
  const r = V.recebidoDaParcela(1500, [{ ID_Conta_Rec_OPP: '901' }, { ID_Conta_Rec_OPP: '902' }, { ID_Conta_Rec_OPP: '999' }], mapa);
  assert.deepStrictEqual(r, { pago: 1000, diferenca: -500, titulosNaoEncontrados: 1 });
});

test('confirmação: título fora do projeto, já ligado ou parcela inexistente são recusados', () => {
  const parcela = { id: 'plan_p_0' };
  assert.strictEqual(V.avaliarConfirmacao({ parcela: null, titulo: titulos[0], vinculos: [] }).codigo, 'PARCELA_NAO_ENCONTRADA');
  assert.strictEqual(V.avaliarConfirmacao({ parcela, titulo: null, vinculos: [] }).codigo, 'TITULO_FORA_DO_PROJETO');
  const ocupado = [{ ID_Conta_Rec_OPP: '901', Situacao: 'ativo' }];
  assert.strictEqual(V.avaliarConfirmacao({ parcela, titulo: titulos[0], vinculos: ocupado }).codigo, 'TITULO_JA_LIGADO');
  const desfeito = [{ ID_Conta_Rec_OPP: '901', Situacao: 'desfeito' }];
  assert.ok(V.avaliarConfirmacao({ parcela, titulo: titulos[0], vinculos: desfeito }).ok);
});
