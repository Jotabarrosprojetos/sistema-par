// Aviso com destinatário individual (Beto, 14/12/2026): só essas pessoas veem, mesmo na Diretoria; sem destinatário vale o perfil.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'segredo-de-teste';
const test = require('node:test');
const assert = require('node:assert');
const { ehParaMim } = require('../src/routes/alertas');
const AV = require('../src/utils/avisosPagamentos');
test.after(() => { setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

test('com Usuario_Destino, só as pessoas marcadas; a Diretoria inteira deixa de ver', () => {
  const a = { Usuario_Destino: 'paulo', Setor_Destino: 'Diretoria' };
  assert.equal(ehParaMim(a, { id: 'paulo' }, 'Diretoria'), true);
  assert.equal(ehParaMim(a, { id: 'beto' }, 'Diretoria'), false);
  assert.equal(ehParaMim({ Usuario_Destino: 'roberta,paulo' }, { id: 'roberta' }, 'Financeiro'), true);
});

test('sem Usuario_Destino, como sempre: Diretoria vê tudo, os outros pelo perfil', () => {
  assert.equal(ehParaMim({ Setor_Destino: 'Financeiro' }, { id: 'beto' }, 'Diretoria'), true);
  assert.equal(ehParaMim({ Setor_Destino: 'Financeiro' }, { id: 'roberta' }, 'Financeiro'), true);
  assert.equal(ehParaMim({ Setor_Destino: 'Diretoria' }, { id: 'roberta' }, 'Financeiro'), false);
  assert.equal(ehParaMim({ Setor_Destino: 'Todos', Usuario_Destino: '' }, { id: 'po' }, 'PO'), true);
});

test('quem dá a ciência e quem aprova, só diretores ativos com a marca', () => {
  const U = [
    { ID: 'paulo', Perfil: 'Diretoria', Ativo: 'true', Pode_Encaminhar_Pagamentos: 'true' },
    { ID: 'beto', Perfil: 'Diretoria', Ativo: 'true', Aprova_Pagamentos: 'true' },
    { ID: 'claudio', Perfil: 'Diretoria', Ativo: 'true', Aprova_Pagamentos: 'true' },
    { ID: 'ex', Perfil: 'Diretoria', Ativo: 'false', Aprova_Pagamentos: 'true' },
    { ID: 'roberta', Perfil: 'Financeiro', Ativo: 'true', Pode_Encaminhar_Pagamentos: 'true' },
  ];
  assert.deepEqual(AV.quemDaCiencia(U), ['paulo']);
  assert.deepEqual(AV.aprovadores(U), ['beto', 'claudio']);
  assert.deepEqual(AV.aprovadores(U, ['beto']), ['claudio']);
  assert.equal(AV.cargoDe(U, 'paulo'), 'Diretor Administrativo');
  assert.equal(AV.cargoDe(U, 'beto'), 'Diretor');
});
