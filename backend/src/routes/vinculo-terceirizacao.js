/**
 * Vínculo de terceirização (bloco 2.2, desenho aprovado pelo Beto em 06/12/2026).
 * Liga o item do plano aprovado (tarefa física) ao contrato do Par (Terceirizados, tarefa comercial). Nada é escrito no ClickUp nem no OPP.
 * Atrás da chave VINCULO_TERCEIRIZACAO=true (desligada por padrão): ligar só depois do revisor e do "pode" do Beto.
 * Quem confirma e desfaz: Comercial e Diretoria. Exceção ao um para um: só Diretoria, com justificativa. PO só vê o setor dele.
 */
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = process.env.USE_POSTGRES === 'true'
  ? require('../services/postgresService')
  : require('../services/googleSheetsService');
const { authMiddleware, authorize, PERFIS } = require('../middleware/auth');
const { perfilCadastroDe } = require('../utils/perfis');
const { filtrarPorSetor, negarSeOutroSetor, podeVerSetor } = require('../utils/setorDoPO');
const { registrarAuditoria } = require('../middleware/audit');
const { planoAprovadoMaisRecente, terceirizadosDoPlano } = require('../services/fisicoFinanceiroTerceirizados');
const V = require('../utils/vinculoTerceirizacao');
const { parseDinheiro } = require('../utils/dinheiro');

const router = express.Router();
router.use(authMiddleware);
// Auditoria feita na própria rota, só quando grava: confirmar = CRIACAO; desfazer = EDICAO com o antes e o depois (tentativa recusada não gera linha).
const auditar = (req, acao, antes, depois) => registrarAuditoria({ tabela: 'Vinculo_Terceirizacao', acao, idRegistro: depois.ID, nomeRegistro: depois.Item_Nome || depois.Item_Chave, dadosAntes: antes, dadosDepois: depois, usuario: req.user });

const ligado = () => process.env.VINCULO_TERCEIRIZACAO === 'true';
router.use((req, res, next) => {
  if (ligado()) return next();
  res.status(404).json({ error: 'O vínculo de terceirização ainda não foi ligado.', codigo: 'DESLIGADO' });
});

const PERFIS_CONFIRMA = ['Comercial', 'Diretoria'];
const quem = (req) => req.user?.nome || req.user?.email || String(req.user?.id || '');

