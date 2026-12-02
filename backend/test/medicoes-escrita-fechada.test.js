// Escrita em /medicoes fechada (30/11/2026): só quem é do Financeiro ou da Diretoria cria ou altera medição (matriz de 01/12/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const fonte = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'medicoes.js'), 'utf8');

test('POST e PUT de /medicoes só aceitam Financeiro (e a Diretoria, que passa em tudo)', () => {
  const post = fonte.match(/router\.post\('\/',[^\n]*/)[0];
  const put = fonte.match(/router\.put\('\/:id',[^\n]*/)[0];
  for (const linha of [post, put]) {
    assert.match(linha, /authorize\('Financeiro'\)/);
    assert.doesNotMatch(linha, /'PO'|'Comercial'|'Coordenador'|'Admin'/);
  }
});

test('as rotas de leitura de /medicoes continuam abertas aos perfis de leitura financeira', () => {
  const get = fonte.match(/router\.get\('\/',[^\n]*/)[0];
  assert.match(get, /'Leitura-Financeiro'/);
});

test('o middleware authorize deixa passar Financeiro e Diretoria e barra os demais, inclusive o Admin de TI', () => {
  const { authorize } = require('../src/middleware/auth');
  const mw = authorize('Financeiro');
  const roda = (perfil) => { let r = null; mw({ user: { perfil } }, { status: (c) => ({ json: () => { r = c; } }) }, () => { r = 'ok'; }); return r; };
  assert.equal(roda('Financeiro'), 'ok');
  assert.equal(roda('Diretoria'), 'ok');
  for (const p of ['PO', 'Comercial', 'Coordenador', 'Admin', 'Leitura-Financeiro']) assert.equal(roda(p), 403, p);
});

test('a recusa é anotada no log com quem, método e rota, e só quando a resposta é 403', () => {
  const { registrarRecusa } = require('../src/middleware/audit');
  const avisos = [];
  const original = console.warn;
  console.warn = (m) => avisos.push(String(m));
  try {
    const roda = (statusCode, perfil) => {
      let aoTerminar = null;
      const req = { method: 'PUT', originalUrl: '/api/medicoes/abc', params: { id: 'abc' }, user: { id: 'u1', nome: 'Fulano', perfil } };
      const res = { statusCode, on: (ev, fn) => { if (ev === 'finish') aoTerminar = fn; } };
      let seguiu = false;
      registrarRecusa('Medicoes')(req, res, () => { seguiu = true; });
      assert.equal(seguiu, true); // nunca bloqueia
      aoTerminar();
    };
    roda(403, 'PO');
    roda(200, 'Admin');
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /\[Recusado\] PUT \/api\/medicoes\/abc por Fulano \(PO\)/);
  } finally { console.warn = original; }
});

test('as duas rotas de escrita registram a recusa antes de checar o perfil', () => {
  for (const linha of [fonte.match(/router\.post\('\/',[^\n]*/)[0], fonte.match(/router\.put\('\/:id',[^\n]*/)[0]]) {
    assert.ok(linha.indexOf("registrarRecusa('Medicoes')") > -1 && linha.indexOf("registrarRecusa('Medicoes')") < linha.indexOf("authorize('Financeiro')"));
  }
});

test('a recusa grava só o caminho: a query string (que pode ter token) e o excesso de tamanho ficam de fora', () => {
  const { registrarRecusa } = require('../src/middleware/audit');
  const avisos = [];
  const original = console.warn;
  console.warn = (m) => avisos.push(String(m));
  try {
    let aoTerminar = null;
    const req = { method: 'POST', originalUrl: '/api/medicoes?token=SEGREDO123&x=' + 'a'.repeat(500), params: {}, user: { id: 'u1', nome: 'Fulano', perfil: 'PO' } };
    registrarRecusa('Medicoes')(req, { statusCode: 403, on: (ev, fn) => { if (ev === 'finish') aoTerminar = fn; } }, () => {});
    aoTerminar();
    assert.doesNotMatch(avisos[0], /SEGREDO123|token=/);
    assert.match(avisos[0], /\[Recusado\] POST \/api\/medicoes por Fulano \(PO\)/);
  } finally { console.warn = original; }
});

test('uma falha ao anotar a recusa nunca derruba o processo', () => {
  const { registrarRecusa } = require('../src/middleware/audit');
  const original = console.warn;
  console.warn = () => {};
  try {
    let aoTerminar = null;
    const req = { method: 'PUT', originalUrl: '/api/medicoes/x', params: {}, get user() { throw new Error('quebrou'); } };
    registrarRecusa('Medicoes')(req, { statusCode: 403, on: (ev, fn) => { if (ev === 'finish') aoTerminar = fn; } }, () => {});
    assert.doesNotThrow(() => aoTerminar());
  } finally { console.warn = original; }
});
