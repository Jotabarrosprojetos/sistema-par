// Regra dos terceirizados: 25% do valorRef por item; 20% do contrato na soma (onde nao ha referencia). node --test
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { passaDoLimitePercentual } = require('../src/utils/dinheiro');
const { calcularTotais } = require('../src/routes/planejamento');
const casos = require('./casos-limite-percentual.json').casos;

test('limite percentual: casos compartilhados, funcao do backend', () => {
  for (const c of casos) assert.equal(passaDoLimitePercentual(c.custo, c.ref, c.limite), c.passa, c.nome);
});

test('limite percentual: os mesmos casos na funcao do frontend', async () => {
  const front = await import(pathToFileURL(path.join(__dirname, '..', '..', 'frontend', 'src', 'utils', 'dinheiro.js')).href);
  for (const c of casos) assert.equal(front.passaDoLimitePercentual(c.custo, c.ref, c.limite), c.passa, `frontend: ${c.nome}`);
});

const base = (terceirizados) => ({ valorContrato: '100.000,00', medicoes: [{ etapa: '1', percentual: '100', valor: '100.000,00' }], terceirizados, equipe: [], despesas: [] });

test('soma dos terceirizados: ate 20% do contrato passa, acima de 20% passa a bloquear, 15% avisa', () => {
  assert.equal(calcularTotais(base([{ servico: 'a', custo: '20.000,00' }])).terceirosUltrapassouTeto, false);
  assert.equal(calcularTotais(base([{ servico: 'a', custo: '20.000,01' }])).terceirosUltrapassouTeto, true);
  assert.equal(calcularTotais(base([{ servico: 'a', custo: '15.000,00' }])).alertaTerceiros, 'aviso');
  assert.equal(calcularTotais(base([{ servico: 'a', custo: '14.999,99' }])).alertaTerceiros, null);
  assert.equal(calcularTotais(base([])).limites.tetoTerceiros, 20);
});

test('item com valorRef: 25% do valorRef, e nao do contrato', () => {
  // 3.000 e 30% do valorRef de 10.000 (acima), mas so 3% do contrato
  const r = calcularTotais(base([{ servico: 'sondagem', valorRef: '10.000,00', custo: '3.000,00' }]));
  assert.equal(r.terceirosUltrapassouTeto, false);
  assert.equal(r.itensAcimaDoRef.length, 1);
  assert.equal(r.itensAcimaDoRef[0].servico, 'sondagem');
  // 2.500 e exatamente 25% do valorRef
  assert.equal(calcularTotais(base([{ servico: 'x', valorRef: '10.000,00', custo: '2.500,00' }])).itensAcimaDoRef.length, 0);
});

test('item sem valorRef nao e conferido item a item (so entra na soma de 20% do contrato)', () => {
  const r = calcularTotais(base([{ servico: 'sem ref', valorRef: '', custo: '9.000,00' }]));
  assert.equal(r.itensAcimaDoRef.length, 0);
  assert.equal(r.terceirosUltrapassouTeto, false);
});

test('despesas internas nao entram na regra dos 25%', () => {
  const r = calcularTotais({ ...base([]), despesasInternas: [{ servico: 'diaria', valorRef: '1.000,00', custo: '900,00' }] });
  assert.equal(r.itensAcimaDoRef.length, 0);
});

// Carregar a rota abre conexoes e temporizadores do servidor, que seguram o processo de teste aberto.
// Encerra o processo de teste depois do ultimo teste, sem esperar por eles.
test.after(() => { setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

test('excesso em reais (frontend): diz quanto passou do limite, 0 quando nao passa', async () => {
  const front = await import(pathToFileURL(path.join(__dirname, '..', '..', 'frontend', 'src', 'utils', 'dinheiro.js')).href);
  assert.equal(front.excessoSobreLimite(250.01, 1000), 0.01);
  assert.equal(front.excessoSobreLimite(250, 1000), 0);
  assert.equal(front.excessoSobreLimite(300, 1000), 50);
  assert.equal(front.excessoSobreLimite(10, 0), 0);
});

test('soma com centavos: contrato de R$ 1,50 com itens de 0,10 e 0,20 (20% exatos) nao bloqueia por ponto flutuante', () => {
  const dados = { valorContrato: '1,50', medicoes: [{ etapa: '1', percentual: '100', valor: '1,50' }], terceirizados: [{ servico: 'a', custo: '0,10' }, { servico: 'b', custo: '0,20' }], equipe: [], despesas: [] };
  assert.equal(calcularTotais(dados).terceirosUltrapassouTeto, false);
});

test('teto justificado: so a autorizacao da Diretoria no planejamento aprovado tira o alerta de teto', () => {
  const { projetosComTetoJustificado, planejamentoJustificado } = require('../src/utils/justificativaTeto');
  const aut = (perfil, justificativa) => ({ _autorizacaoTeto: { por: 'x', perfil, em: '2026-11-29', justificativa } });
  const plano = (id, dados, status = 'Aprovado') => ({ ID_Projeto: id, Status: status, Dados_JSON: JSON.stringify(dados) });
  const longa = 'terceirizacao necessaria por prazo';
  assert.equal(planejamentoJustificado(plano('a', aut('Diretoria', longa))), true);
  assert.equal(planejamentoJustificado(plano('a', aut('Admin', longa))), true);
  assert.equal(planejamentoJustificado(plano('a', aut('PO', longa))), false, 'so Diretoria autoriza');
  assert.equal(planejamentoJustificado(plano('a', aut('Diretoria', 'curta'))), false, 'justificativa exige 20 caracteres');
  assert.equal(planejamentoJustificado(plano('a', aut('Diretoria', longa), 'Pendente Aprovação')), false, 'so vale depois de aprovado');
  assert.equal(planejamentoJustificado(plano('a', { temRessalva: true, justificativaRessalva: longa })), false, 'ressalva do planejador sozinha nao basta');
  assert.equal(planejamentoJustificado(plano('a', { bypassDiretoria: true, justificativaBypass: longa })), false);
  const ids = projetosComTetoJustificado([plano('p1', aut('Diretoria', longa)), plano('p2', {}), plano('p3', aut('Diretoria', longa), 'Rejeitado'), { ID_Projeto: 'p4', Status: 'Aprovado', Dados_JSON: 'quebrado' }]);
  assert.deepEqual([...ids], ['p1']);
});

test('autorizar o teto: pelo perfil cadastrado (Diretoria ou Admin), mesmo quando Financeiro entra como Admin pelo acesso total', () => {
  const { perfilPodeAutorizarTeto } = require('../src/utils/justificativaTeto');
  const { perfilEfetivo } = require('../src/middleware/seguranca');
  assert.equal(perfilPodeAutorizarTeto({ perfil: 'Admin', perfilCadastro: 'Diretoria' }), true);
  assert.equal(perfilPodeAutorizarTeto({ perfil: 'Admin', perfilCadastro: 'Admin' }), true);
  assert.equal(perfilEfetivo({ Perfil: 'Financeiro' }), 'Admin', 'o efetivo do Financeiro e Admin');
  assert.equal(perfilPodeAutorizarTeto({ perfil: 'Admin', perfilCadastro: 'Financeiro' }), false, 'Financeiro nao autoriza o teto');
  assert.equal(perfilPodeAutorizarTeto({ perfil: 'PO', perfilCadastro: 'PO' }), false);
  assert.equal(perfilPodeAutorizarTeto({ perfil: 'Diretoria' }), true, 'token antigo, sem perfilCadastro');
  assert.equal(perfilPodeAutorizarTeto(null), false);
});
