// Liga ao ID do OPP o plano aprovado só com o nome (Financeiro criou o centro de custo depois). node --test
const test = require('node:test');
const assert = require('node:assert');
const { ligarCentrosPendentes } = require('../src/services/centroCustoPendenteService');
const { resolverCentroDeCusto } = require('../src/utils/regrasAprovacao');

test('ID 0 ou vazio do OPP não vale como vínculo', () => {
  assert.equal(resolverCentroDeCusto([{ id_centro_custos: 0, desc_centro_custos: 'X' }], 'X').motivo, 'NAO_ENCONTRADO');
  assert.equal(resolverCentroDeCusto([{ id_centro_custos: '0', desc_centro_custos: 'X' }], 'X').motivo, 'NAO_ENCONTRADO');
  assert.equal(resolverCentroDeCusto([{ id_centro_custos: '', desc_centro_custos: 'X' }], 'X').motivo, 'NAO_ENCONTRADO');
});

test('liga só aprovados com nome igual e único; não toca em quem já tem ID, em rascunho, em nome parecido ou repetido', async () => {
  const planos = [
    { ID: 'a', Status: 'Aprovado', Nr_Contrato_OS: 'ARQ A', ID_Centro_Custo_OPP: '' },
    { ID: 'b', Status: 'Aprovado', Nr_Contrato_OS: 'ARQ B PARECIDO', ID_Centro_Custo_OPP: '' },
    { ID: 'c', Status: 'Aprovado', Nr_Contrato_OS: 'ARQ DUP', ID_Centro_Custo_OPP: '' },
    { ID: 'd', Status: 'Aprovado', Nr_Contrato_OS: 'ARQ A', ID_Centro_Custo_OPP: '999' },
    { ID: 'e', Status: 'Rascunho', Nr_Contrato_OS: 'ARQ A', ID_Centro_Custo_OPP: '' },
  ];
  const gravados = [];
  const db = {
    async findRows(t, pred) { return planos.filter(pred); },
    async updateRowById(t, campo, id, dados) { gravados.push({ id, dados }); return true; },
  };
  const opp = async () => [
    { id_centro_custos: 1, desc_centro_custos: 'ARQ A' },
    { id_centro_custos: 2, desc_centro_custos: 'ARQ B' },
    { id_centro_custos: 3, desc_centro_custos: 'ARQ DUP' },
    { id_centro_custos: 4, desc_centro_custos: 'arq dup' },
  ];
  const r = await ligarCentrosPendentes(db, opp);
  assert.deepEqual(r, { pendentes: 3, ligados: 1, aindaPendentes: 2 });
  assert.equal(gravados.length, 1);
  assert.equal(gravados[0].id, 'a');
  assert.equal(gravados[0].dados.ID_Centro_Custo_OPP, '1');
});

test('sem pendentes: nem consulta o OPP', async () => {
  let chamou = false;
  const r = await ligarCentrosPendentes({ async findRows() { return []; } }, async () => { chamou = true; return []; });
  assert.equal(chamou, false);
  assert.equal(r.pendentes, 0);
});

test('trava: plano com centro de custo ligado ignora nome e ID que o cliente mandar; plano sem ID continua editável', () => {
  const { aplicarTravaCentroCusto } = require('../src/utils/regrasAprovacao');
  const ligado = { Nr_Contrato_OS: 'ARQ A', ID_Centro_Custo_OPP: '10' };
  const r = aplicarTravaCentroCusto({ nrContratoOS: 'MUDOU', idCentroCustoOpp: '', valorContrato: 5 }, ligado);
  assert.equal(r.nrContratoOS, 'ARQ A');
  assert.equal(r.idCentroCustoOpp, '10');
  assert.equal(r.valorContrato, 5);
  const soJson = { Nr_Contrato_OS: 'ARQ B', ID_Centro_Custo_OPP: '', Dados_JSON: '{"idCentroCustoOpp":"22"}' };
  assert.equal(aplicarTravaCentroCusto({ nrContratoOS: 'X' }, soJson).idCentroCustoOpp, '22');
  for (const livre of [null, undefined, { Nr_Contrato_OS: 'SO NOME', ID_Centro_Custo_OPP: '' }]) {
    assert.deepEqual(aplicarTravaCentroCusto({ nrContratoOS: 'NOVO', idCentroCustoOpp: '' }, livre), { nrContratoOS: 'NOVO', idCentroCustoOpp: '' });
  }
  const entrada = { nrContratoOS: 'M' };
  aplicarTravaCentroCusto(entrada, ligado);
  assert.equal(entrada.nrContratoOS, 'M', 'não altera o objeto recebido');
});
