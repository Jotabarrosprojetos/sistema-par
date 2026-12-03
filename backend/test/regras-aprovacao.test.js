// Regras de aprovação do planejamento (revisão de 30/11/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { statusPermitidoNoCorpo, dadosSeguros, camposDescartados, bloqueiaAutoAprovacao, temCentroDeCusto } = require('../src/utils/regrasAprovacao');

test('o corpo do cliente não pode pedir Aprovado nem outros status do servidor', () => {
  for (const s of [undefined, '', 'Rascunho', 'Em Elaboração', 'Pendente Aprovação']) assert.equal(statusPermitidoNoCorpo(s), true, String(s));
  for (const s of ['Aprovado', 'Rejeitado', 'Arquivado', 'Pendente Replanejamento', 'aprovado']) assert.equal(statusPermitidoNoCorpo(s), false, s);
});

test('dadosSeguros descarta _autorizacaoTeto e _baseline do cliente e preserva o _baseline já gravado', () => {
  const corpo = { idProjeto: 'p1', _autorizacaoTeto: { por: 'fraude' }, _baseline: { x: 1 }, valorContrato: 10 };
  const sem = dadosSeguros(corpo, null);
  assert.equal('_autorizacaoTeto' in sem, false);
  assert.equal('_baseline' in sem, false);
  assert.equal(sem.idProjeto, 'p1');
  const existente = { Dados_JSON: JSON.stringify({ _baseline: { real: 2 }, _autorizacaoTeto: { por: 'Diretoria' } }) };
  const com = dadosSeguros(corpo, existente);
  assert.deepStrictEqual(com._baseline, { real: 2 });
  assert.equal('_autorizacaoTeto' in com, false);
  assert.deepStrictEqual(corpo._baseline, { x: 1 }); // não altera o corpo original
});

test('dadosSeguros aguenta Dados_JSON inválido e corpo vazio', () => {
  assert.deepStrictEqual(dadosSeguros(undefined, { Dados_JSON: '{quebrado' }), { comissaoPerc: 7.5 });
});

test('quem criou o plano não o aprova, salvo a Diretoria (o Admin de TI nem aprova plano)', () => {
  const plano = { Criado_Por: 'u1' };
  for (const perfil of ['PO', 'Financeiro', 'Coordenador', 'Comercial']) assert.equal(bloqueiaAutoAprovacao(plano, { id: 'u1', perfil, perfilCadastro: perfil }), true, perfil);
  // Financeiro entra como Admin no login, mas o perfil cadastrado manda
  assert.equal(bloqueiaAutoAprovacao(plano, { id: 'u1', perfil: 'Admin', perfilCadastro: 'Financeiro' }), true);
  assert.equal(bloqueiaAutoAprovacao(plano, { id: 'u1', perfil: 'Admin', perfilCadastro: 'Diretoria' }), false);
  assert.equal(bloqueiaAutoAprovacao(plano, { id: 'u1', perfil: 'Admin', perfilCadastro: 'Admin' }), true);
  // outra pessoa aprova normalmente
  assert.equal(bloqueiaAutoAprovacao(plano, { id: 'u2', perfil: 'PO', perfilCadastro: 'PO' }), false);
  assert.equal(bloqueiaAutoAprovacao({}, { id: 'u1', perfil: 'PO' }), false);
});

test('as rotas usam as regras: POST / valida status e limpa dados; aprovar bloqueia o próprio plano', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'planejamento.js'), 'utf8');
  assert.match(src, /statusPermitidoNoCorpo\(status\)/);
  assert.match(src, /Dados_JSON: JSON\.stringify\(dadosSeguros\(dados, existing\)\)/);
  assert.match(src, /acao === 'aprovar' && bloqueiaAutoAprovacao\(plan, req\.user\)/);
  assert.equal(/Dados_JSON: JSON\.stringify\(dados\)/.test(src), false, 'Dados_JSON não pode gravar o corpo cru');
});

test('o cliente é avisado dos campos descartados e do status recusado', () => {
  assert.deepStrictEqual(camposDescartados({ a: 1, _baseline: {}, _autorizacaoTeto: {} }), ['_autorizacaoTeto', '_baseline']);
  assert.deepStrictEqual(camposDescartados({ a: 1 }), []);
  assert.deepStrictEqual(camposDescartados(undefined), []);
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'planejamento.js'), 'utf8');
  assert.match(src, /NÃO foi gravado/);
  assert.match(src, /Nada foi gravado/);
});

test('o criador é gravado só na primeira vez: salvar de novo não troca o Criado_Por', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'planejamento.js'), 'utf8');
  assert.ok(src.includes('Criado_Por: existing?.Criado_Por || req.user.id'), 'Criado_Por deve manter o existente');
  assert.equal(src.includes('Criado_Por: req.user.id,'), false, 'Criado_Por nao pode ser regravado a cada salvamento');
});

