// Regras da aprovação de pagamentos da diretoria (Beto, 01/12/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/utils/pagamentos');

const tok = (perfilCadastro) => ({ id: 'x', perfil: 'Admin', perfilCadastro });
const usr = (extra) => ({ Ativo: 'true', ...extra });

test('encaminhar exige a permissão avulsa E ser Financeiro ou Diretoria; Gabriela sem a marca não; Ricardo (Comercial) só com a marca e o perfil certo', () => {
  assert.equal(P.podeEncaminhar(usr({ Pode_Encaminhar_Pagamentos: 'true' }), tok('Diretoria')), true, 'Paulo');
  assert.equal(P.podeEncaminhar(usr({ Pode_Encaminhar_Pagamentos: 'true' }), tok('Financeiro')), true, 'Roberta');
  assert.equal(P.podeEncaminhar(usr({}), tok('Financeiro')), false, 'Gabriela, sem a marca');
  assert.equal(P.podeEncaminhar(usr({ Pode_Encaminhar_Pagamentos: 'false' }), tok('Diretoria')), false, 'Beto sem a marca');
  assert.equal(P.podeEncaminhar(usr({ Pode_Encaminhar_Pagamentos: 'true' }), tok('Comercial')), true, 'Ricardo nas férias da Roberta');
  assert.equal(P.podeEncaminhar(usr({}), tok('Comercial')), false, 'Ricardo sem a marca');
  assert.equal(P.podeEncaminhar(usr({ Pode_Encaminhar_Pagamentos: 'true' }), tok('PO')), false, 'perfil que não trata de pagamentos');
  assert.equal(P.podeEncaminhar(usr({ Pode_Encaminhar_Pagamentos: 'true', Ativo: 'false' }), tok('Diretoria')), false, 'conta desativada');
  assert.equal(P.podeEncaminhar(null, tok('Diretoria')), false);
  assert.equal(P.flagLigada('Sim'), true);
  assert.equal(P.flagLigada(''), false);
});

test('aprovador: só diretor com a marca; Paulo (diretor sem a marca) não aprova; quem dá ciência é diretor com a permissão de encaminhar', () => {
  assert.equal(P.ehAprovador(usr({ Aprova_Pagamentos: 'true' }), tok('Diretoria')), true, 'Beto ou Cláudio');
  assert.equal(P.ehAprovador(usr({ Pode_Encaminhar_Pagamentos: 'true' }), tok('Diretoria')), false, 'Paulo não aprova');
  assert.equal(P.ehAprovador(usr({ Aprova_Pagamentos: 'true' }), tok('Financeiro')), false, 'marca sem ser diretor não vale');
  assert.equal(P.podeDarCiencia(usr({ Pode_Encaminhar_Pagamentos: 'true' }), tok('Diretoria')), true, 'Paulo dá a ciência');
  assert.equal(P.podeDarCiencia(usr({ Pode_Encaminhar_Pagamentos: 'true' }), tok('Financeiro')), false, 'a Roberta não dá a ciência de si mesma');
});

const t = (id, parte, vencimento, aberto, diasAtraso = 0) => ({ id, parte, descricao: 'Conta ' + id, observacao: '', vencimento, aberto, diasAtraso });
const pagar = { noPeriodo: [t('1', 'A', '2026-12-02', 100000), t('2', 'B', '2026-12-03', 200000), t('3', 'C', '2026-12-04', 300000)], atrasadas: [t('9', 'ATRASADO', '2026-11-20', 50000, 11)] };

test('montar itens: os marcados vêm como encaminhados, o resto do período e o atrasado entram como não encaminhados; marcado que não existe é avisado', () => {
  const r = P.montarItens(pagar, ['1', '3', '999']);
  assert.deepEqual(r.naoEncontrados, ['999']);
  assert.deepEqual(r.itens.map((i) => [i.idTitulo, i.encaminhado]), [['1', true], ['3', true], ['9', false], ['2', false]].sort(() => 0));
});

