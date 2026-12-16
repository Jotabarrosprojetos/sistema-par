// Botões "Aprovações" e "Financeiro" do topo (Beto, 16/12/2026): pendências pelo estado, não pelo aviso. node --test
const test = require('node:test');
const assert = require('node:assert');
const { aprovacoesDe, financeiroDe } = require('../src/utils/pendencias');
const { naCentral, avisoFinanceiro, grupoDoAlerta } = require('../src/utils/alertasCentral');

const beto = { id: 'beto', perfilCadastro: 'Diretoria', perfilBanco: 'Diretoria', encaminha: false, aprova: true, daCiencia: false };
const claudio = { ...beto, id: 'claudio' };
const paulo = { id: 'paulo', perfilCadastro: 'Diretoria', perfilBanco: 'Diretoria', encaminha: true, aprova: false, daCiencia: true };
const roberta = { id: 'roberta', perfilCadastro: 'Financeiro', perfilBanco: 'Financeiro', encaminha: true, aprova: false, daCiencia: false };
const po = { id: 'po', perfilCadastro: 'PO', perfilBanco: 'PO', encaminha: false, aprova: false, daCiencia: false };

const lista = (extra) => ({ ID: 'L1', Periodo_De: '2026-12-14', Periodo_Ate: '2026-12-18', Criada_Por_ID: 'roberta', Criada_Em: '2026-12-14T10:00:00Z', Concluidos: '[]', Ajustes: '[]', ...extra });
const comCiencia = { Ciente_Por: 'Paulo', Ciente_Por_ID: 'paulo', Ciente_Em: '2026-12-15T09:00:00Z', Aprovadores_IDs: '["beto","claudio"]' };

test('lista com a ciência do Paulo: é a vez do Beto e do Cláudio, não do Paulo nem da Roberta', () => {
  const ls = [lista(comCiencia)];
  for (const eu of [beto, claudio]) {
    const f = financeiroDe(ls, [], eu);
    assert.equal(f.mostrar, true);
    assert.equal(f.itens.length, 1);
    assert.equal(f.itens[0].suaVez, true);
    assert.match(f.itens[0].etapa, /faltam 2 de 2/);
    assert.equal(f.itens[0].link, '/pagamentos/L1');
  }
  assert.equal(financeiroDe(ls, [], paulo).itens[0].suaVez, false);
  assert.equal(financeiroDe(ls, [], roberta).itens[0].suaVez, false);
});

test('quem já concluiu a decisão sai da vez; o outro continua', () => {
  const ls = [lista({ ...comCiencia, Concluidos: '[{"porId":"beto"}]' })];
  assert.equal(financeiroDe(ls, [], beto).itens[0].suaVez, false);
  assert.equal(financeiroDe(ls, [], claudio).itens[0].suaVez, true);
  assert.match(financeiroDe(ls, [], claudio).itens[0].etapa, /falta 1 de 2/);
});

test('ciência é a vez do Paulo; validação é de quem deu a ciência; ajuste é de quem criou', () => {
  assert.equal(financeiroDe([lista()], [], paulo).itens[0].suaVez, true);
  assert.equal(financeiroDe([lista()], [], beto).itens[0].suaVez, false);
  const fechada = lista({ ...comCiencia, Fechada_Em: '2026-12-16T10:00:00Z' });
  assert.equal(financeiroDe([fechada], [], paulo).itens[0].suaVez, true);
  assert.equal(financeiroDe([fechada], [], beto).itens[0].suaVez, false);
  const ajuste = lista({ Ajustes: '[{"motivo":"x"}]' });
  assert.equal(financeiroDe([ajuste], [], roberta).itens[0].suaVez, true);
});

test('encaminhada ou cancelada não aparece; PO não vê o botão', () => {
  assert.equal(financeiroDe([lista({ ...comCiencia, Encaminhada_Em: '2026-12-16' })], [], beto).itens.length, 0);
  assert.equal(financeiroDe([lista({ Cancelada_Em: '2026-12-16' })], [], paulo).itens.length, 0);
  assert.deepEqual(financeiroDe([lista(comCiencia)], [], po), { mostrar: false, itens: [] });
});

