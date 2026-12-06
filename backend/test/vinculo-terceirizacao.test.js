// Vínculo de terceirização (bloco 2.2): regras puras e sugestão. node --test
const test = require('node:test');
const assert = require('node:assert');
const V = require('../src/utils/vinculoTerceirizacao');

const plano = { ID: 'pl1', ID_Projeto: 'p1' };
const itens = V.itensDoPlanoComChave(plano, [
  { servico: 'Levantamento cadastral', idTarefa: 'F1' },
  { servico: 'Topografia', idTarefa: 'F2' },
  { servico: 'Sondagem geotécnica' },
]);

test('chave do item: com tarefa física é t:<id> (estável); sem ela, plano#índice; carrega o projeto', () => {
  assert.strictEqual(itens[1].chave, 't:F2');
  assert.strictEqual(itens[2].chave, 'pl1#2');
  assert.strictEqual(itens[1].idProjeto, 'p1');
  assert.strictEqual(itens[2].idTarefaFisica, '');
});

test('idsLigados devolve a outra ponta, nos dois sentidos, sem repetir', () => {
  assert.deepStrictEqual(V.idsLigados({ id: 'C1', linked_tasks: [{ task_id: 'C1', link_id: 'F1' }, { task_id: 'F1', link_id: 'C1' }] }), ['F1']);
  assert.deepStrictEqual(V.idsLigados({ id: 'C1', linked_tasks: [{ task_id: 'F2', link_id: 'C1' }] }), ['F2']);
  assert.deepStrictEqual(V.idsLigados({ id: 'C1' }), []);
});

test('sugestão alta quando a tarefa física do item está ligada ao contrato', () => {
  const r = V.sugerirParaProjeto([{ ID: 'c1', Servico: 'X', IDs_Tarefas_Ligadas: 'F2' }], itens, []);
  assert.strictEqual(r[0].confianca, 'alta');
  assert.strictEqual(r[0].chave, 't:F2');
});

test('ligada a dois itens: não sugere, pede para escolher', () => {
  const r = V.sugerirParaProjeto([{ ID: 'c1', IDs_Tarefas_Ligadas: 'F1,F2' }], itens, []);
  assert.strictEqual(r[0].chave, '');
  assert.match(r[0].motivo, /mais de um item/);
});

test('só nome parecido: confiança baixa; sem nada: motivo de não sugerir', () => {
  const baixa = V.sugerirParaProjeto([{ ID: 'c1', Servico: 'Sondagem geotécnica - Agência X' }], itens, []);
  assert.strictEqual(baixa[0].confianca, 'baixa');
  const nada = V.sugerirParaProjeto([{ ID: 'c2', Servico: 'Outra coisa' }], itens, []);
  assert.strictEqual(nada[0].chave, '');
  assert.match(nada[0].motivo, /não tem tarefa ligada/);
});

test('item já ocupado e contrato já vinculado não entram na sugestão', () => {
  const vinc = [{ ID_Terceirizado: 'c9', Item_Chave: 't:F2', Situacao: 'ativo' }];
  const r = V.sugerirParaProjeto([{ ID: 'c1', IDs_Tarefas_Ligadas: 'F2' }, { ID: 'c9' }], itens, vinc);
  assert.strictEqual(r.length, 1);
  assert.strictEqual(r[0].chave, '');
});

test('vínculo desfeito não ocupa o item', () => {
  const vinc = [{ ID_Terceirizado: 'c9', Item_Chave: 't:F2', Situacao: 'desfeito' }];
  const r = V.sugerirParaProjeto([{ ID: 'c1', IDs_Tarefas_Ligadas: 'F2' }], itens, vinc);
  assert.strictEqual(r[0].chave, 't:F2');
});

test('confirmação: livre passa; projeto diferente e repetido são recusados', () => {
  const contrato = { ID: 'c1', ID_Projeto: 'p1' };
  assert.deepStrictEqual(V.avaliarConfirmacao({ contrato, item: itens[0], vinculos: [] }), { ok: true, excecao: false });
  assert.strictEqual(V.avaliarConfirmacao({ contrato: { ID: 'c1', ID_Projeto: 'p2' }, item: itens[0], vinculos: [] }).codigo, 'OUTRO_PROJETO');
  const vinc = [{ ID_Terceirizado: 'c1', Item_Chave: 't:F1', Situacao: 'ativo' }];
  assert.strictEqual(V.avaliarConfirmacao({ contrato, item: itens[0], vinculos: vinc }).codigo, 'JA_VINCULADO');
});

test('um para um: quem não é Diretoria é barrado; Diretoria precisa de justificativa', () => {
  const contrato = { ID: 'c1', ID_Projeto: 'p1' };
  const vinc = [{ ID_Terceirizado: 'c1', Item_Chave: 't:F1', Situacao: 'ativo' }];
  const barrado = V.avaliarConfirmacao({ contrato, item: itens[1], vinculos: vinc, ehDiretoria: false, excecao: { justificativa: 'x'.repeat(30) } });
  assert.strictEqual(barrado.codigo, 'UM_PARA_UM');
  const semTexto = V.avaliarConfirmacao({ contrato, item: itens[1], vinculos: vinc, ehDiretoria: true, excecao: { justificativa: 'curto' } });
  assert.strictEqual(semTexto.codigo, 'EXCECAO_SEM_JUSTIFICATIVA');
  const ok = V.avaliarConfirmacao({ contrato, item: itens[1], vinculos: vinc, ehDiretoria: true, excecao: { justificativa: 'Um contrato cobre dois serviços do plano.' } });
  assert.deepStrictEqual([ok.ok, ok.excecao], [true, true]);
});