test('montar itens (10 boletos, 8 encaminhados): os 2 que ficaram fora aparecem à parte', () => {
  const dez = { noPeriodo: Array.from({ length: 10 }, (_, i) => t(String(i + 1), 'F' + i, '2026-12-0' + ((i % 5) + 1), 1000)), atrasadas: [] };
  const r = P.montarItens(dez, ['1', '2', '3', '4', '5', '6', '7', '8']);
  assert.equal(r.itens.filter((i) => i.encaminhado).length, 8);
  assert.deepEqual(r.itens.filter((i) => !i.encaminhado).map((i) => i.idTitulo).sort(), ['10', '9']);
});

test('situação do item: na reunião exige o voto de todos os aprovadores; um Adiado adia; voto trocado vale o último; excepcional vale sozinho', () => {
  const v = (porId, decisao, extra = {}) => ({ porId, decisao, ...extra });
  assert.equal(P.situacaoItem([], 2), 'Pendente');
  assert.equal(P.situacaoItem([v('beto', 'Aprovado')], 2), 'Pendente', 'só um dos dois votou');
  assert.equal(P.situacaoItem([v('beto', 'Aprovado'), v('claudio', 'Aprovado')], 2), 'Aprovado');
  assert.equal(P.situacaoItem([v('beto', 'Aprovado'), v('claudio', 'Adiado')], 2), 'Adiado');
  assert.equal(P.situacaoItem([v('beto', 'Adiado'), v('beto', 'Aprovado'), v('claudio', 'Aprovado')], 2), 'Aprovado', 'o último voto do Beto vale');
  assert.equal(P.situacaoItem([v('beto', 'Aprovado', { excepcional: true })], 2), 'Aprovado', 'aprovação excepcional de um só');
  assert.equal(P.situacaoItem([v('beto', 'Aprovado')], 1), 'Aprovado', 'com um só aprovador ativo (Cláudio desativado), basta ele');
  assert.equal(P.situacaoItem([v('beto', 'Aprovado')], 0), 'Pendente', 'sem aprovador ativo nada se aprova');
});

test('status da lista (ciência, decisão, validação, encaminhada, cancelada), lista única aberta e visibilidade por quem é', () => {
  const nova = { Criada_Por_ID: 'roberta', Ciente_Por: '', Fechada_Em: '', Encaminhada_Em: '', Cancelada_Em: '' };
  assert.equal(P.statusLista(nova), P.STATUS.CIENCIA);
  assert.equal(P.statusLista({ ...nova, Ciente_Por: 'Paulo' }), P.STATUS.DECISAO);
  assert.equal(P.statusLista({ ...nova, Ciente_Por: 'Paulo', Fechada_Em: '2026-12-08' }), P.STATUS.VALIDACAO, 'os aprovadores concluíram: quem deu a ciência valida');
  assert.equal(P.statusLista({ ...nova, Ciente_Por: 'Paulo', Fechada_Em: '2026-12-08', Encaminhada_Em: '2026-12-08' }), P.STATUS.ENCAMINHADA);
  assert.equal(P.statusLista({ ...nova, Cancelada_Em: '2026-12-08' }), P.STATUS.CANCELADA);
  for (const aberta of [nova, { ...nova, Ciente_Por: 'Paulo' }, { ...nova, Ciente_Por: 'Paulo', Fechada_Em: 'x' }]) assert.equal(P.listaAberta(aberta), true);
  for (const fechada of [{ ...nova, Encaminhada_Em: 'x' }, { ...nova, Cancelada_Em: 'x' }]) assert.equal(P.listaAberta(fechada), false, 'só quem está encaminhada ou cancelada libera outra lista');
  const v = (extra) => ({ aprovador: false, encaminhador: false, idUsuario: 'x', perfil: 'PO', ...extra });
  assert.equal(P.listaVisivelPara(nova, v({ aprovador: true, idUsuario: 'beto', perfil: 'Diretoria' })), true, 'Beto vê a lista na fase de ciência, só para ler');
  assert.equal(P.listaVisivelPara({ ...nova, Ajustes: JSON.stringify([{ por: 'Paulo', porId: 'paulo', em: '2026-12-10T10:00:00Z', motivo: 'ajustar' }]) }, v({ aprovador: true, idUsuario: 'beto', perfil: 'Diretoria' })), false, 'com a Roberta ajustando, a Diretoria não vê');
  assert.equal(P.listaVisivelPara({ ...nova, Ciente_Por: 'Paulo' }, v({ aprovador: true, idUsuario: 'beto', perfil: 'Diretoria' })), true);
  assert.equal(P.listaVisivelPara(nova, v({ encaminhador: true, idUsuario: 'paulo' })), true, 'o Paulo vê para dar a ciência');
  assert.equal(P.listaVisivelPara(nova, v({ idUsuario: 'roberta', perfil: 'Financeiro' })), true, 'a Roberta vê a própria lista');
  assert.equal(P.listaVisivelPara({ ...nova, Ciente_Por: 'Paulo' }, v({ idUsuario: 'gabriela', perfil: 'Financeiro' })), false, 'o Financeiro só vê depois de encaminhada');
  assert.equal(P.listaVisivelPara({ ...nova, Ciente_Por: 'Paulo', Fechada_Em: 'x', Encaminhada_Em: 'y' }, v({ idUsuario: 'gabriela', perfil: 'Financeiro' })), true, 'encaminhada: o Financeiro vê o que pagar');
  assert.equal(P.listaVisivelPara({ ...nova, Ciente_Por: 'Paulo', Encaminhada_Em: 'y' }, v({ idUsuario: 'ricardo', perfil: 'Comercial' })), false, 'Comercial sem a permissão não vê');
});