test('excepcional: depois da ciência, a vez é dos aprovadores do retrato, menos quem pediu', () => {
  const a = { ID: 'A1', Fornecedor: 'Fornecedor X', Valor_Centavos: '123456', Solicitada_Por_ID: 'roberta', Solicitada_Em: '2026-12-15T08:00:00Z', ...comCiencia };
  const f = financeiroDe([], [a], beto);
  assert.equal(f.itens[0].tipo, 'excepcional');
  assert.equal(f.itens[0].suaVez, true);
  assert.match(f.itens[0].titulo, /1\.234,56/);
  assert.equal(f.itens[0].link, '/autorizacoes/A1');
  assert.equal(financeiroDe([], [{ ...a, Solicitada_Por_ID: 'beto' }], beto).itens[0].suaVez, false);
  // quem deu a ciência não decide, mesmo com a marca de aprovador (regra da rota /decisao)
  assert.equal(financeiroDe([], [a], { ...paulo, aprova: true }).itens[0].suaVez, false);
  assert.equal(financeiroDe([], [{ ...a, Ciente_Por: '', Ciente_Por_ID: '', Aprovadores_IDs: '' }], paulo).itens[0].suaVez, true);
  assert.equal(financeiroDe([], [{ ...a, Decisao: 'Reprovado', Decidida_Em: '2026-12-16' }], paulo).itens[0].etapa.startsWith('Reprovada'), true);
  const decidida = { ...a, Decisao: 'Aprovado', Decidida_Em: '2026-12-16T08:00:00Z' };
  assert.equal(financeiroDe([], [decidida], paulo).itens[0].suaVez, true);
  assert.equal(financeiroDe([], [decidida], beto).itens[0].suaVez, false);
});

test('o que é a minha vez vem primeiro', () => {
  const minha = lista({ ...comCiencia, ID: 'L2', Criada_Em: '2026-12-16T10:00:00Z' });
  const deOutro = lista({ ID: 'L1' });
  const f = financeiroDe([deOutro, minha], [], beto);
  assert.deepEqual(f.itens.map((i) => i.id), ['L2', 'L1']);
});

test('Aprovações: só a Diretoria; os mesmos planos que a tela de Aprovação lista', () => {
  const planos = [{ ID: 'p1', Nome_Projeto: 'ARQ-1', Status: 'Pendente Aprovação', Atualizado_Em: '2026-12-15' },
    { ID: 'p2', Nome_Projeto: 'ARQ-2', Status: 'Aprovado' }, { ID: 'p3', Nome_Projeto: 'ARQ-3', Status: 'Pendente Replanejamento' }, { ID: 'p4', Nome_Projeto: 'ARQ-4', Status: 'Pendente Aprovacao' }];
  const a = aprovacoesDe(planos, beto);
  assert.equal(a.mostrar, true);
  assert.deepEqual(a.itens.map((i) => i.id).sort(), ['p1', 'p4']);
  assert.ok(a.itens.every((i) => i.suaVez && i.link === '/aprovacao'));
  assert.deepEqual(aprovacoesDe(planos, roberta), { mostrar: false, itens: [] });
});

test('central de alertas gerais sem pagamentos, excepcional e aprovação de plano', () => {
  for (const t of ['PAGAMENTOS_DECISAO', 'AUTORIZACAO_CIENCIA', 'PAGAMENTOS_ENCAMINHADA', 'PLANEJAMENTO_PENDENTE_APROVACAO']) assert.equal(naCentral({ Tipo_Alerta: t }, 'Diretoria'), false, t);
  assert.equal(naCentral({ Tipo_Alerta: 'REPLANEJAMENTO_SOLICITADO' }, 'Diretoria'), true); // ciência de plano reaberto: fica no sino
  assert.equal(naCentral({ Tipo_Alerta: 'PLANEJAMENTO_PENDENTE_APROVACAO' }, 'Admin'), true);
  for (const t of ['FATURA_VENCIDA', 'MARGEM_ABAIXO_MINIMO', 'REPLANEJAMENTO_APROVADO']) assert.equal(naCentral({ Tipo_Alerta: t }), true, t);
  // Coordenador e Admin não têm o botão Aprovações: o aviso de plano encaminhado continua na central deles
  assert.equal(naCentral({ Tipo_Alerta: 'PLANEJAMENTO_PENDENTE_APROVACAO' }, 'Coordenador'), true);
  assert.equal(naCentral({ Tipo_Alerta: 'PLANEJAMENTO_PENDENTE_APROVACAO' }, 'Diretoria'), false);
  assert.equal(naCentral({ Tipo_Alerta: 'PAGAMENTOS_DECISAO' }, 'Coordenador'), false);
  assert.equal(grupoDoAlerta({ Tipo_Alerta: 'AUTORIZACAO_DECIDIDA_INFO' }), 'financeiro');
  assert.equal(avisoFinanceiro({ Tipo_Alerta: 'PAGAMENTOS_ENCAMINHADA' }), true);
  assert.equal(avisoFinanceiro({ Tipo_Alerta: 'PAGAMENTOS_DECISAO' }), false); // etapa: já está no botão pelo estado
});
