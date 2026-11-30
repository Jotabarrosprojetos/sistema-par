// Relatorio diario da conferencia para a Roberta. node --test
const test = require('node:test');
const assert = require('node:assert');
const { gerarRelatorio, diasUteis } = require('../src/utils/relatorioConferencia');

const achado = (codigo, id, extra = {}) => ({ codigo, chave: `${codigo}|${id}`, projeto: 'Projeto Beta', descricao: `descricao ${id}`, valor: 1500.5, novo: false, desde: '2026-12-01', diasAberto: 0, ...extra });
const retrato = (extra = {}) => ({
  data: '2026-12-04', status: 'ok', erro: '',
  resumo: { planejamentosAprovados: 68, medicoes: 231, titulosOPP: 130, titulosAbertos: 106, paresConferidos: 35, paresNaRegra: 18, comparadoCom: '2026-12-03', tesourariaSemCentroDeCusto: { quantidade: 2, valor: 2800000.19 } },
  achados: [achado('DATA_DIVERGENTE', '333', { novo: true, desde: '2026-12-04' }), achado('TITULO_SEM_MEDICAO', '666', { desde: '2026-12-01' }), achado('MEDICAO_SEM_DATA', 'a:2', { desde: '2026-12-03' })],
  resolvidos: [{ chave: 'DATA_DIVERGENTE|111', codigo: 'DATA_DIVERGENTE', projeto: 'Projeto Alfa', descricao: 'corrigido', valor: 10 }],
  ...extra,
});

test('diasUteis conta segunda a sexta depois da data de abertura', () => {
  assert.equal(diasUteis('2026-12-01', '2026-12-04'), 3); // ter -> sex: qua, qui, sex
  assert.equal(diasUteis('2026-12-04', '2026-12-07'), 1); // sex -> seg: so a segunda
  assert.equal(diasUteis('2026-12-04', '2026-12-04'), 0);
});

test('relatorio do dia: resumo, grupos, codigos e pedido de resposta', () => {
  const { assunto, corpo } = gerarRelatorio(retrato());
  assert.equal(assunto, 'Conferência Par x OPP de 04/12/2026: 3 em aberto, 1 novo(s), 1 resolvido(s)');
  assert.match(corpo, /^Roberta, bom dia\./);
  assert.match(corpo, /comparada com a de 03\/12\/2026/);
  assert.match(corpo, /Novos hoje \(1\)/);
  assert.match(corpo, /Abertos há mais de 2 dias úteis \(1\)/, 'o de 01/12 tem 3 dias uteis');
  assert.match(corpo, /Continuam em aberto, sem mudança, com até 2 dias úteis \(1\), por tipo/);
  assert.match(corpo, /Resolvidos desde o dia anterior \(1\)/);
  assert.match(corpo, /\[DATA_DIVERGENTE\|333\]/);
  assert.match(corpo, /R\$\s?1\.500,50/);
  assert.match(corpo, /2 lançamento\(s\) de tesouraria/);
  assert.match(corpo, /Responda|responda este e-mail/);
  assert.match(corpo, /Abraço,$/);
  assert.ok(!/—|–/.test(corpo), 'sem travessao');
});

test('dia sem retrato valido: diz que nao houve conferencia e nao inventa resultado', () => {
  const { assunto, corpo } = gerarRelatorio({ data: '2026-12-04', status: 'falha_opp', erro: 'OPP 503', resumo: {}, achados: [], resolvidos: [] }, { diasSemConferencia: ['2026-12-02', '2026-12-03'] });
  assert.match(assunto, /não foi feita hoje/);
  assert.match(corpo, /a conferência não foi feita/);
  assert.match(corpo, /não significa que está tudo certo/);
  assert.match(corpo, /OPP 503/);
  assert.match(corpo, /02\/12\/2026, 03\/12\/2026/);
  assert.ok(!/Resumo do dia/.test(corpo));
});

test('dia ok sem achados: diz "Nenhum achado hoje", e acumulado lista os dias sem conferencia', () => {
  const { corpo } = gerarRelatorio(retrato({ achados: [], resolvidos: [] }), { diasSemConferencia: ['2026-12-02'] });
  assert.match(corpo, /Nenhum achado hoje\./);
  assert.match(corpo, /Dias sem conferência desde o último relatório: 02\/12\/2026/);
});