test('aprovar exige o centro de custo do OPP no plano', () => {
  assert.equal(temCentroDeCusto({ ID_Centro_Custo_OPP: '224819' }), true);
  assert.equal(temCentroDeCusto({ ID_Centro_Custo_OPP: 224819 }), true);
  assert.equal(temCentroDeCusto({ ID_Centro_Custo_OPP: '', Dados_JSON: JSON.stringify({ idCentroCustoOpp: '227551' }) }), true);
  for (const p of [null, undefined, {}, { ID_Centro_Custo_OPP: '' }, { ID_Centro_Custo_OPP: '  ' }, { ID_Centro_Custo_OPP: null, Dados_JSON: '{"idCentroCustoOpp":""}' }, { Dados_JSON: '{quebrado' }]) {
    assert.equal(temCentroDeCusto(p), false, JSON.stringify(p));
  }
});

test('/aprovar recusa plano sem centro de custo antes de qualquer outra regra de aprovação', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'planejamento.js'), 'utf8');
  const iCC = src.indexOf("acao === 'aprovar' && !temCentroDeCusto(plan)");
  const iAuto = src.indexOf("acao === 'aprovar' && bloqueiaAutoAprovacao(plan, req.user)");
  assert.ok(iCC > 0 && iAuto > 0, 'regras presentes');
  assert.ok(iCC < iAuto, 'centro de custo vem antes da auto-aprovação');
  assert.ok(src.includes("codigo: 'SEM_CENTRO_DE_CUSTO'"));
});

test('a comissão é fixa em 7,5%: dadosSeguros ignora o valor enviado e as rotas não leem mais a comissão gravada', () => {
  const { COMISSAO_FIXA_PERC } = require('../src/utils/regrasAprovacao');
  assert.equal(COMISSAO_FIXA_PERC, 7.5);
  for (const enviado of [75, '75', 0, 100, undefined, '7,5']) {
    assert.equal(dadosSeguros({ idProjeto: 'p', comissaoPerc: enviado }, null).comissaoPerc, 7.5, String(enviado));
  }
  const raiz = path.join(__dirname, '..', 'src', 'routes');
  for (const arq of ['planejamento.js', 'extrato.js', 'relatorios.js']) {
    const txt = fs.readFileSync(path.join(raiz, arq), 'utf8');
    assert.doesNotMatch(txt, /dados\.comissaoPerc|baseline\.comissaoPerc|plan\.Comissao_Perc/, arq);
  }
});

test('dadosSeguros preserva o idTarefa (ligação com o físico) das medições e dos terceirizados', () => {
  const corpo = { medicoes: [{ etapa: 'M1', idTarefa: 'm1' }], terceirizados: [{ servico: 'S', idTarefa: 't1' }] };
  const r = dadosSeguros(corpo, null);
  assert.equal(r.medicoes[0].idTarefa, 'm1');
  assert.equal(r.terceirizados[0].idTarefa, 't1');
});

test('centro de custo: o nome digitado liga ao ID do OPP só se for igual (sem maiúscula, acento ou espaço repetido) e único', () => {
  const { nomeDoCentroDeCusto, resolverCentroDeCusto } = require('../src/utils/regrasAprovacao');
  const lista = [
    { id_centro_custos: 10, desc_centro_custos: 'ARQ JUAZEIRO DO NORTE COMPLEXO ESPORTIVO' },
    { id_centro_custos: 11, desc_centro_custos: 'ARQ JUAZEIRO DO NORTE' },
    { id_centro_custos: 12, desc_centro_custos: 'ARQ SÃO PAULO' },
    { id_centro_custos: 13, desc_centro_custos: 'INF DUPLICADO' },
    { id_centro_custos: 14, desc_centro_custos: 'inf  duplicado' },
  ];
  assert.deepEqual(resolverCentroDeCusto(lista, '  arq juazeiro do norte   complexo esportivo '), { ok: true, id: '10', nome: 'ARQ JUAZEIRO DO NORTE COMPLEXO ESPORTIVO' });
  assert.equal(resolverCentroDeCusto(lista, 'ARQ SAO PAULO').id, '12');
  assert.equal(resolverCentroDeCusto(lista, 'ARQ JUAZEIRO').motivo, 'NAO_ENCONTRADO'); // parecido não liga
  assert.equal(resolverCentroDeCusto(lista, 'INF DUPLICADO').motivo, 'AMBIGUO');
  assert.equal(resolverCentroDeCusto(lista, '').motivo, 'SEM_NOME');
  assert.equal(resolverCentroDeCusto(null, 'X').motivo, 'NAO_ENCONTRADO');
  assert.equal(nomeDoCentroDeCusto({ Nr_Contrato_OS: ' ABC ' }), 'ABC');
  assert.equal(nomeDoCentroDeCusto({ Nr_Contrato_OS: '', Dados_JSON: '{"nrContratoOS":"XYZ"}' }), 'XYZ');
  assert.equal(nomeDoCentroDeCusto(null), '');
});
