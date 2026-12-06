// Vínculo automático de terceirização (linha de corte 06/12/2026): regra pura e serviço com banco falso. node --test
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const V = require('../src/utils/vinculoTerceirizacao');

const auditoria = [];
const f = require.resolve(path.join(__dirname, '..', 'src/middleware/audit.js'));
require.cache[f] = { id: f, filename: f, loaded: true, exports: { registrarAuditoria: async (a) => { auditoria.push(a); } }, children: [], paths: [] };
const { vincularAutomaticamente, QUEM } = require('../src/services/vinculoTerceirizacaoAutomatico');

const plano = { ID: 'pl1', ID_Projeto: 'p1', Status: 'Aprovado', Aprovado_Em: '2026-12-01', Dados_JSON: JSON.stringify({ terceirizados: [{ servico: 'Sondagem', idTarefa: 'F1' }, { servico: 'Topografia', idTarefa: 'F2' }, { servico: 'Antigo sem tarefa' }] }) };
const itens = V.itensDoPlanoComChave(plano, JSON.parse(plano.Dados_JSON).terceirizados);
const NOVO = '2026-12-07T14:00:00.000Z'; const VELHO = '2026-11-20T14:00:00.000Z';
const c = (id, ligadas, criada = NOVO, extra = {}) => ({ ID: id, ID_Projeto: 'p1', Servico: 'Serviço ' + id, Status: 'Solicitado', IDs_Tarefas_Ligadas: ligadas, Tarefa_Criada_Em: criada, ID_Tarefa_ClickUp: 'C' + id, ...extra });

test('linha de corte: usa a criação no ClickUp, no horário de Brasília; sem ela, a primeira sincronização', () => {
  assert.strictEqual(V.criadaEm({ Tarefa_Criada_Em: '2026-12-06T02:30:00.000Z' }), '2026-12-05'); // 23h30 de 05/12 em Brasília
  assert.strictEqual(V.ehSolicitacaoNova({ Tarefa_Criada_Em: '2026-12-06T02:30:00.000Z' }), false);
  assert.strictEqual(V.ehSolicitacaoNova({ Tarefa_Criada_Em: '2026-12-06T03:00:00.000Z' }), true);
  assert.strictEqual(V.ehSolicitacaoNova({ Criado_Em: NOVO }), true);
  assert.strictEqual(V.ehSolicitacaoNova({}), false);
  assert.strictEqual(V.ehSolicitacaoNova({ Tarefa_Criada_Em: 'lixo' }), false);
});

test('vincula só a solicitação nova com prova única e item livre; contrato antigo nunca', () => {
  const r = V.planejarAutomaticos({ contratos: [c('n1', 'F1'), c('v1', 'F2', VELHO)], itens, vinculos: [] });
  assert.deepStrictEqual(r.vincular.map((x) => [x.contrato.ID, x.item.chave]), [['n1', 't:F1']]);
  assert.deepStrictEqual(r.pendentes, []);
});

test('não vincula: sem tarefa ligada, ligada a dois itens, tarefa que não é do plano, só nome parecido', () => {
  const r = V.planejarAutomaticos({ contratos: [c('a', ''), c('b', 'F1,F2'), c('d', 'F999'), c('e', '', NOVO, { Servico: 'Antigo sem tarefa' })], itens, vinculos: [] });
  assert.deepStrictEqual(r.vincular, []);
  assert.deepStrictEqual(r.pendentes.map((p) => p.idTerceirizado), ['a', 'b', 'd', 'e']);
  assert.ok(r.pendentes.every((p) => p.motivo));
});