/** Monta a situação de um projeto: itens do plano, contratos, vínculos e sugestões. */
function situacaoDoProjeto(projeto, planos, contratos, vinculos, ordens = {}) {
  const plano = planoAprovadoMaisRecente(planos.filter((p) => p.ID_Projeto === projeto.ID_Projeto));
  const itens = V.itensDoPlanoComChave(plano, terceirizadosDoPlano(plano));
  const meusContratos = contratos.filter((c) => c.ID_Projeto === projeto.ID_Projeto && c.Status !== 'Cancelado');
  // Chave do vínculo trazida para a chave atual do item (plano antigo que ganhou tarefa física depois).
  const meusVinculos = V.comChaveAtual(vinculos.filter((v) => v.ID_Projeto === projeto.ID_Projeto), itens);
  const ativos = V.ativos(meusVinculos);
  const porContrato = new Map(); const porItem = new Map();
  for (const v of ativos) {
    if (!porContrato.has(String(v.ID_Terceirizado))) porContrato.set(String(v.ID_Terceirizado), []);
    porContrato.get(String(v.ID_Terceirizado)).push(v);
    if (!porItem.has(String(v.Item_Chave))) porItem.set(String(v.Item_Chave), []);
    porItem.get(String(v.Item_Chave)).push(v);
  }
  const sugestoes = V.sugerirParaProjeto(meusContratos, itens, meusVinculos);
  const nomeDoItem = (chave) => (itens.find((i) => i.chave === chave) || {}).nome || '';
  const temPlano = !!plano;
  const semItem = sugestoes.map((s) => {
    const c = meusContratos.find((x) => String(x.ID) === s.idTerceirizado) || {};
    return {
      idTerceirizado: s.idTerceirizado, servico: c.Servico || c.Descricao_Servico || '', fornecedor: c.Fornecedor || '', status: c.Status || '',
      oc: c.OC || '', valorContratado: c.Valor_Contratado || '', tarefaComercial: c.ID_Tarefa_ClickUp || '',
      // Solicitação criada a partir da linha de corte: deveria ter nascido vinculada; se está aqui, precisa de uma pessoa.
      nova: V.ehSolicitacaoNova(c, V.linhaDeCorte(process.env.VINCULO_TERC_CORTE)),
      sugestao: s.chave ? { chave: s.chave, nome: nomeDoItem(s.chave), confianca: s.confianca } : null, motivo: s.motivo,
    };
  });
  // O contrato de cada vínculo (inclusive cancelado depois), para a linha "Vinculado" mostrar o que está ligado ao item.
  const contratoDe = (id) => contratos.find((c) => String(c.ID) === String(id)) || {};
  const dadosDoContrato = (c) => ({ servico: c.Servico || c.Descricao_Servico || '', fornecedor: c.Fornecedor || '', statusContrato: c.Status || '', oc: c.OC || '', valorContratado: c.Valor_Contratado || '', tarefaComercial: c.ID_Tarefa_ClickUp || '' });
  const vinculados = ativos.map((v) => ({ idVinculo: v.ID, idTerceirizado: v.ID_Terceirizado, ...dadosDoContrato(contratoDe(v.ID_Terceirizado)), chave: v.Item_Chave, item: nomeDoItem(v.Item_Chave) || v.Item_Nome || '', origem: v.Origem || '', confirmadoPor: v.Confirmado_Por, confirmadoEm: v.Confirmado_Em, situacaoItem: V.situacaoDoVinculo(v, itens, temPlano), excecao: !!v.Excecao_Justificativa, justificativa: v.Excecao_Justificativa || '' }));
  const itensSemContrato = itens.filter((i) => !porItem.has(i.chave)).map((i) => ({ chave: i.chave, nome: i.nome, planoAntigo: !i.idTarefaFisica, nota: i.idTarefaFisica ? 'Ainda não solicitado.' : 'Plano antigo: sem tarefa física, não prova vínculo.' }));
  return {
    idProjeto: projeto.ID_Projeto, nome: projeto.Nome || projeto.Nome_Projeto || '', setor: projeto.Setor || '', cliente: projeto.Cliente || '',
    planoEmReplanejamento: !temPlano && vinculados.length > 0,
    // Plano antigo com vínculo cujo item mudou ou sumiu da posição: vínculo novo no projeto fica travado até resolver.
    travaPlanoAntigo: temPlano && V.pendenciasDoPlanoAntigo(meusVinculos, itens).length > 0,
    itens: itens.map((i) => ({ chave: i.chave, nome: i.nome })), semItem, vinculados, itensSemContrato,
    saldo: temPlano ? V.saldoDeTerceirizacao(itens, meusVinculos, meusContratos, ordens) : null, // planejado x contratado por item e no geral (só leitura)
  };
}