test('o inverso também: item já ocupado por outro contrato', () => {
  const vinc = [{ ID_Terceirizado: 'c9', Item_Chave: 't:F1', Situacao: 'ativo' }];
  const r = V.avaliarConfirmacao({ contrato: { ID: 'c1', ID_Projeto: 'p1' }, item: itens[0], vinculos: vinc, ehDiretoria: false });
  assert.strictEqual(r.codigo, 'UM_PARA_UM');
  assert.match(r.erro, /item do plano já está ligado/);
});

test('chave por tarefa física não muda se o PO reordenar os itens', () => {
  const novo = V.itensDoPlanoComChave(plano, [{ servico: 'Topografia', idTarefa: 'F2' }, { servico: 'Levantamento cadastral', idTarefa: 'F1' }]);
  assert.strictEqual(novo.find((i) => i.nome === 'Topografia').chave, 't:F2');
  assert.strictEqual(V.situacaoDoVinculo({ Item_Chave: 't:F2' }, novo), 'ok');
});

test('situação do vínculo: item removido e item que mudou de posição', () => {
  assert.strictEqual(V.situacaoDoVinculo({ Item_Chave: 't:F7' }, itens), 'item-removido');
  assert.strictEqual(V.situacaoDoVinculo({ Item_Chave: 'pl1#2', Item_Nome: 'Sondagem geotécnica' }, itens), 'ok');
  const trocado = V.itensDoPlanoComChave(plano, [{ servico: 'A', idTarefa: 'F1' }, { servico: 'B', idTarefa: 'F2' }, { servico: 'Outro serviço qualquer' }]);
  assert.strictEqual(V.situacaoDoVinculo({ Item_Chave: 'pl1#2', Item_Nome: 'Sondagem geotécnica' }, trocado), 'item-mudou');
});

test('idsLigados devolve em ordem estável', () => {
  const a = V.idsLigados({ id: 'C', linked_tasks: [{ task_id: 'C', link_id: 'Z' }, { task_id: 'A', link_id: 'C' }] });
  const b = V.idsLigados({ id: 'C', linked_tasks: [{ task_id: 'A', link_id: 'C' }, { task_id: 'C', link_id: 'Z' }] });
  assert.deepStrictEqual(a, ['A', 'Z']);
  assert.deepStrictEqual(a, b);
});

test('plano antigo que ganha tarefa física: o vínculo por posição passa a valer pela chave nova e ocupa o item', () => {
  const antes = V.itensDoPlanoComChave(plano, [{ servico: 'Sondagem geotécnica' }]);
  const vinc = [{ ID_Terceirizado: 'c1', Item_Chave: antes[0].chave, Item_Nome: 'Sondagem geotécnica', Situacao: 'ativo' }];
  const depois = V.itensDoPlanoComChave(plano, [{ servico: 'Sondagem geotécnica', idTarefa: 'F3' }]);
  assert.strictEqual(V.chaveAtualDoVinculo(vinc[0], depois), 't:F3');
  const atual = V.comChaveAtual(vinc, depois);
  assert.strictEqual(V.situacaoDoVinculo(atual[0], depois), 'ok');
  // segundo contrato no mesmo item: barrado
  const r = V.avaliarConfirmacao({ contrato: { ID: 'c2', ID_Projeto: 'p1' }, item: depois[0], vinculos: atual, ehDiretoria: false });
  assert.strictEqual(r.codigo, 'UM_PARA_UM');
  // e o item não é sugerido a outro contrato
  assert.strictEqual(V.sugerirParaProjeto([{ ID: 'c2', IDs_Tarefas_Ligadas: 'F3' }], depois, atual)[0].chave, '');
});

test('posição que mudou de serviço não herda a chave nova; sem plano aprovado, situação é plano-em-replanejamento', () => {
  const depois = V.itensDoPlanoComChave(plano, [{ servico: 'Outro serviço qualquer', idTarefa: 'F3' }]);
  const v = { Item_Chave: 'pl1#0', Item_Nome: 'Sondagem geotécnica', Situacao: 'ativo' };
  assert.strictEqual(V.chaveAtualDoVinculo(v, depois), 'pl1#0');
  assert.strictEqual(V.situacaoDoVinculo(v, depois), 'item-mudou');
  assert.strictEqual(V.situacaoDoVinculo(v, [], false), 'plano-em-replanejamento');
});

test('pendenciasDoPlanoAntigo: só vínculo ativo por posição cujo item mudou ou sumiu; vínculo por tarefa física não trava', () => {
  const itens = V.itensDoPlanoComChave(plano, [{ servico: 'Batimetria' }, { servico: 'Topografia', idTarefa: 'F8' }]);
  const base = [
    { ID: 'a', Item_Chave: 'pl1#0', Item_Nome: 'Batimetria', Situacao: 'ativo' },          // ok
    { ID: 'b', Item_Chave: 't:F999', Item_Nome: 'Saiu do plano', Situacao: 'ativo' },      // item-removido, mas por tarefa física: não trava
    { ID: 'c', Item_Chave: 'pl1#0', Item_Nome: 'Sondagem', Situacao: 'desfeito' },         // desfeito
  ];
  assert.deepStrictEqual(V.pendenciasDoPlanoAntigo(base, itens), []);
  const mudou = { ID: 'd', Item_Chave: 'pl1#0', Item_Nome: 'Sondagem', Situacao: 'ativo' };
  const sumiu = { ID: 'e', Item_Chave: 'pl1#7', Item_Nome: 'Batimetria', Situacao: 'ativo' };
  assert.deepStrictEqual(V.pendenciasDoPlanoAntigo([...base, mudou, sumiu], itens).map((v) => v.ID), ['d', 'e']);
});
