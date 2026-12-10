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
