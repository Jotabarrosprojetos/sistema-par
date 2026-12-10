/**
 * Vínculo de terceirização (bloco 2.2, desenho aprovado pelo Beto em 06/12/2026).
 *
 * Liga o ITEM DO PLANO (terceirização planejada, tarefa física do ClickUp) ao CONTRATO do Par (registro de `Terceirizados`,
 * que nasce da tarefa comercial). Chave: projeto + item do plano; fornecedor é atributo do contrato.
 * Regra: um item tem no máximo um contrato ativo e um contrato tem no máximo um item ativo. Exceção só da Diretoria, com justificativa.
 * Funções puras: quem lê e grava no banco é a rota.
 */

const { parseDinheiro } = require('./dinheiro');

const SITUACAO_ATIVO = 'ativo';
const SITUACAO_DESFEITO = 'desfeito';

/**
 * Chave do item do plano. Com tarefa física (`idTarefa`), a chave é essa tarefa (`t:<id>`): não muda se o PO reordenar, inserir ou
 * remover itens no replanejamento (o replanejamento reabre o MESMO plano). Sem tarefa física (plano antigo), cai em `${ID do plano}#${índice}`,
 * que é frágil: por isso o vínculo guarda o nome do item (`Item_Nome`) e a tela avisa quando o item daquela posição mudou.
 */
const chaveDoItem = (idPlano, indice, idTarefa) => (idTarefa ? `t:${idTarefa}` : `${idPlano}#${indice}`);

/** IDs das outras tarefas ligadas a `task` (formato `linked_tasks` do ClickUp: { task_id, link_id }), sem repetição. */
function idsLigados(task) {
  const meu = String((task && task.id) || '');
  const vistos = new Set();
  for (const l of (task && task.linked_tasks) || []) {
    const outro = String(l && l.task_id) === meu ? String(l.link_id || '') : String((l && l.task_id) || '');
    if (outro && outro !== meu) vistos.add(outro);
  }
  return [...vistos].sort();
}

/**
 * Chave ATUAL do item de um vínculo. Vínculo feito por posição (`plano#i`, plano antigo) cujo item ganhou tarefa física depois
 * passa a valer pela chave nova (`t:<id>`), desde que o nome do item daquela posição continue o mesmo. Sem isso, o mesmo item teria
 * duas chaves e aceitaria um segundo contrato.
 */
function chaveAtualDoVinculo(vinculo, itens) {
  const chave = String(vinculo.Item_Chave || '');
  if (chave.startsWith('t:')) return chave;
  const item = (itens || []).find((i) => i.chavePorPosicao === chave);
  if (!item) return chave;
  if (vinculo.Item_Nome && normaliza(vinculo.Item_Nome) !== normaliza(item.nome)) return chave;
  return item.chave;
}

/** Vínculos com `Item_Chave` trazida para a chave atual do item (não grava nada; só para comparar). */
const comChaveAtual = (vinculos, itens) => (vinculos || []).map((v) => ({ ...v, Item_Chave: chaveAtualDoVinculo(v, itens) }));

/**
 * Situação de cada vínculo ativo diante do plano atual: 'ok', 'plano-em-replanejamento' (não há plano aprovado agora: nada a comparar),
 * 'item-removido' (o item saiu do plano aprovado) ou 'item-mudou' (chave por posição e o nome do item naquela posição não é mais o
 * que foi confirmado). Só avisa; nada é desfeito sozinho.
 */
function situacaoDoVinculo(vinculo, itens, temPlanoAprovado = true) {
  if (!temPlanoAprovado) return 'plano-em-replanejamento';
  const chave = String(vinculo.Item_Chave || '');
  const porPosicao = !chave.startsWith('t:');
  const item = (itens || []).find((i) => i.chave === chave || (porPosicao && i.chavePorPosicao === chave));
  if (!item) return 'item-removido';
  if (porPosicao && vinculo.Item_Nome && normaliza(vinculo.Item_Nome) !== normaliza(item.nome)) return 'item-mudou';
  return 'ok';
}