test('não vincula: item já ocupado, contrato já vinculado, dois contratos para o mesmo item (inclusive um antigo)', () => {
  const ocupado = [{ ID: 'v', ID_Terceirizado: 'x', Item_Chave: 't:F1', Situacao: 'ativo' }];
  assert.deepStrictEqual(V.planejarAutomaticos({ contratos: [c('n1', 'F1')], itens, vinculos: ocupado }).vincular, []);
  const jaTem = [{ ID: 'v', ID_Terceirizado: 'n1', Item_Chave: 't:F2', Situacao: 'ativo' }];
  const r1 = V.planejarAutomaticos({ contratos: [c('n1', 'F1')], itens, vinculos: jaTem });
  assert.deepStrictEqual([r1.vincular, r1.pendentes], [[], []]);
  for (const outro of [c('n2', 'F1'), c('velho', 'F1', VELHO)]) {
    const r = V.planejarAutomaticos({ contratos: [c('n1', 'F1'), outro], itens, vinculos: [] });
    assert.deepStrictEqual(r.vincular, []);
    assert.ok(r.pendentes.some((p) => p.idTerceirizado === 'n1' && /mesmo item/.test(p.motivo)));
  }
  // vínculo desfeito de OUTRO contrato não ocupa o item
  assert.strictEqual(V.planejarAutomaticos({ contratos: [c('n1', 'F1')], itens, vinculos: [{ ...ocupado[0], Situacao: 'desfeito' }] }).vincular.length, 1);
  // mas se o vínculo desfeito era DESTE contrato, o Par não refaz sozinho (senão voltaria a cada sincronização)
  const desfeitoDele = V.planejarAutomaticos({ contratos: [c('n1', 'F1')], itens, vinculos: [{ ID: 'd', ID_Terceirizado: 'n1', Item_Chave: 't:F1', Situacao: 'desfeito' }] });
  assert.deepStrictEqual(desfeitoDele.vincular, []);
  assert.match(desfeitoDele.pendentes[0].motivo, /desfeito/);
  // ligado a dois itens com um deles já ocupado: não é prova única, não vincula ao que sobrou
  const doisComUmOcupado = V.planejarAutomaticos({ contratos: [c('n1', 'F1,F2')], itens, vinculos: ocupado });
  assert.deepStrictEqual(doisComUmOcupado.vincular, []);
  assert.match(doisComUmOcupado.pendentes[0].motivo, /mais de um item/);
  // outro contrato (novo ou antigo) ligado a F1 e F2, os dois livres, também aponta para F2: a solicitação ligada só a F2 não vincula sozinha
  for (const criada of [NOVO, VELHO]) {
    const r = V.planejarAutomaticos({ contratos: [c('amb', 'F1,F2', criada), c('n2', 'F2')], itens, vinculos: [] });
    assert.deepStrictEqual(r.vincular, []);
    assert.ok(r.pendentes.some((p) => p.idTerceirizado === 'n2' && /mesmo item/.test(p.motivo)));
  }
  // linha de corte mal escrita cai na padrão (não marca tudo como novo)
  assert.strictEqual(V.linhaDeCorte('06/12/2026'), '2026-12-06');
  assert.strictEqual(V.ehSolicitacaoNova({ Tarefa_Criada_Em: VELHO }, 'xx'), false);
  assert.strictEqual(V.ehSolicitacaoNova({ Tarefa_Criada_Em: VELHO }, '2026-11-01'), true);
});

test('não vincula: sem plano aprovado e com a trava do plano antigo', () => {
  assert.deepStrictEqual(V.planejarAutomaticos({ contratos: [c('n1', 'F1')], itens: [], vinculos: [], temPlanoAprovado: false }).vincular, []);
  const mudou = [{ ID: 'm', ID_Terceirizado: 'z', Item_Chave: 'pl1#2', Item_Nome: 'Outro nome', Situacao: 'ativo' }];
  const r = V.planejarAutomaticos({ contratos: [c('n1', 'F1')], itens, vinculos: mudou });
  assert.deepStrictEqual(r.vincular, []);
  assert.match(r.pendentes[0].motivo, /plano antigo/);
});

// Serviço
function banco(contratos, vinculos, { recusar = false } = {}) {
  const t = { Terceirizados: contratos, Planejamentos: [plano], Vinculo_Terceirizacao: vinculos };
  return { gravacoes: 0, async readSheet(n) { return t[n] || []; }, async insertRow(n, d) { this.gravacoes++; if (!recusar) t[n].push({ ...d }); return true; } };
}
const comChaves = async (a, b, fn) => {
  const antes = [process.env.VINCULO_TERCEIRIZACAO, process.env.VINCULO_TERC_AUTOMATICO];
  if (a == null) delete process.env.VINCULO_TERCEIRIZACAO; else process.env.VINCULO_TERCEIRIZACAO = a;
  if (b == null) delete process.env.VINCULO_TERC_AUTOMATICO; else process.env.VINCULO_TERC_AUTOMATICO = b;
  try { return await fn(); } finally { [process.env.VINCULO_TERCEIRIZACAO, process.env.VINCULO_TERC_AUTOMATICO] = antes; if (antes[0] == null) delete process.env.VINCULO_TERCEIRIZACAO; if (antes[1] == null) delete process.env.VINCULO_TERC_AUTOMATICO; }
};