test('primeiro dia, sem retrato anterior, e lista muito longa e cortada com aviso', () => {
  const muitos = Array.from({ length: 130 }, (_, i) => achado('MEDICAO_SEM_DATA', `m${i}`, { novo: true, desde: '2026-12-04' }));
  const { corpo } = gerarRelatorio(retrato({ achados: muitos, resolvidos: [], resumo: { planejamentosAprovados: 1 } }));
  assert.match(corpo, /a primeira, sem dia anterior para comparar/);
  assert.match(corpo, /Novos hoje \(130\)/);
  assert.match(corpo, /e mais 90 itens deste grupo/);
  assert.match(corpo, /titulosOPP|Títulos do OPP lidos: sem dado/);
});

test('resto em aberto vem por tipo, com a soma em reais de cada tipo', () => {
  const antigos = [
    achado('DATA_DIVERGENTE', 'd1', { valor: 1000, desde: '2026-12-04' }), achado('DATA_DIVERGENTE', 'd2', { valor: 250.25, desde: '2026-12-04' }),
    achado('MEDICAO_SEM_DATA', 'm1', { valor: 40, desde: '2026-12-04' }),
  ];
  const { corpo } = gerarRelatorio(retrato({ achados: antigos, resolvidos: [] }));
  assert.match(corpo, /Continuam em aberto, sem mudança, com até 2 dias úteis \(3\), por tipo/);
  assert.match(corpo, /: 2 \(R\$\s?1\.250,25\)\. Quem resolve/);
  assert.match(corpo, /: 1 \(R\$\s?40,00\)\. Quem resolve/);
});

test('novos do dia cabem ate 40 antes do corte; parados e resolvidos cortam em 15', () => {
  const { MAX_NOVOS, MAX_POR_GRUPO } = require('../src/utils/relatorioConferencia');
  assert.equal(MAX_NOVOS, 40);
  assert.equal(MAX_POR_GRUPO, 15);
  const novos = Array.from({ length: 40 }, (_, i) => achado('DATA_DIVERGENTE', `n${i}`, { novo: true, desde: '2026-12-04' }));
  const { corpo } = gerarRelatorio(retrato({ achados: novos, resolvidos: [] }));
  assert.ok(!/e mais \d+ itens/.test(corpo), '40 novos aparecem inteiros');
});

test('o corte de 15 itens nao esconde os maiores nem os mais antigos', () => {
  const miudos = Array.from({ length: 20 }, (_, i) => achado('DATA_DIVERGENTE', `m${i}`, { valor: 10, desde: '2026-11-20', diasAberto: 10 }));
  const grandes = ['x1', 'x2', 'x3'].map((id) => achado('TITULO_SEM_PLANEJAMENTO', id, { valor: 900000, desde: '2026-10-25', diasAberto: 40 }));
  const { corpo } = gerarRelatorio(retrato({ achados: [...miudos, ...grandes], resolvidos: [] }));
  for (const id of ['x1', 'x2', 'x3']) assert.ok(corpo.includes(`[TITULO_SEM_PLANEJAMENTO|${id}]`), `o item grande ${id} sumiu do corte`);
  const miudosNoCorpo = miudos.filter((m) => corpo.includes(`[${m.chave}]`)).length;
  assert.equal(miudosNoCorpo, 12, 'sobram 12 vagas para os miudos (15 menos os 3 grandes)');
  assert.match(corpo, /e mais 8 itens deste grupo/);
});

test('texto do corte dos resolvidos nao diz que seguem em aberto', () => {
  const resolvidos = Array.from({ length: 20 }, (_, i) => ({ chave: `DATA_DIVERGENTE|r${i}`, codigo: 'DATA_DIVERGENTE', projeto: 'P', descricao: 'ok', valor: 5 }));
  const { corpo } = gerarRelatorio(retrato({ resolvidos }));
  assert.match(corpo, /e mais 5 itens deste grupo, já resolvidos/);
});

test('valor em texto brasileiro nao vira NaN', () => {
  const { corpo } = gerarRelatorio(retrato({ achados: [achado('DATA_DIVERGENTE', 'v1', { valor: '1.234,56', novo: true, desde: '2026-12-04' })] }));
  assert.doesNotMatch(corpo, /NaN/);
  assert.match(corpo, /R\$\s?1\.234,56/);
});