/**
 * Trava do plano antigo. Vínculos ativos feitos por posição (`plano#i`, item sem tarefa física) cujo item mudou ou sumiu daquela posição:
 * o item pode ter sido renomeado ou reordenado no replanejamento, e aí apareceria "livre" para um segundo contrato. Enquanto houver um
 * desses no projeto, a rota recusa qualquer vínculo novo no projeto (o item renomeado pode ter ganhado tarefa física), até alguém desfazer
 * (e refazer, se for o caso) o vínculo antigo.
 * `vinculos` já com a chave atual (comChaveAtual). Não desfaz nada sozinha.
 */
function pendenciasDoPlanoAntigo(vinculos, itens) {
  return ativos(vinculos).filter((v) => !String(v.Item_Chave || '').startsWith('t:') && situacaoDoVinculo(v, itens, true) !== 'ok');
}

/** Lê o campo `IDs_Tarefas_Ligadas` (texto "a,b,c") de um contrato. */
const ligadasDoContrato = (contrato) => String((contrato && contrato.IDs_Tarefas_Ligadas) || '').split(',').map((s) => s.trim()).filter(Boolean);

/** Vínculos ativos de uma lista. */
const ativos = (vinculos) => (vinculos || []).filter((v) => String(v.Situacao || SITUACAO_ATIVO) === SITUACAO_ATIVO);

/**
 * Itens do plano (já lidos de Dados_JSON.terceirizados do plano aprovado mais recente) numa lista simples:
 * { chave, idPlano, idProjeto, indice, idTarefaFisica, nome }.
 */
function itensDoPlanoComChave(plano, itens) {
  if (!plano) return [];
  return (itens || []).map((item, i) => ({
    chave: chaveDoItem(plano.ID, i, item && item.idTarefa ? String(item.idTarefa) : ''),
    chavePorPosicao: `${plano.ID}#${i}`,
    idPlano: plano.ID,
    idProjeto: plano.ID_Projeto,
    indice: i,
    idTarefaFisica: item && item.idTarefa ? String(item.idTarefa) : '',
    nome: (item && (item.servico || item.descricao || item.nome)) || '',
    custoPlanejado: parseDinheiro(item && item.custo), // o que o plano reservou para este item (reais)
  }));
}

/**
 * Saldo de terceirizados de UM projeto (Beto, 10/12/2026: "contratado" = valor do contrato ligado ao item).
 * Por item: planejado - contratado (soma do valor (da ordem de compra, ver abaixo) dos contratos NÃO cancelados com vínculo ativo no item; saldo negativo = estourou).
 * Geral: planejado do plano - tudo o que já está contratado no projeto (contratos ligados a item + contratos ainda sem item), porque
 * o dinheiro já está comprometido mesmo antes do vínculo. Contrato sem valor é contado à parte, para não parecer saldo livre.
 * `itens` = itensDoPlanoComChave (com custoPlanejado); `vinculos` = vínculos do projeto já com a chave atual; `contratos` = contratos do projeto.
 * `ordens` = mapa OC -> { total } da aba OrdensCompra_OPP. Só calcula; não grava nada. Valores em reais (número).
 */