// GET /api/vinculo-terceirizacao?projeto=&setor=
router.get('/', authorize(PERFIS.LEITURA_FINANCEIRA), async (req, res, next) => {
  try {
    const [projetos, planos, contratos, vinculos] = await Promise.all([
      db.readSheet('Projetos_Contratos'), db.readSheet('Planejamentos'), db.readSheet('Terceirizados'), db.readSheet('Vinculo_Terceirizacao'),
    ]);
    const ordens = {};
    for (const o of await db.readSheet('OrdensCompra_OPP').catch(() => [])) { const id = String(o.ID_OC || '').trim(); if (id) ordens[id] = { total: parseDinheiro(o.Valor_Total || 0) }; }
    let lista = filtrarPorSetor(req.user, projetos, (p) => p.Setor);
    if (req.query.projeto) lista = lista.filter((p) => p.ID_Projeto === req.query.projeto);
    if (req.query.setor) lista = lista.filter((p) => String(p.Setor || '').trim().toLowerCase() === String(req.query.setor).trim().toLowerCase());
    const projetosSit = lista.map((p) => situacaoDoProjeto(p, planos, contratos, vinculos, ordens))
      .filter((s) => s.semItem.length || s.vinculados.length || s.itensSemContrato.length);
    const soma = (f) => projetosSit.reduce((n, s) => n + f(s), 0);
    // Contrato sem projeto (a tarefa comercial não está ligada a nenhum projeto no ClickUp): não dá para vincular a item; só aparece, para ser arrumado no ClickUp.
    const semProjeto = (req.query.projeto ? [] : contratos)
      .filter((c) => !c.ID_Projeto && c.Status !== 'Cancelado' && podeVerSetor(req.user, c.Setor))
      .filter((c) => !req.query.setor || String(c.Setor || '').trim().toLowerCase() === String(req.query.setor).trim().toLowerCase())
      .map((c) => ({ idTerceirizado: String(c.ID), servico: c.Servico || c.Descricao_Servico || '', fornecedor: c.Fornecedor || '', setor: c.Setor || '', status: c.Status || '', oc: c.OC || '', valorContratado: c.Valor_Contratado || '', tarefaComercial: c.ID_Tarefa_ClickUp || '' }));
    res.json({
      semProjeto,
      cartoes: { contratados: soma((s) => s.semItem.length + new Set(s.vinculados.map((v) => String(v.idTerceirizado))).size) + semProjeto.length, semProjeto: semProjeto.length, vinculados: soma((s) => s.vinculados.length), semItem: soma((s) => s.semItem.length), itensSemContrato: soma((s) => s.itensSemContrato.length) },
      projetos: projetosSit,
    });
  } catch (err) { next(err); }
});

