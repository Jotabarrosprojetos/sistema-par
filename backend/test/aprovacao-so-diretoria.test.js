// Aprovar e rejeitar planejamento: só Diretoria cadastrada (decisão do Beto, 01/12/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { perfilCadastroDe, podeDecidirPlanejamento, negarSeNaoDiretoria } = require('../src/utils/perfis');

// O token de Financeiro e Diretoria traz perfil "Admin"; o que distingue é o perfilCadastro.
const token = (perfilCadastro, perfil = 'Admin') => ({ id: 'u', perfil, perfilCadastro });

test('só a Diretoria cadastrada decide, mesmo com o perfil do token igual a Admin', () => {
  assert.equal(podeDecidirPlanejamento(token('Diretoria')), true);
  for (const p of ['Financeiro', 'Admin', 'PO', 'Coordenador', 'Comercial', 'Leitura-Financeiro', 'Leitura-Comercial', 'Visualizador']) {
    assert.equal(podeDecidirPlanejamento(token(p, p === 'Financeiro' ? 'Admin' : p)), false, p);
  }
});

test('token antigo (sem perfilCadastro) de quem entra como Admin não decide até entrar de novo', () => {
  assert.equal(podeDecidirPlanejamento({ id: 'u', perfil: 'Admin' }), false);
  assert.equal(podeDecidirPlanejamento({ id: 'u', perfil: 'Diretoria' }), true); // sem acesso total no token, o perfil já é o cadastrado
  assert.equal(podeDecidirPlanejamento(null), false);
  assert.equal(podeDecidirPlanejamento(undefined), false);
  assert.equal(perfilCadastroDe({ perfil: 'PO' }), 'PO');
  assert.equal(perfilCadastroDe(null), '');
});

function fakeRes() {
  const r = { codigo: null, corpo: null };
  r.status = (c) => { r.codigo = c; return r; };
  r.json = (o) => { r.corpo = o; return r; };
  return r;
}

test('negarSeNaoDiretoria responde 403 com código e devolve true; para a Diretoria não toca na resposta', () => {
  const res = fakeRes();
  assert.equal(negarSeNaoDiretoria({ user: token('Financeiro') }, res), true);
  assert.equal(res.codigo, 403);
  assert.equal(res.corpo.codigo, 'SO_DIRETORIA_DECIDE');
  const livre = fakeRes();
  assert.equal(negarSeNaoDiretoria({ user: token('Diretoria') }, livre), false);
  assert.equal(livre.codigo, null);
  const semUsuario = fakeRes();
  assert.equal(negarSeNaoDiretoria({}, semUsuario), true);
  assert.equal(semUsuario.codigo, 403);
});

test('a rota exige a Diretoria depois de checar o status e nunca por req.user.perfil (que é Admin para Financeiro)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'planejamento.js'), 'utf8');
  assert.equal(src.includes("['Admin', 'Diretoria'].includes(req.user.perfil)"), false, 'sobrou checagem pelo perfil do token');
  assert.equal((src.match(/podeDecidirPlanejamento\(req\.user\)/g) || []).length, 4, 'três caminhos de replanejamento legado e o bypass de teto no envio do plano');
  const iStatus = src.indexOf("plan.Status !== 'Pendente Aprovação'");
  const iNega = src.indexOf('if (negarSeNaoDiretoria(req, res)) return;');
  const iAprova = src.indexOf("acao === 'aprovar' && !temCentroDeCusto(plan)");
  assert.ok(iStatus > 0 && iNega > iStatus && iAprova > iNega, 'a checagem de Diretoria vem depois do status e antes de qualquer aprovação');
  // PO ainda pode iniciar replanejamento: a checagem não pode ficar antes do ramo acao === 'replanejamento'
  assert.ok(iNega > src.indexOf("acao === 'replanejamento'"));
});

test('o login devolve o perfil cadastrado para a tela esconder os botões certos', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'auth.js'), 'utf8');
  const resposta = src.slice(src.indexOf('res.json({\r\n      token,') >= 0 ? src.indexOf('res.json({\r\n      token,') : src.indexOf('res.json({\n      token,'));
  assert.match(resposta.slice(0, 600), /perfilCadastro: user\.Perfil \|\| 'Visualizador'/);
});
