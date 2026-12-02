const test = require('node:test');
const assert = require('node:assert/strict');
const { restricaoDeSetor, podeVerSetor, filtrarPorSetor, idsProjetosVisiveis } = require('../src/utils/setorDoPO');

const po = (email) => ({ perfil: 'PO', perfilCadastro: 'PO', email });
const dir = { perfil: 'Admin', perfilCadastro: 'Diretoria', email: 'roberto@jbarrosprojetos.com.br' };
const projetos = [
  { ID_Projeto: 'A1', Setor: 'Arquitetura' }, { ID_Projeto: 'I1', Setor: 'Infraestrutura' },
  { ID_Projeto: 'S1', Setor: 'Saneamento' }, { ID_Projeto: 'X1', Setor: '' },
];

test('PO vê só o setor do e-mail, sem acento nem caixa', () => {
  assert.equal(restricaoDeSetor(po('Arquitetura@jbarrosprojetos.com.br')), 'arquitetura');
  assert.equal(podeVerSetor(po('infraestrutura@x.com'), 'INFRAESTRUTURA'), true);
  assert.equal(podeVerSetor(po('infraestrutura@x.com'), 'Saneamento'), false);
});
test('PO com e-mail sem setor não vê nada, nem projeto sem setor', () => {
  const u = po('cassio@x.com');
  assert.equal(restricaoDeSetor(u), '');
  assert.deepEqual(filtrarPorSetor(u, projetos, (p) => p.Setor), []);
  assert.equal(podeVerSetor(po('saneamento@x.com'), ''), false);
});
test('outros perfis não são restringidos', () => {
  for (const perfil of ['Diretoria', 'Financeiro', 'Comercial', 'Coordenador', 'Leitura-Financeiro']) {
    assert.equal(restricaoDeSetor({ perfilCadastro: perfil, perfil: 'Admin', email: 'a@x.com' }), null);
  }
  assert.equal(filtrarPorSetor(dir, projetos, (p) => p.Setor).length, 4);
  assert.equal(idsProjetosVisiveis(dir, projetos), null);
});
test('ids visíveis do PO', () => {
  assert.deepEqual([...idsProjetosVisiveis(po('saneamento@x.com'), projetos)], ['S1']);
});
test('perfil efetivo Admin não libera o PO (vale o cadastrado)', () => {
  const u = { perfil: 'Admin', perfilCadastro: 'PO', email: 'arquitetura@x.com' };
  assert.equal(podeVerSetor(u, 'Saneamento'), false);
});