test('divergência: um aprova e o outro adia', () => {
  assert.equal(P.divergente([{ decisao: 'Aprovado' }, { decisao: 'Adiado' }]), true);
  assert.equal(P.divergente([{ decisao: 'Aprovado' }, { decisao: 'Aprovado' }]), false);
  assert.equal(P.divergente([{ decisao: 'Adiado' }]), false);
});

test('marcas de título que reaparece: aprovado e ainda em aberto (baixa pendente?) e adiado antes, com os motivos; o histórico acumula', () => {
  const hist = [
    { idTitulo: 'A', encaminhadaEm: '2026-12-01T10:00:00Z', situacaoFinal: 'Adiado', adiadoPor: [{ por: 'Cláudio', motivo: 'não reconheço a dívida' }] },
    { idTitulo: 'A', encaminhadaEm: '2026-12-08T10:00:00Z', situacaoFinal: 'Aprovado', adiadoPor: [] },
    { idTitulo: 'B', encaminhadaEm: '2026-12-08T10:00:00Z', situacaoFinal: 'Adiado', adiadoPor: [{ por: 'Beto', motivo: 'pagar semana que vem' }, { por: 'Cláudio', motivo: '' }] },
  ];
  const r = P.avisosDosTitulos(['A', 'B', 'C'], hist);
  assert.equal(r.A.tipo, 'REAPARECE_APROVADO');
  assert.match(r.A.texto, /JÁ AUTORIZADO/);
  assert.ok(r.A.texto.includes('adiado em 01/12/2026 (Cláudio: não reconheço a dívida) → autorizado em 08/12/2026'), 'o histórico guarda as duas passagens, da mais antiga à mais nova');
  assert.match(r.A.texto, /baixa ficou pendente/);
  assert.equal(r.B.tipo, 'ADIADO_ANTES');
  assert.match(r.B.texto, /Beto: pagar semana que vem · Cláudio/);
  assert.equal(r.C, undefined, 'título nunca visto não tem marca');
});

test('totais do documento final: aprovado, adiado, incluídos e retirados pela diretoria, excepcionais', () => {
  const i = (situacao, encaminhado, valorCentavos, excepcional = false) => ({ situacao, encaminhado, valorCentavos, excepcional });
  const r = P.totais([i('Aprovado', true, 100000), i('Aprovado', false, 50000), i('Adiado', true, 30000), i('Adiado', false, 20000), i('Pendente', true, 10000), i('Aprovado', true, 5000, true)]);
  assert.equal(r.aprovadoCentavos, 155000);
  assert.equal(r.adiadoCentavos, 50000);
  assert.equal(r.pendenteCentavos, undefined, 'o "sem decisão" é calculado na tela, só dos encaminhados');
  assert.equal(r.incluidosPelaDiretoria, 1, 'aprovado e não encaminhado pelo Paulo');
  assert.equal(r.retiradosPelaDiretoria, 1, 'encaminhado e adiado');
  assert.equal(r.excepcionais, 1);
});