function saldoDeTerceirizacao(itens, vinculos, contratos, ordens = {}) {
  const vivos = (contratos || []).filter((c) => String(c.Status || '').trim() !== 'Cancelado');
  const porId = new Map(vivos.map((c) => [String(c.ID), c]));
  // Valor do contrato = valor da ordem de compra do OPP (Beto, 10/12/2026); sem OC lida, vale o Valor_Contratado gravado no Par (mesma regra da tela de Terceirizados).
  const valorBruto = (c) => { const oc = ordens && ordens[String((c && c.OC) || '').trim()]; return (oc && oc.total) || parseDinheiro(c && c.Valor_Contratado); };
  // Duas linhas de contrato na mesma ordem de compra: o dinheiro da OC é um só, então conta uma vez (a segunda entra com 0 e é avisada).
  const ocJaContada = new Set(); let ocRepetidas = 0;
  const memo = new Map(); // o valor de cada contrato é decidido uma vez só (a ordem de leitura define quem leva a OC)
  const valor = (c) => {
    const id = String(c && c.ID);
    if (memo.has(id)) return memo.get(id);
    const oc = String((c && c.OC) || '').trim();
    let v;
    if (oc && ordens && ordens[oc] && ocJaContada.has(oc)) { ocRepetidas += 1; v = 0; } else { if (oc && ordens && ordens[oc]) ocJaContada.add(oc); v = valorBruto(c); }
    memo.set(id, v);
    return v;
  };
  const chavesDoPlano = new Set((itens || []).map((i) => i.chave));
  const noItem = new Map(); const ligados = new Set();
  for (const v of ativos(vinculos)) {
    const c = porId.get(String(v.ID_Terceirizado));
    if (!c || !chavesDoPlano.has(String(v.Item_Chave))) continue; // vínculo para item que não existe mais no plano aprovado: o contrato volta a ser "sem item"
    ligados.add(String(c.ID));
    if (!noItem.has(String(v.Item_Chave))) noItem.set(String(v.Item_Chave), []);
    noItem.get(String(v.Item_Chave)).push(c);
  }
  const arred = (n) => Math.round(n * 100) / 100;
  const porItem = (itens || []).map((i) => {
    const cs = noItem.get(i.chave) || [];
    const contratado = arred(cs.reduce((s, c) => s + valor(c), 0));
    const planejado = arred(i.custoPlanejado || 0);
    return { chave: i.chave, nome: i.nome, planejado, contratado, saldo: arred(planejado - contratado), contratos: cs.length, contratosSemValor: cs.filter((c) => !valor(c)).length };
  });
  const semItem = vivos.filter((c) => !ligados.has(String(c.ID)));
  const planejado = arred(porItem.reduce((s, i) => s + i.planejado, 0));
  const contratadoNosItens = arred(porItem.reduce((s, i) => s + i.contratado, 0));
  const contratadoSemItem = arred(semItem.reduce((s, c) => s + valor(c), 0));
  return {
    itens: porItem,
    geral: {
      planejado, contratadoNosItens, contratadoSemItem, saldo: arred(planejado - contratadoNosItens - contratadoSemItem),
      contratosSemItem: semItem.length, ocRepetidas, contratosSemValor: porItem.reduce((s, i) => s + i.contratosSemValor, 0) + semItem.filter((c) => !valor(c)).length,
    },
  };
}

/**
 * Sugestões para os contratos sem vínculo de UM projeto. `itens` = itensDoPlanoComChave; `vinculos` = todos os vínculos do projeto.
 * Ordem de força: (1) tarefa ligada no ClickUp (confiança "alta", só quando o item tem tarefa física e ela está entre as ligadas ao contrato);
 * (2) nome do serviço parecido (confiança "baixa": nunca confirma sozinha). Item já ocupado por vínculo ativo não é sugerido.
 */
function sugerirParaProjeto(contratos, itens, vinculos) {
  const vincAtivos = ativos(vinculos);
  const contratosVinculados = new Set(vincAtivos.map((v) => String(v.ID_Terceirizado)));
  const itensOcupados = new Set(vincAtivos.map((v) => String(v.Item_Chave)));
  const livres = (itens || []).filter((it) => !itensOcupados.has(it.chave));
  const resultado = [];
  for (const c of contratos || []) {
    if (contratosVinculados.has(String(c.ID))) continue;
    const ligadas = ligadasDoContrato(c);
    const porTarefa = livres.filter((it) => it.idTarefaFisica && ligadas.includes(it.idTarefaFisica));
    if (porTarefa.length === 1) {
      resultado.push({ idTerceirizado: String(c.ID), chave: porTarefa[0].chave, confianca: 'alta', motivo: 'A tarefa física do item está ligada à tarefa comercial no ClickUp.' });
      continue;
    }
    if (porTarefa.length > 1) {
      resultado.push({ idTerceirizado: String(c.ID), chave: '', confianca: '', motivo: 'A tarefa comercial está ligada a mais de um item do plano; escolha o item.' });
      continue;
    }
    const nomeC = normaliza(c.Servico || c.Descricao_Servico);
    const parecidos = nomeC ? livres.filter((it) => nomesParecidos(nomeC, normaliza(it.nome))) : [];
    if (parecidos.length === 1) {
      resultado.push({ idTerceirizado: String(c.ID), chave: parecidos[0].chave, confianca: 'baixa', motivo: 'Só o nome do serviço é parecido; confirme com cuidado.' });
      continue;
    }
    const semTarefaFisica = livres.filter((it) => !it.idTarefaFisica).length;
    resultado.push({
      idTerceirizado: String(c.ID),
      chave: '',
      confianca: '',
      motivo: ligadas.length === 0
        ? 'A tarefa comercial não tem tarefa ligada no ClickUp.'
        : (semTarefaFisica ? 'Nenhum item do plano casa; itens de plano antigo não provam vínculo.' : 'Nenhum item do plano casa com as tarefas ligadas.'),
    });
  }
  return resultado;
}