test('serviço desligado por padrão, e também quando só uma das chaves está ligada: não lê nem grava', async () => {
  for (const [a, b] of [[null, null], ['true', null], [null, 'true'], ['false', 'true']]) {
    const db = banco([c('n1', 'F1')], []);
    let leu = false; const original = db.readSheet; db.readSheet = async (n) => { leu = true; return original.call(db, n); };
    const r = await comChaves(a, b, () => vincularAutomaticamente(db));
    assert.strictEqual(r.modo, 'desligado');
    assert.strictEqual(leu, false);
    assert.strictEqual(db.gravacoes, 0);
  }
});

test('modo simular: diz o que faria e não grava nem audita', async () => {
  const vinc = []; const db = banco([c('n1', 'F1'), c('a', '')], vinc); const antes = auditoria.length;
  const r = await comChaves(null, 'simular', () => vincularAutomaticamente(db));
  assert.deepStrictEqual([r.modo, r.vinculados, r.pendentes], ['simular', 1, 1]);
  assert.strictEqual(db.gravacoes, 0); assert.strictEqual(vinc.length, 0); assert.strictEqual(auditoria.length, antes);
});

test('modo gravar: grava o vínculo como automático, audita em nome do Par e não repete na rodada seguinte', async () => {
  const vinc = []; const db = banco([c('n1', 'F1'), c('v1', 'F2', VELHO), c('canc', 'F2', NOVO, { Status: 'Cancelado' }), c('semProj', 'F2', NOVO, { ID_Projeto: '' })], vinc); const antes = auditoria.length;
  const r = await comChaves('true', 'true', () => vincularAutomaticamente(db));
  assert.deepStrictEqual([r.modo, r.vinculados], ['gravar', 1]);
  assert.strictEqual(vinc.length, 1);
  assert.deepStrictEqual([vinc[0].ID_Terceirizado, vinc[0].Item_Chave, vinc[0].Origem, vinc[0].Confirmado_Por, vinc[0].Situacao, vinc[0].ID_Tarefa_Fisica], ['n1', 't:F1', 'automatico', QUEM, 'ativo', 'F1']);
  assert.strictEqual(auditoria.length, antes + 1);
  assert.deepStrictEqual([auditoria.at(-1).acao, auditoria.at(-1).usuario.nome], ['CRIACAO', QUEM]);
  const r2 = await comChaves('true', 'true', () => vincularAutomaticamente(db));
  assert.strictEqual(r2.vinculados, 0); assert.strictEqual(vinc.length, 1);
});

test('modo gravar: se o banco recusa a linha (índice único), não conta nem audita', async () => {
  const vinc = []; const db = banco([c('n1', 'F1')], vinc, { recusar: true }); const antes = auditoria.length;
  const r = await comChaves('true', 'true', () => vincularAutomaticamente(db));
  assert.deepStrictEqual([r.vinculados, r.pendentes], [0, 1]);
  assert.strictEqual(auditoria.length, antes);
});

test('modo simular escreve uma linha de diagnóstico mesmo sem solicitação nova; desligado não escreve nada', async () => {
  const linhas = []; const original = console.log; console.log = (...a) => { linhas.push(a.join(' ')); };
  try {
    await comChaves(null, 'simular', () => vincularAutomaticamente(banco([c('v1', 'F1', VELHO)], [])));
    await comChaves(null, null, () => vincularAutomaticamente(banco([c('v1', 'F1', VELHO)], [])));
  } finally { console.log = original; }
  assert.strictEqual(linhas.length, 1);
  assert.match(linhas[0], /Modo simular: 1 contratos, 1 com data de criação lida, 0 solicitação\(ões\) nova\(s\)/);
});
