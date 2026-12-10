const test = require('node:test');
const assert = require('node:assert');
const { centrosDoLancamento, classificar } = require('../src/utils/classificacaoPagamento');

const projetos = [
  { Centro_Custo_OPP: 'ESCOLA SAO JOSE', Cliente: 'Prefeitura A', Setor: 'Arquitetura' },
  { Centro_Custo_OPP: 'PRACA CENTRAL', Cliente: 'Prefeitura B', Setor: 'Infraestrutura' },
  { Centro_Custo_OPP: 'CRECHE NORTE', Cliente: 'Prefeitura A', Setor: 'Arquitetura' },
];

test('centros do lançamento: rateio ou cabeçalho', () => {
  assert.deepEqual(centrosDoLancamento({ centro_custo: [{ desc_centro_custos: 'A' }, { desc_centro_custos: 'B' }, { desc_centro_custos: 'A' }] }), ['A', 'B']);
  assert.deepEqual(centrosDoLancamento({ centro_custos_pag: ' Escola ' }), ['Escola']);
  assert.deepEqual(centrosDoLancamento({}), []);
  assert.deepEqual(centrosDoLancamento(null), []);
});

test('classificar: cliente e setor pelo projeto do centro de custo; rateio; sem correspondência', () => {
  assert.deepEqual(classificar(['Escola São José - obra'], projetos), { centroCusto: 'Escola São José - obra', cliente: 'Prefeitura A', setor: 'Arquitetura' });
  assert.deepEqual(classificar(['ESCOLA SAO JOSE', 'CRECHE NORTE'], projetos), { centroCusto: 'ESCOLA SAO JOSE + CRECHE NORTE', cliente: 'Prefeitura A', setor: 'Arquitetura' }, 'rateio com o mesmo cliente e setor');
  assert.deepEqual(classificar(['ESCOLA SAO JOSE', 'PRACA CENTRAL'], projetos), { centroCusto: 'ESCOLA SAO JOSE + PRACA CENTRAL', cliente: 'Vários', setor: 'Vários' });
  assert.deepEqual(classificar(['CENTRO QUE NAO EXISTE'], projetos), { centroCusto: 'CENTRO QUE NAO EXISTE', cliente: '', setor: '' });
  assert.deepEqual(classificar([], projetos), { centroCusto: '', cliente: '', setor: '' });
});

test('classificar: "OBRA 1" não casa com "OBRA 10"; vence o cadastro mais longo', () => {
  const ps = [{ Centro_Custo_OPP: 'OBRA 1', Cliente: 'A', Setor: 'S1' }, { Centro_Custo_OPP: 'OBRA 10', Cliente: 'B', Setor: 'S2' }];
  assert.equal(classificar(['OBRA 10'], ps).cliente, 'B');
  assert.equal(classificar(['OBRA 1'], ps).cliente, 'A');
  assert.equal(classificar(['OBRA 10 - fase 2'], ps).cliente, 'B');
  assert.equal(classificar(['OBRA 11'], ps).cliente, '', 'sem correspondência segura');
});

test('centro de custo ADMINISTRATIVO: despesa da empresa, sem projeto', () => {
  const { ehCentroAdministrativo } = require('../src/utils/classificacaoPagamento');
  assert.equal(ehCentroAdministrativo(['ADMINISTRATIVO']), true);
  assert.equal(ehCentroAdministrativo(['Administrativo - geral']), true);
  assert.equal(ehCentroAdministrativo(['ADMINISTRATIVO', 'ESCOLA SAO JOSE']), false, 'rateio com projeto não é só administrativo');
  assert.equal(ehCentroAdministrativo([]), false);
  assert.deepEqual(classificar(['ADMINISTRATIVO'], projetos), { centroCusto: 'ADMINISTRATIVO', cliente: 'Empresa (administrativo)', setor: 'Administrativo' });
});
