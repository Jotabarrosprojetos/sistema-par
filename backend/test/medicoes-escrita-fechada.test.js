// Escrita em /medicoes fechada (30/11/2026): só Admin cria ou altera medição. node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const fonte = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'medicoes.js'), 'utf8');

test('POST e PUT de /medicoes só aceitam Admin', () => {
  const post = fonte.match(/router\.post\('\/',[^\n]*/)[0];
  const put = fonte.match(/router\.put\('\/:id',[^\n]*/)[0];
  for (const linha of [post, put]) {
    assert.match(linha, /authorize\('Admin'\)/);
    assert.doesNotMatch(linha, /'PO'|'Comercial'|'Financeiro'|'Coordenador'|'Diretoria'/);
  }
});

test('as rotas de leitura de /medicoes continuam abertas aos perfis de leitura financeira', () => {
  const get = fonte.match(/router\.get\('\/',[^\n]*/)[0];
  assert.match(get, /'Leitura-Financeiro'/);
});

test('o middleware authorize deixa passar o Admin e barra os demais', () => {
  const { authorize } = require('../src/middleware/auth');
  const mw = authorize('Admin');
  const roda = (perfil) => { let r = null; mw({ user: { perfil } }, { status: (c) => ({ json: () => { r = c; } }) }, () => { r = 'ok'; }); return r; };
  assert.equal(roda('Admin'), 'ok');
  for (const p of ['PO', 'Comercial', 'Financeiro', 'Coordenador', 'Diretoria', 'Leitura-Financeiro']) assert.equal(roda(p), 403, p);
});
