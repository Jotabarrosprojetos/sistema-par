// Linha de corte de 01/12/2026: soma das medições = valor do contrato, até o centavo. node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const { conferirMedicoesContrato, mensagemMedicoesContrato } = require('../src/utils/medicoesContrato');

const med = (...v) => v.map((valor) => ({ valor }));

test('bate exatamente, em texto BR ou em número', () => {
  assert.equal(conferirMedicoesContrato({ valorContrato: '1.000,00', medicoes: med('400,00', 600) }).ok, true);
  assert.equal(conferirMedicoesContrato({ valorContrato: 54536.79, medicoes: med('27268,40', '27268,39') }).ok, true);
  assert.equal(conferirMedicoesContrato({ valorContrato: '0,3', medicoes: med(0.1, 0.2) }).ok, true); // ponto flutuante
});

test('um centavo de diferença já não passa (os três casos reais de 01/12)', () => {
  const a = conferirMedicoesContrato({ valorContrato: '54.536,79', medicoes: med('54.537,79') });
  assert.equal(a.ok, false); assert.equal(a.diferenca, 1);
  const b = conferirMedicoesContrato({ valorContrato: '255.032,46', medicoes: med('255.032,41') });
  assert.equal(b.ok, false); assert.equal(b.diferenca, -0.05);
  const c = conferirMedicoesContrato({ valorContrato: '5.538,80', medicoes: med('3.877,16') });
  assert.equal(c.ok, false); assert.equal(c.diferenca, -1661.64);
});

test('contrato com valor e sem medição não passa; sem valor de contrato não há o que conferir', () => {
  assert.equal(conferirMedicoesContrato({ valorContrato: '1.000,00', medicoes: [] }).ok, false);
  assert.equal(conferirMedicoesContrato({ valorContrato: '', medicoes: med(10) }).ok, true);
});

test('a mensagem diz o contrato, a soma e a diferença', () => {
  const m = mensagemMedicoesContrato(conferirMedicoesContrato({ valorContrato: '5.538,80', medicoes: med('3.877,16') }));
  assert.match(m, /R\$ 3\.877,16/); assert.match(m, /R\$ 5\.538,80/); assert.match(m, /R\$ 1\.661,64 a menos/);
});

test('a rota confere ao enviar para aprovação e ao aprovar, e Rascunho fica livre', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'planejamento.js'), 'utf8');
  assert.equal((src.match(/conferirMedicoesContrato\(/g) || []).length, 2);
  const post = src.slice(src.indexOf("if (status !== 'Rascunho') {"), src.indexOf('if (totais.margemAbaixoMinimo'));
  assert.match(post, /conferirMedicoesContrato\(dados\)/);
  assert.match(src, /MEDICOES_DIFERENTES_DO_CONTRATO/);
});
