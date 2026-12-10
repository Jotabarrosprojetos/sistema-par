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

test('saldo de terceirizados: planejado menos o valor dos contratos ligados ao item, e no geral inclui o contrato ainda sem item', () => {
  const plano = { ID: 'pl1', ID_Projeto: 'P1' };
  const itens = V.itensDoPlanoComChave(plano, [{ servico: 'Topografia', custo: '10.000,00' }, { servico: 'Sondagem', custo: '5.000,50' }, { servico: 'Projeto elétrico', custo: '2.000,00' }]);
  assert.equal(itens[0].custoPlanejado, 10000);
  assert.equal(itens[1].custoPlanejado, 5000.5);
  const contratos = [
    { ID: 'c1', Valor_Contratado: '9.000,00', Status: 'Em Andamento' },
    { ID: 'c2', Valor_Contratado: '6.000,00', Status: 'Em Andamento' }, // estoura o item 2
    { ID: 'c3', Valor_Contratado: '1.500,00', Status: 'Em Andamento' }, // sem item
    { ID: 'c4', Valor_Contratado: '999,00', Status: 'Cancelado' }, // cancelado não conta
    { ID: 'c5', Valor_Contratado: '', Status: 'Em Andamento' }, // sem valor
  ];
  const vinculos = [
    { ID_Terceirizado: 'c1', Item_Chave: itens[0].chave, Situacao: 'ativo' },
    { ID_Terceirizado: 'c2', Item_Chave: itens[1].chave, Situacao: 'ativo' },
    { ID_Terceirizado: 'c4', Item_Chave: itens[2].chave, Situacao: 'ativo' },
    { ID_Terceirizado: 'c5', Item_Chave: itens[2].chave, Situacao: 'ativo' },
  ];
  const r = V.saldoDeTerceirizacao(itens, vinculos, contratos);
  assert.deepEqual(r.itens.map((i) => [i.planejado, i.contratado, i.saldo]), [[10000, 9000, 1000], [5000.5, 6000, -999.5], [2000, 0, 2000]]);
  assert.equal(r.itens[2].contratos, 1, 'o cancelado não conta como contrato do item');
  assert.equal(r.itens[2].contratosSemValor, 1);
  assert.equal(r.geral.planejado, 17000.5);
  assert.equal(r.geral.contratadoNosItens, 15000);
  assert.equal(r.geral.contratadoSemItem, 1500);
  assert.equal(r.geral.saldo, 500.5);
  assert.equal(r.geral.contratosSemItem, 1);
  assert.equal(r.geral.contratosSemValor, 1);
});

test('saldo de terceirizados: vínculo desfeito não conta e projeto sem itens fica zerado', () => {
  const itens = V.itensDoPlanoComChave({ ID: 'pl1', ID_Projeto: 'P1' }, [{ servico: 'A', custo: '1.000,00' }]);
  const r = V.saldoDeTerceirizacao(itens, [{ ID_Terceirizado: 'c1', Item_Chave: itens[0].chave, Situacao: 'desfeito' }], [{ ID: 'c1', Valor_Contratado: '400,00', Status: 'Em Andamento' }]);
  assert.equal(r.itens[0].contratado, 0);
  assert.equal(r.geral.contratadoSemItem, 400, 'o contrato desfeito do item volta a ser contrato sem item');
  assert.equal(r.geral.saldo, 600);
  const vazio = V.saldoDeTerceirizacao([], [], []);
  assert.deepEqual(vazio.geral, { planejado: 0, contratadoNosItens: 0, contratadoSemItem: 0, saldo: 0, contratosSemItem: 0, contratosSemValor: 0, ocRepetidas: 0 });
});

test('saldo de terceirizados: o valor do contrato é o da ordem de compra do OPP; sem OC lida, vale o do Par', () => {
  const itens = V.itensDoPlanoComChave({ ID: 'pl1', ID_Projeto: 'P1' }, [{ servico: 'A', custo: '10.000,00' }, { servico: 'B', custo: '3.000,00' }]);
  const contratos = [{ ID: 'c1', OC: '1278', Valor_Contratado: '8.000,00', Status: 'Em Andamento' }, { ID: 'c2', OC: '999', Valor_Contratado: '2.500,00', Status: 'Em Andamento' }];
  const vinc = [{ ID_Terceirizado: 'c1', Item_Chave: itens[0].chave, Situacao: 'ativo' }, { ID_Terceirizado: 'c2', Item_Chave: itens[1].chave, Situacao: 'ativo' }];
  const r = V.saldoDeTerceirizacao(itens, vinc, contratos, { 1278: { total: 9500 } });
  assert.equal(r.itens[0].contratado, 9500, 'a OC manda');
  assert.equal(r.itens[1].contratado, 2500, 'OC 999 não está na leitura do OPP: usa o valor do Par');
  assert.equal(r.geral.saldo, 1000);
});

test('saldo de terceirizados: OC repetida conta uma vez e vínculo para item que sumiu do plano volta a "sem item"', () => {
  const itens = V.itensDoPlanoComChave({ ID: 'pl1', ID_Projeto: 'P1' }, [{ servico: 'A', custo: '1.000,00' }]);
  const contratos = [{ ID: 'c1', OC: '77', Valor_Contratado: '', Status: 'Em Andamento' }, { ID: 'c2', OC: '77', Valor_Contratado: '', Status: 'Em Andamento' }, { ID: 'c3', Valor_Contratado: '400,00', Status: 'Em Andamento' }];
  const vinc = [{ ID_Terceirizado: 'c1', Item_Chave: itens[0].chave, Situacao: 'ativo' }, { ID_Terceirizado: 'c3', Item_Chave: 'pl1#9', Situacao: 'ativo' }];
  const r = V.saldoDeTerceirizacao(itens, vinc, contratos, { 77: { total: 600 } });
  assert.equal(r.itens[0].contratado, 600);
  assert.equal(r.geral.contratadoSemItem, 400, 'o contrato do item que sumiu aparece como sem item');
  assert.equal(r.geral.ocRepetidas, 1);
  assert.equal(r.geral.saldo, 0, '1000 - 600 - 400');
});
