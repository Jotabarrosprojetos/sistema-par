// Toda rota de escrita de opp.js (POST, PUT, PATCH, DELETE) precisa de controle de perfil:
// authorize(...) na própria linha da rota ou checagem de req.user.perfil logo no início do corpo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const linhas = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'opp.js'), 'utf8').split('\n');
const ESCRITA = /router\.(post|put|patch|delete)\(\s*['"`]([^'"`]+)['"`]/;

test('toda rota de escrita do OPP exige perfil', () => {
  const sem = [];
  let total = 0;
  linhas.forEach((l, i) => {
    const m = l.match(ESCRITA);
    if (!m) return;
    total++;
    const naLinha = /authorize\(/.test(l);
    const noCorpo = linhas.slice(i + 1, i + 8).some((x) => /(req\.user\.perfil|perfilCadastroDe\(req\.user\))/.test(x) && /(includes|===)/.test(x));
    if (!naLinha && !noCorpo) sem.push(`${m[1].toUpperCase()} ${m[2]} (linha ${i + 1})`);
  });
  assert.ok(total >= 10, `esperava achar as rotas de escrita, achei ${total}`);
  assert.deepStrictEqual(sem, [], `rotas de escrita sem controle de perfil: ${sem.join('; ')}`);
});

test('o router do OPP exige login antes das rotas sem authorize próprio', () => {
  const src = linhas.join('\n');
  assert.match(src, /router\.use\(authMiddleware\)/);
});