// POST /api/vinculo-terceirizacao/confirmar { idTerceirizado, chave, excecao?: { justificativa } }
router.post('/confirmar', authorize(PERFIS_CONFIRMA), async (req, res, next) => {
  try {
    const { idTerceirizado, chave, excecao } = req.body || {};
    if (!idTerceirizado || !chave) return res.status(400).json({ error: 'idTerceirizado e chave do item são obrigatórios.' });
    const contrato = await db.findOne('Terceirizados', (t) => String(t.ID) === String(idTerceirizado));
    if (!contrato) return res.status(404).json({ error: 'Contrato não encontrado.' });
    const projeto = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === contrato.ID_Projeto);
    if (projeto && negarSeOutroSetor(req, res, projeto.Setor)) return;
    const planos = (await db.readSheet('Planejamentos')).filter((p) => p.ID_Projeto === contrato.ID_Projeto);
    const plano = planoAprovadoMaisRecente(planos);
    if (!plano) return res.status(409).json({ error: 'O projeto não tem plano aprovado agora (pode estar em replanejamento). Vincule depois da aprovação.', codigo: 'SEM_PLANO_APROVADO' });
    const itens = V.itensDoPlanoComChave(plano, terceirizadosDoPlano(plano));
    const item = itens.find((i) => i.chave === String(chave));
    if (!item) return res.status(404).json({ error: 'Item do plano aprovado não encontrado (o plano pode ter mudado; recarregue a página).' });
    const vinculos = V.comChaveAtual((await db.readSheet('Vinculo_Terceirizacao')).filter((v) => v.ID_Projeto === contrato.ID_Projeto), itens);
    // Trava do plano antigo: vale para qualquer item do projeto, porque o item renomeado ou reordenado pode ter ganhado tarefa física.
    if (V.pendenciasDoPlanoAntigo(vinculos, itens).length) {
      return res.status(409).json({ error: 'Este projeto tem vínculo de plano antigo cujo item mudou de nome ou de posição. Desfaça esse vínculo (e refaça, se for o caso) antes de ligar outro contrato neste projeto.', codigo: 'PLANO_ANTIGO_MUDOU' });
    }
    const ehDiretoria = perfilCadastroDe(req.user) === 'Diretoria';
    const r = V.avaliarConfirmacao({ contrato, item, vinculos, excecao, ehDiretoria });
    if (!r.ok) return res.status(r.codigo === 'OUTRO_PROJETO' || r.codigo === 'DADOS_INCOMPLETOS' ? 400 : 409).json({ error: r.erro, codigo: r.codigo, exigeExcecao: !!r.exigeExcecao });
    const agora = new Date().toISOString();
    const linha = {
      ID: uuidv4(), ID_Projeto: contrato.ID_Projeto, ID_Plano: item.idPlano, Item_Chave: item.chave, Item_Indice: String(item.indice), Item_Nome: item.nome,
      ID_Terceirizado: String(contrato.ID), ID_Tarefa_Fisica: item.idTarefaFisica, ID_Tarefa_Comercial: contrato.ID_Tarefa_ClickUp || '',
      Origem: V.ligadasDoContrato(contrato).includes(item.idTarefaFisica) && item.idTarefaFisica ? 'tarefa-ligada' : 'manual',
      Confirmado_Por: quem(req), Confirmado_Em: agora,
      Excecao_Justificativa: r.excecao ? r.justificativa : '', Excecao_Por: r.excecao ? quem(req) : '', Excecao_Em: r.excecao ? agora : '',
      Situacao: V.SITUACAO_ATIVO, Desfeito_Por: '', Desfeito_Em: '', Motivo: '',
    };
    await db.insertRow('Vinculo_Terceirizacao', linha);
    // O banco recusa em silêncio (ON CONFLICT DO NOTHING) quando dois pedidos simultâneos tentam o mesmo contrato ou item: confere se a linha entrou.
    const gravada = (await db.readSheet('Vinculo_Terceirizacao')).some((v) => v.ID === linha.ID);
    if (!gravada) return res.status(409).json({ error: 'Outra pessoa acabou de ligar este contrato ou este item. Recarregue a página.', codigo: 'CONFLITO' });
    auditar(req, 'CRIACAO', null, linha);
    res.json(linha);
  } catch (err) { next(err); }
});

// POST /api/vinculo-terceirizacao/desfazer { idVinculo, motivo }  (nada é apagado: Situacao vira "desfeito")
router.post('/desfazer', authorize(PERFIS_CONFIRMA), async (req, res, next) => {
  try {
    const { idVinculo, motivo } = req.body || {};
    if (!idVinculo) return res.status(400).json({ error: 'idVinculo é obrigatório.' });
    if (String(motivo || '').trim().length < 5) return res.status(400).json({ error: 'Escreva o motivo (pelo menos 5 caracteres).', codigo: 'SEM_MOTIVO' });
    const v = await db.findOne('Vinculo_Terceirizacao', (x) => String(x.ID) === String(idVinculo));
    if (!v) return res.status(404).json({ error: 'Vínculo não encontrado.' });
    const projeto = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === v.ID_Projeto);
    if (projeto && negarSeOutroSetor(req, res, projeto.Setor)) return;
    if (String(v.Situacao) !== V.SITUACAO_ATIVO) return res.status(409).json({ error: 'Este vínculo já foi desfeito.', codigo: 'JA_DESFEITO' });
    const novo = { ...v, Situacao: V.SITUACAO_DESFEITO, Desfeito_Por: quem(req), Desfeito_Em: new Date().toISOString(), Motivo: String(motivo).trim() };
    await db.updateRowById('Vinculo_Terceirizacao', 'ID', v.ID, novo);
    auditar(req, 'EDICAO', v, novo);
    res.json(novo);
  } catch (err) { next(err); }
});

module.exports = router;