function normaliza(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
/** Um nome contém o outro (ou são iguais), com pelo menos 6 letras; só sugestão fraca. */
function nomesParecidos(a, b) {
  if (!a || !b || a.length < 6 || b.length < 6) return false;
  return a === b || a.includes(b) || b.includes(a);
}

/**
 * Pode confirmar o vínculo contrato x item? Devolve { ok: true } ou { ok: false, codigo, erro, exigeExcecao }.
 * `excecao` = { justificativa } só vale se `ehDiretoria`. A exceção libera um contrato para vários itens (ou o inverso).
 */
function avaliarConfirmacao({ contrato, item, vinculos, excecao, ehDiretoria }) {
  if (!contrato || !item) return { ok: false, codigo: 'DADOS_INCOMPLETOS', erro: 'Contrato e item do plano são obrigatórios.' };
  if (String(contrato.ID_Projeto) !== String(item.idProjeto)) {
    return { ok: false, codigo: 'OUTRO_PROJETO', erro: 'O contrato e o item do plano são de projetos diferentes.' };
  }
  const vinc = ativos(vinculos);
  const mesmoPar = vinc.find((v) => String(v.ID_Terceirizado) === String(contrato.ID) && String(v.Item_Chave) === String(item.chave));
  if (mesmoPar) return { ok: false, codigo: 'JA_VINCULADO', erro: 'Este contrato já está ligado a este item.' };
  const contratoOcupado = vinc.some((v) => String(v.ID_Terceirizado) === String(contrato.ID));
  const itemOcupado = vinc.some((v) => String(v.Item_Chave) === String(item.chave));
  if (contratoOcupado || itemOcupado) {
    const texto = contratoOcupado && itemOcupado ? 'O contrato e o item já têm outro vínculo.' : contratoOcupado ? 'Este contrato já está ligado a outro item do plano.' : 'Este item do plano já está ligado a outro contrato.';
    const justificativa = String((excecao && excecao.justificativa) || '').trim();
    if (!ehDiretoria) {
      return { ok: false, codigo: 'UM_PARA_UM', erro: `${texto} A exceção só pode ser feita pela Diretoria, com justificativa.`, exigeExcecao: true };
    }
    if (justificativa.length < 10) {
      return { ok: false, codigo: 'EXCECAO_SEM_JUSTIFICATIVA', erro: `${texto} Para abrir a exceção, escreva a justificativa (pelo menos 10 caracteres).`, exigeExcecao: true };
    }
    return { ok: true, excecao: true, justificativa };
  }
  return { ok: true, excecao: false };
}

/** Linha de corte (Beto, 06/12/2026): solicitação criada no ClickUp a partir desta data é fluxo novo e deve nascer vinculada. */
const LINHA_DE_CORTE_PADRAO = '2026-12-06';
/** Data (AAAA-MM-DD, horário de Brasília) em que a tarefa comercial foi criada; sem a data do ClickUp, vale a da primeira sincronização. */
function criadaEm(contrato) {
  const bruto = String((contrato && (contrato.Tarefa_Criada_Em || contrato.Criado_Em)) || '');
  const d = new Date(bruto);
  if (!bruto || Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
/** Linha de corte em uso: a da variável de ambiente só vale se estiver no formato AAAA-MM-DD; senão, a padrão. */
const linhaDeCorte = (valor) => (/^\d{4}-\d{2}-\d{2}$/.test(String(valor || '')) ? String(valor) : LINHA_DE_CORTE_PADRAO);
const ehSolicitacaoNova = (contrato, corte = LINHA_DE_CORTE_PADRAO) => { const d = criadaEm(contrato); return !!d && d >= linhaDeCorte(corte); };

/**
 * Vínculo automático de UM projeto (Beto, 06/12/2026: a solicitação nova já nasce vinculada; o Par só lê o ClickUp).
 * Só vincula sozinho quando não há o que decidir: contrato criado a partir da linha de corte, ainda sem vínculo, com EXATAMENTE UMA tarefa
 * física ligada que é a de um item do plano aprovado (contando itens livres e ocupados), item livre, nenhum outro contrato sem vínculo
 * apontando para o mesmo item, e contrato que NUNCA teve vínculo: se alguém desfez um vínculo dele, o Par não refaz sozinho.
 * `contratos` = contratos do projeto (não cancelados); `itens` = itensDoPlanoComChave; `vinculos` = vínculos do projeto já com a chave atual.
 * Devolve { vincular: [{ contrato, item }], pendentes: [{ idTerceirizado, motivo }] }. Não grava nada.
 */
function planejarAutomaticos({ contratos, itens, vinculos, temPlanoAprovado = true, corte = LINHA_DE_CORTE_PADRAO }) {
  const novos = (contratos || []).filter((c) => ehSolicitacaoNova(c, corte));
  const jaVinculados = new Set(ativos(vinculos).map((v) => String(v.ID_Terceirizado)));
  const semVinculo = novos.filter((c) => !jaVinculados.has(String(c.ID)));
  const jaTeveVinculo = new Set((vinculos || []).map((v) => String(v.ID_Terceirizado)));
  const pendentes = []; const vincular = [];
  if (!semVinculo.length) return { vincular, pendentes };
  const pendente = (c, motivo) => pendentes.push({ idTerceirizado: String(c.ID), motivo });
  if (!temPlanoAprovado) { semVinculo.forEach((c) => pendente(c, 'O projeto não tem plano aprovado agora.')); return { vincular, pendentes }; }
  if (pendenciasDoPlanoAntigo(vinculos, itens).length) { semVinculo.forEach((c) => pendente(c, 'O projeto tem vínculo de plano antigo cujo item mudou; resolva esse vínculo antes.')); return { vincular, pendentes }; }
  // Sugestões de TODOS os contratos sem vínculo do projeto (novos e antigos): dois contratos apontando para o mesmo item é caso para uma pessoa decidir.
  const sugestoes = sugerirParaProjeto(contratos, itens, vinculos);
  const porChave = new Map();
  for (const s of sugestoes) if (s.confianca === 'alta') porChave.set(s.chave, (porChave.get(s.chave) || 0) + 1);
  for (const c of semVinculo) {
    if (jaTeveVinculo.has(String(c.ID))) { pendente(c, 'Este contrato já teve um vínculo desfeito; o Par não refaz sozinho.'); continue; }
    const ligadas = ligadasDoContrato(c);
    if ((itens || []).filter((i) => i.idTarefaFisica && ligadas.includes(i.idTarefaFisica)).length > 1) { pendente(c, 'A tarefa comercial está ligada a mais de um item do plano; escolha o item.'); continue; }
    const s = sugestoes.find((x) => x.idTerceirizado === String(c.ID));
    if (!s || s.confianca !== 'alta') { pendente(c, (s && s.motivo) || 'Sem tarefa física ligada que prove o item.'); continue; }
    const item = itens.find((i) => i.chave === s.chave);
    // Conta todo contrato sem vínculo ativo cuja tarefa comercial está ligada à tarefa física deste item, mesmo o que está ligado a vários itens
    // (esse não recebe sugestão, mas também aponta para o item).
    const apontam = (contratos || []).filter((x) => !jaVinculados.has(String(x.ID)) && item && ligadasDoContrato(x).includes(item.idTarefaFisica)).length;
    if (porChave.get(s.chave) > 1 || apontam > 1) { pendente(c, 'Mais de um contrato aponta para o mesmo item do plano (possível solicitação repetida).'); continue; }
    const r = avaliarConfirmacao({ contrato: c, item, vinculos, ehDiretoria: false });
    if (!r.ok) { pendente(c, r.erro); continue; }
    vincular.push({ contrato: c, item });
  }
  return { vincular, pendentes };
}

module.exports = {
  LINHA_DE_CORTE_PADRAO, linhaDeCorte, criadaEm, ehSolicitacaoNova, planejarAutomaticos,
  SITUACAO_ATIVO, SITUACAO_DESFEITO, chaveDoItem, idsLigados, ligadasDoContrato, ativos,
  itensDoPlanoComChave, saldoDeTerceirizacao, sugerirParaProjeto, avaliarConfirmacao, situacaoDoVinculo, chaveAtualDoVinculo, comChaveAtual, pendenciasDoPlanoAntigo,
};
