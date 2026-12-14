const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const opp = require('../services/oppService');
const { authMiddleware } = require('../middleware/auth');
const { serializar } = require('../utils/trava');
const { registrarAuditoria } = require('../middleware/audit');
const { createAlert, encerrarAvisos } = require('../services/alertService');
const AV = require('../utils/avisosPagamentos');
// Avisos da lista (Beto, 14/12/2026): cada etapa encerra o aviso anterior da mesma lista e avisa só quem tem de agir.
async function avisarLista(idLista, aviso) {
  try { await encerrarAvisos('lista:' + idLista); } catch { /* não encerrar o anterior não impede o novo */ }
  try { if (aviso) await createAlert({ ...aviso, referencia: 'lista:' + idLista }); } catch { /* cortesia: o registro já está gravado */ }
}
const { carregarTitulos, hojeFortaleza, ignorarFornecedores, limparCache, carregarSaldosOpp } = require('../services/reuniaoDiretoriaService');
const R = require('../utils/reuniaoDiretoria');
const P = require('../utils/pagamentos');
const { conferirPagamento } = require('../utils/conferenciaPagamento');
const { ehFaturaCartao, conferenciaMensalCartao, comprasDoCaixaCartao, comprasDaFatura } = require('../utils/cartaoCredito');
const { parseDinheiro } = require('../utils/dinheiro');
const { classificar } = require('../utils/classificacaoPagamento');

// Aprovação de pagamentos da diretoria (Beto, 01 e 02/12/2026). Regras em utils/pagamentos.js. Tudo aqui confere o perfil CADASTRADO
// e as marcas do usuário no banco (Pode_Encaminhar_Pagamentos, Aprova_Pagamentos, Ativo), nunca o que a tela diz.
//
// Fluxo: encaminhador monta a lista (UMA lista aberta por vez) -> ciência -> aprovadores votam item a item (adiar exige motivo) e concluem
// -> quando todos concluíram, quem deu a ciência valida: ENCAMINHA ao Financeiro ou DEVOLVE com justificativa (pedido de reavaliação),
// e a lista volta à decisão -> encaminhada: o Financeiro vê o que pagar e o Par confere no OPP se cada pagamento foi baixado.
// Votos: cada voto é uma linha nova em Pagamentos_Votos (INSERT), nunca um JSON lido e reescrito.
// Aprovadores: o retrato é tirado na ciência (Aprovadores_IDs); desativar alguém depois não muda o quórum da lista.
const router = express.Router();
router.use(authMiddleware);

const dataValida = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(Date.parse(s));
const json = (txt, padrao) => { try { return txt ? JSON.parse(txt) : padrao; } catch { return padrao; } };
const nome = (req) => req.user.nome || req.user.email || '';
const agoraISO = () => new Date().toISOString();

async function eu(req) {
  const u = await db.findOne('USER', (x) => String(x.ID) === String(req.user.id));
  return { usuario: u, perfil: req.user.perfilCadastro, encaminha: P.podeEncaminhar(u, req.user), aprova: P.ehAprovador(u, req.user), daCiencia: P.podeDarCiencia(u, req.user) };
}
const visivel = (l, p, req) => P.listaVisivelPara(l, { aprovador: p.aprova, encaminhador: p.encaminha, idUsuario: req.user.id, perfil: p.perfil });

/** Aprovadores ativos hoje (a lista guarda o retrato deles na ciência). */
async function aprovadoresAtivos() {
  const todos = await db.readSheet('USER');
  return todos.filter((u) => u.Perfil === 'Diretoria' && P.flagLigada(u.Aprova_Pagamentos) && String(u.Ativo).toLowerCase() !== 'false');
}

const MIN_APROVADORES = 2; // a regra da reunião é a de Beto e Cláudio; com menos que isso o retrato da lista viraria quórum de um (ou de ninguém)
/** Texto do bloqueio: diz quantos aprovadores há hoje e quem resolve (ninguém liga a própria marca). */
async function msgMinAprovadores() {
  const n = (await aprovadoresAtivos()).length;
  return `É preciso ter a marca de aprovador ligada em pelo menos dois diretores ativos antes de montar ou dar ciência a uma lista. Hoje há ${n} com a marca ligada. Peça a outro diretor para ligar a marca em Configurações (ninguém liga a própria).`;
}

/** Retrato dos aprovadores no momento da ciência: ids e quantidade. Devolve null se há menos de dois aprovadores ativos. */
async function retratoAprovadores() {
  const a = await aprovadoresAtivos();
  if (a.length < MIN_APROVADORES) return null;
  return { Aprovadores_IDs: JSON.stringify(a.map((u) => String(u.ID))), Aprovadores_Necessarios: String(a.length) };
}

function limpaCache(tabelas) { if (typeof db.invalidarCache === 'function') for (const t of tabelas) db.invalidarCache(t); }
const TABELAS_PAGAMENTOS = ['Pagamentos_Listas', 'Pagamentos_Itens', 'Pagamentos_Votos'];

/** Títulos com autorização excepcional em andamento OU já encaminhada ao Financeiro (o título segue aberto no OPP até a baixa: incluir na lista pagaria duas vezes). */
async function titulosEmAutorizacao() {
  limpaCache(['Pagamentos_Autorizacoes']);
  return new Set((await db.readSheet('Pagamentos_Autorizacoes')).filter((a) => !a.Cancelada_Em && !a.Encerrada_Em).map((a) => String(a.ID_Titulo)));
}

async function carregarLista(id, fresco) {
  if (fresco) limpaCache(TABELAS_PAGAMENTOS);
  const lista = (await db.readSheet('Pagamentos_Listas')).find((l) => String(l.ID) === String(id));
  if (!lista) return null;
  const itens = (await db.readSheet('Pagamentos_Itens')).filter((i) => String(i.ID_Lista) === String(id));
  const votos = (await db.readSheet('Pagamentos_Votos')).filter((v) => String(v.ID_Lista) === String(id));
  return { lista, itens, votos };
}

/**
 * Saldo projetado de quem decide (Paulo e Beto, 11/12/2026): saldo das contas que contam (lido agora no OPP) menos o que ESTE aprovador
 * marcou como Aprovado. Negativo exige a ciência expressa dele ao concluir. Sem leitura do OPP não trava (devolve saldo null) e a decisão
 * registra que o saldo estava indisponível.
 */
async function saldoProjetadoDoVotante(c, idUsuario) {
  const aprovadoCentavos = c.itens.reduce((t, i) => {
    const meus = votosDoItem(c.votos, i.ID).filter((v) => String(v.porId) === String(idUsuario));
    const ult = meus[meus.length - 1];
    return ult && ult.decisao === 'Aprovado' ? t + (Number(i.Valor_Centavos) || 0) : t;
  }, 0);
  try {
    const so = await carregarSaldosOpp(opp, true);
    return { saldoCentavos: so.totalCentavos, aprovadoCentavos, projetadoCentavos: so.totalCentavos - aprovadoCentavos, saldoLidoEm: so.lidoEm };
  } catch { return { saldoCentavos: null, aprovadoCentavos, projetadoCentavos: null, saldoLidoEm: '' }; }
}

function votosDoItem(votos, idItem) {
  return votos.filter((v) => String(v.ID_Item) === String(idItem))
    .sort((a, b) => String(a.Em).localeCompare(String(b.Em)))
    .map((v) => ({ porId: String(v.Por_ID), por: v.Por_Nome, decisao: v.Decisao, em: v.Em, excepcional: v.Excepcional === 'Sim', motivo: v.Motivo || '' }));
}

/** Aprovadores que valem para esta lista: o retrato da ciência; antes da ciência, os de hoje. */
function aprovadoresDaLista(lista, aoVivo) {
  const ids = json(lista.Aprovadores_IDs, null);
  if (Array.isArray(ids)) return { ids: ids.map(String), necessarios: ids.length };
  return { ids: aoVivo.map((u) => String(u.ID)), necessarios: aoVivo.length };
}

/** Situação de cada título no OPP agora (só para lista encaminhada): baixado, ainda em aberto ou fora da janela lida. */
async function conciliarComOpp(itens) {
  try {
    const titulos = await carregarTitulos(opp, hojeFortaleza());
    const porId = new Map(titulos.pagar.map((t) => [String(t.id), t]));
    return Object.fromEntries(itens.map((i) => {
      const t = porId.get(String(i.ID_Titulo));
      const situacao = !t ? 'NAO_LOCALIZADO' : (t.liquidado || t.aberto <= 0 ? 'BAIXADO' : 'EM_ABERTO');
      return [String(i.ID), { situacao, abertoCentavos: t ? t.aberto : null }];
    }));
  } catch { return null; }
}

function detalhar(lista, itens, votos, aoVivo, meuId, conciliacao, veSaldo = false) {
  const { ids, necessarios } = aprovadoresDaLista(lista, aoVivo);
  const status = P.statusLista(lista);
  const encaminhada = status === P.STATUS.ENCAMINHADA;
  const devolucoes = json(lista.Devolucoes, []);
  const ultima = devolucoes[devolucoes.length - 1];
  const ressalvas = new Map(((ultima && ultima.itens) || []).map((x) => [String(x.idItem), x.texto]));
  const its = itens.map((i) => {
    const vs = votosDoItem(votos, i.ID);
    const ult = P.ultimosVotos(vs.filter((v) => ids.includes(v.porId)));
    const c = conciliacao ? conciliacao[String(i.ID)] : null;
    return {
      id: i.ID, idTitulo: i.ID_Titulo, fornecedor: i.Fornecedor, descricao: i.Descricao, vencimento: i.Vencimento,
      valorCentavos: Number(i.Valor_Centavos) || 0, diasAtraso: Number(i.Dias_Atraso) || 0, encaminhado: i.Encaminhado === 'Sim',
      aviso: i.Aviso || '', avisoTipo: i.Aviso_Tipo || '', vetadoPor: i.Vetado_Por || '', vetadoEm: i.Vetado_Em || '',
      obsCiencia: i.Obs_Ciencia || '', obsPor: i.Obs_Por || '', obsEm: i.Obs_Em || '',
      categoria: i.Categoria || '', centroCusto: i.Centro_Custo || '', cliente: i.Cliente || '', setor: i.Setor || '',
      faturaCartao: ehFaturaCartao({ descricao: i.Descricao, parte: i.Fornecedor }),
      ressalva: ressalvas.get(String(i.ID)) || '',
      votos: ult.map((v) => ({ porId: String(v.porId || ''), por: v.por, decisao: v.decisao, em: v.em, excepcional: v.excepcional, motivo: v.motivo })),
      divergencia: P.divergente(ult),
      excepcional: ult.some((v) => v.excepcional && v.decisao === 'Aprovado'),
      meuVoto: (ult.find((v) => String(v.porId) === String(meuId)) || {}).decisao || '',
      situacao: encaminhada && i.Situacao_Final ? i.Situacao_Final : P.situacaoItem(vs, necessarios, ids),
      opp: c ? c.situacao : '',
    };
  }).sort((a, b) => Number(b.encaminhado) - Number(a.encaminhado) || a.vencimento.localeCompare(b.vencimento) || a.fornecedor.localeCompare(b.fornecedor));
  const concl = json(lista.Concluidos, []);
  return {
    id: lista.ID, criadaPor: lista.Criada_Por_Nome, criadaPorId: String(lista.Criada_Por_ID || ''), criadaEm: lista.Criada_Em, periodo: { de: lista.Periodo_De, ate: lista.Periodo_Ate }, observacao: lista.Observacao || '',
    oppLidoEm: lista.Opp_Lido_Em || '', status, cientePor: lista.Ciente_Por || '', cienteEm: lista.Ciente_Em || '',
    fechadaPor: lista.Fechada_Por || '', fechadaEm: lista.Fechada_Em || '', encaminhadaPor: lista.Encaminhada_Por || '', encaminhadaEm: lista.Encaminhada_Em || '',
    canceladaPor: lista.Cancelada_Por || '', canceladaEm: lista.Cancelada_Em || '', canceladaMotivo: lista.Cancelada_Motivo || '',
    concluidos: concl.map((x) => ({ por: x.por, em: x.em, cienteSaldoNegativo: x.cienteSaldoNegativo === true, ...(veSaldo ? { saldoCentavos: x.saldoCentavos == null ? null : x.saldoCentavos, aprovadoCentavos: x.aprovadoCentavos == null ? null : x.aprovadoCentavos, projetadoCentavos: x.projetadoCentavos == null ? null : x.projetadoCentavos, saldoLidoEm: x.saldoLidoEm || '' } : {}) })), jaConclui: concl.some((x) => String(x.porId) === String(meuId)),
    devolucoes, ajustes: P.ajustesDe(lista), aprovadoresNecessarios: necessarios, aprovadoresIds: ids, itens: its, totais: P.totais(its),
    conciliacao: conciliacao ? { baixados: its.filter((i) => i.situacao === 'Aprovado' && i.opp === 'BAIXADO').length, emAberto: its.filter((i) => i.situacao === 'Aprovado' && i.opp === 'EM_ABERTO').length, naoLocalizados: its.filter((i) => i.situacao === 'Aprovado' && i.opp === 'NAO_LOCALIZADO').length } : null,
  };
}

/** Itens de listas já encaminhadas, com o que aconteceu com cada um (base das marcas "já autorizado" e "adiado antes"). */
/** Projetos do Par (cliente e setor pelo centro de custo do OPP). Falha na leitura não derruba a lista: sem classificação. */
async function lerProjetos() {
  try { return await db.readSheet('Projetos_Contratos'); } catch { return []; }
}

/** Classificação do título para agrupar e filtrar: centro de custo, cliente e setor (pelo projeto) e categoria do OPP. */
function classificacaoDoTitulo(t, projetos) {
  return { categoria: t.categoria || '', ...classificar(t.centros || [], projetos) };
}

/** Linha de Pagamentos_Itens para um item montado (criação da lista e inclusão de novos títulos na lista devolvida). */
function linhaDoItem(idLista, i, aviso, projetos) {
  const k = classificacaoDoTitulo(i, projetos);
  return { ID: uuidv4(), ID_Lista: idLista, ID_Titulo: i.idTitulo, Fornecedor: i.fornecedor, Descricao: i.descricao, Vencimento: i.vencimento, Valor_Centavos: String(i.valorCentavos), Dias_Atraso: String(i.diasAtraso), Encaminhado: i.encaminhado ? 'Sim' : 'Nao', Situacao_Final: '', Aviso: aviso ? aviso.texto : '', Aviso_Tipo: aviso ? aviso.tipo : '', Categoria: k.categoria, Centro_Custo: k.centroCusto, Cliente: k.cliente, Setor: k.setor };
}

async function historicoEncaminhadas() {
  const listas = (await db.readSheet('Pagamentos_Listas')).filter((l) => l.Encaminhada_Em && !l.Cancelada_Em);
  const out = [];
  // Autorizações avulsas já encaminhadas ao Financeiro também contam como "já autorizado" (título que volta a aparecer na lista semanal)
  for (const a of await db.readSheet('Pagamentos_Autorizacoes')) {
    if (a.Encaminhada_Em && !a.Cancelada_Em) out.push({ idTitulo: a.ID_Titulo, encaminhadaEm: a.Encaminhada_Em, periodo: '', situacaoFinal: 'Aprovado', adiadoPor: [] });
  }
  if (!listas.length) return out;
  const itens = await db.readSheet('Pagamentos_Itens');
  const votos = await db.readSheet('Pagamentos_Votos');
  for (const l of listas) {
    const { ids } = aprovadoresDaLista(l, []);
    for (const i of itens.filter((x) => String(x.ID_Lista) === String(l.ID))) {
      const ult = P.ultimosVotos(votosDoItem(votos.filter((v) => String(v.ID_Lista) === String(l.ID)), i.ID).filter((v) => ids.includes(v.porId)));
      out.push({ idTitulo: i.ID_Titulo, encaminhadaEm: l.Encaminhada_Em, periodo: l.Periodo_De, situacaoFinal: i.Situacao_Final, adiadoPor: ult.filter((v) => v.decisao === 'Adiado').map((v) => ({ por: v.por, motivo: v.motivo })) });
    }
  }
  return out;
}

// GET /api/pagamentos/permissoes: o que a tela mostra para quem está logado
router.get('/permissoes', async (req, res, next) => {
  try {
    const p = await eu(req);
    res.set('Cache-Control', 'no-store');
    res.json({ encaminha: p.encaminha, aprova: p.aprova, daCiencia: p.daCiencia, diretoria: req.user.perfilCadastro === 'Diretoria' });
  } catch (err) { next(err); }
});

// GET /api/pagamentos/candidatos?de&ate&atualizar=1: contas a pagar do período e atrasadas, para quem encaminha escolher
router.get('/candidatos', async (req, res, next) => {
  try {
    const p = await eu(req);
    if (!p.encaminha) return res.status(403).json({ error: 'Você não tem a permissão de encaminhar pagamentos.' });
    const { de, ate } = req.query;
    if ((de && !dataValida(de)) || (ate && !dataValida(ate))) return res.status(400).json({ error: 'Datas no formato AAAA-MM-DD.' });
    if (de && ate && (de > ate || R.diasEntre(de, ate) > 62)) return res.status(400).json({ error: 'Período inválido (máximo 62 dias).' });
    if (req.query.atualizar === '1') limparCache();
    const hoje = hojeFortaleza();
    const periodo = { de: de || R.periodoPadrao(hoje).de, ate: ate || R.periodoPadrao(hoje).ate };
    const titulos = await carregarTitulos(opp, hoje);
    const pagar = R.montarPagar(titulos.pagar, { hoje, ...periodo, ignorarFornecedores: ignorarFornecedores() });
    const aberta = (await db.readSheet('Pagamentos_Listas')).find((l) => P.listaAberta(l));
    const avisos = P.avisosDosTitulos([...pagar.noPeriodo, ...pagar.atrasadas, ...pagar.antesDoPeriodo].map((t) => t.id), await historicoEncaminhadas());
    const projetos = await lerProjetos();
    for (const t of [...pagar.noPeriodo, ...pagar.atrasadas, ...pagar.antesDoPeriodo]) Object.assign(t, classificacaoDoTitulo(t, projetos)); // porDia usa os mesmos objetos
    res.set('Cache-Control', 'no-store');
    res.json({ hoje, periodo, pagar, avisos, lidoEm: titulos.lidoEm, truncado: !!titulos.truncado, listaAberta: aberta ? { id: aberta.ID, criadaPor: aberta.Criada_Por_Nome, criadaEm: aberta.Criada_Em, status: P.statusLista(aberta) } : null });
  } catch (err) { next(err); }
});

// POST /api/pagamentos/listas { de, ate, ids: [idTitulo], observacao, confirmaReaparecidos }
router.post('/listas', serializar(() => 'pagamentos-criar'), async (req, res, next) => {
  try {
    const p = await eu(req);
    if (!p.encaminha) return res.status(403).json({ error: 'Você não tem a permissão de encaminhar pagamentos.' });
    const { de, ate, ids, observacao, confirmaReaparecidos } = req.body || {};
    if (!dataValida(de) || !dataValida(ate) || de > ate || R.diasEntre(de, ate) > 62) return res.status(400).json({ error: 'Informe o período (AAAA-MM-DD) da lista.' });
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 300) return res.status(400).json({ error: 'Marque de 1 a 300 pagamentos para encaminhar.' });
    limpaCache(TABELAS_PAGAMENTOS);
    // Uma lista aberta por vez, por ordem de chegada: vale a primeira (Beto, 02/12/2026). Evita o mesmo título em duas listas.
    const aberta = (await db.readSheet('Pagamentos_Listas')).find((l) => P.listaAberta(l));
    if (aberta) return res.status(409).json({ error: `Já existe uma lista aberta, criada por ${aberta.Criada_Por_Nome} (${P.statusLista(aberta)}). Conclua ou cancele essa antes de abrir outra.`, codigo: 'LISTA_ABERTA', idListaAberta: aberta.ID });
    // O mesmo título não pode estar numa lista e numa autorização avulsa em andamento (Beto, 02/12/2026)
    const emAut = new Set((await db.readSheet('Pagamentos_Autorizacoes')).filter((a) => !a.Cancelada_Em && !a.Encaminhada_Em && !a.Encerrada_Em).map((a) => String(a.ID_Titulo)));
    const conflito = ids.filter((id) => emAut.has(String(id)));
    if (conflito.length) return res.status(409).json({ error: 'Há pagamento marcado que já tem uma autorização excepcional em andamento. Tire-o da lista ou conclua a autorização.', codigo: 'EM_AUTORIZACAO', ids: conflito });
    const hoje = hojeFortaleza();
    limparCache(); // a lista nasce de uma leitura nova do OPP: título pago há pouco não pode ser encaminhado
    const titulos = await carregarTitulos(opp, hoje);
    if (titulos.truncado) return res.status(409).json({ error: 'A leitura do OPP chegou ao limite de registros e pode estar incompleta. Não é seguro montar a lista agora; avise o desenvolvimento.' });
    const pagar = R.montarPagar(titulos.pagar, { hoje, de, ate, ignorarFornecedores: ignorarFornecedores() });
    // Seleção que sobrevive à troca de filtro (10/12/2026): marcado fora do período atual entra na lista se continua em aberto no OPP.
    const noPagar = new Set([...pagar.noPeriodo, ...pagar.atrasadas].map((x) => String(x.id)));
    const foraDoPeriodo = new Set(ids.map(String).filter((id) => !noPagar.has(id)));
    const extras = foraDoPeriodo.size ? R.montarPagar(titulos.pagar, { hoje, de: '0000-01-01', ate: '9999-12-31', ignorarFornecedores: ignorarFornecedores() }).noPeriodo.filter((x) => foraDoPeriodo.has(String(x.id))) : [];
    const { itens, naoEncontrados } = P.montarItens({ noPeriodo: [...pagar.noPeriodo, ...extras], atrasadas: pagar.atrasadas }, ids);
    if (naoEncontrados.length) return res.status(409).json({ error: 'Alguns pagamentos marcados já não estão em aberto no OPP (foram pagos, estornados, excluídos ou mudaram de data). Atualize a lista e marque de novo.', naoEncontrados });
    // Marcas de quem já passou por uma lista encaminhada: aprovado e ainda em aberto (baixa pendente?) ou adiado antes
    const avisos = P.avisosDosTitulos(itens.map((i) => i.idTitulo), await historicoEncaminhadas());
    const reaparecidos = itens.filter((i) => i.encaminhado && avisos[i.idTitulo] && avisos[i.idTitulo].tipo === 'REAPARECE_APROVADO');
    if (reaparecidos.length && confirmaReaparecidos !== true) {
      return res.status(409).json({ error: 'Há pagamentos que já foram autorizados numa lista anterior e continuam em aberto no OPP. Confirme com o Financeiro se a baixa ficou pendente antes de encaminhá-los de novo.', codigo: 'REAPARECE', itens: reaparecidos.map((i) => ({ idTitulo: i.idTitulo, fornecedor: i.fornecedor, valorCentavos: i.valorCentavos, aviso: avisos[i.idTitulo].texto })) });
    }
    const agora = agoraISO();
    const diretoria = req.user.perfilCadastro === 'Diretoria';
    const retrato = diretoria ? await retratoAprovadores() : {};
    if (!retrato) return res.status(409).json({ error: await msgMinAprovadores() });
    // Segunda checagem da lista única, logo antes de gravar: a releitura do OPP levou segundos e outra lista pode ter nascido nesse intervalo.
    limpaCache(TABELAS_PAGAMENTOS);
    const abertaAgora = (await db.readSheet('Pagamentos_Listas')).find((l) => P.listaAberta(l));
    if (abertaAgora) return res.status(409).json({ error: `Já existe uma lista aberta, criada por ${abertaAgora.Criada_Por_Nome} (${P.statusLista(abertaAgora)}). Conclua ou cancele essa antes de abrir outra.`, codigo: 'LISTA_ABERTA', idListaAberta: abertaAgora.ID });
    const idLista = uuidv4();
    // Primeiro os itens, por último a lista: se algo falhar no meio, não aparece lista incompleta (itens sem lista ficam invisíveis).
    const projetos = await lerProjetos();
    for (const i of itens) {
      await db.insertRow('Pagamentos_Itens', linhaDoItem(idLista, i, avisos[i.idTitulo], projetos));
    }
    const lista = {
      ID: idLista, Criada_Por_ID: String(req.user.id), Criada_Por_Nome: nome(req), Criada_Em: agora, Periodo_De: de, Periodo_Ate: ate,
      Observacao: String(observacao || '').slice(0, 300), Opp_Lido_Em: titulos.lidoEm,
      // quem é da Diretoria e cria a lista dá a ciência na própria lista (redundante de propósito: fica sempre registrado quem criou e quem deu ciência)
      Ciente_Por: diretoria ? nome(req) : '', Ciente_Por_ID: diretoria ? String(req.user.id) : '', Ciente_Em: diretoria ? agora : '',
      Fechada_Por: '', Fechada_Em: '', Aprovadores_Necessarios: '', Aprovadores_IDs: '', Concluidos: '[]', Devolucoes: '[]',
      Encaminhada_Por: '', Encaminhada_Em: '', Cancelada_Por: '', Cancelada_Em: '', Cancelada_Motivo: '',
      ...retrato,
    };
    await db.insertRow('Pagamentos_Listas', lista);
    registrarAuditoria({ tabela: 'Pagamentos_Listas', acao: 'CRIACAO', idRegistro: lista.ID, nomeRegistro: `Lista ${de} a ${ate}`, dadosDepois: { encaminhados: itens.filter((i) => i.encaminhado).length, naoEncaminhados: itens.filter((i) => !i.encaminhado).length, cienciaAutomatica: diretoria, reaparecidosConfirmados: reaparecidos.length }, usuario: req.user });
    const usuariosAv = await db.readSheet('USER').catch(() => []);
    if (!diretoria) await avisarLista(lista.ID, { tipo: 'PAGAMENTOS_CIENCIA', mensagem: `Lista de pagamentos (${de} a ${ate}) aguarda a sua ciência (Diretor Administrativo).`, nivel: 'info', setorDestino: ['Diretoria'], usuariosDestino: AV.quemDaCiencia(usuariosAv) });
    else await avisarLista(lista.ID, { tipo: 'PAGAMENTOS_DECISAO', mensagem: `Lista de pagamentos (${de} a ${ate}) pronta para a sua decisão.`, nivel: 'info', setorDestino: ['Diretoria'], usuariosDestino: AV.aprovadores(usuariosAv) });
    res.status(201).json({ id: lista.ID, status: P.statusLista(lista) });
  } catch (err) { next(err); }
});

// GET /api/pagamentos/listas: as listas que o usuário pode ver (resumo)
router.get('/listas', async (req, res, next) => {
  try {
    const p = await eu(req);
    const listas = (await db.readSheet('Pagamentos_Listas')).filter((l) => visivel(l, p, req));
    const itens = await db.readSheet('Pagamentos_Itens');
    const votos = await db.readSheet('Pagamentos_Votos');
    const aoVivo = await aprovadoresAtivos();
    const resumo = listas.map((l) => {
      const d = detalhar(l, itens.filter((i) => String(i.ID_Lista) === String(l.ID)), votos.filter((v) => String(v.ID_Lista) === String(l.ID)), aoVivo, req.user.id);
      return { id: d.id, criadaPor: d.criadaPor, criadaEm: d.criadaEm, periodo: d.periodo, status: d.status, qtdItens: d.itens.length, totais: d.totais };
    }).sort((a, b) => String(b.criadaEm).localeCompare(String(a.criadaEm)));
    res.set('Cache-Control', 'no-store');
    res.json({ listas: resumo, permissoes: { encaminha: p.encaminha, aprova: p.aprova, daCiencia: p.daCiencia } });
  } catch (err) { next(err); }
});

async function listaParaUsuario(req, res, fresco) {
  const p = await eu(req);
  const c = await carregarLista(req.params.id, fresco);
  if (!c || !visivel(c.lista, p, req)) { res.status(404).json({ error: 'Lista não encontrada.' }); return null; }
  return { p, ...c };
}

/** Lista criada antes da classificação (agrupar por categoria, centro, cliente, setor): preenche o que falta, uma vez, com os títulos que o OPP ainda tem em aberto.
 * Só em lista aberta, só em item sem nenhum dos quatro campos; falha na leitura do OPP não derruba a tela. */
const reclassificadas = new Map(); // id da lista -> quando tentou (concluída: 'ok'; falha: tenta de novo depois de 2 min)
async function completarClassificacao(lista, itens) {
  const status = P.statusLista(lista);
  if (status === P.STATUS.ENCAMINHADA || status === P.STATUS.CANCELADA) return;
  const tentou = reclassificadas.get(String(lista.ID));
  if (tentou === 'ok' || (tentou && Date.now() - tentou < 120000)) return;
  const faltam = itens.filter((i) => !i.Categoria && !i.Centro_Custo && !i.Cliente && !i.Setor);
  if (!faltam.length) return;
  reclassificadas.set(String(lista.ID), Date.now());
  try {
    const hoje = hojeFortaleza();
    const titulos = await carregarTitulos(opp, hoje);
    const pagar = R.montarPagar(titulos.pagar, { hoje, de: lista.Periodo_De, ate: lista.Periodo_Ate, ignorarFornecedores: ignorarFornecedores() });
    const projetos = await lerProjetos();
    const porId = new Map([...pagar.noPeriodo, ...pagar.atrasadas, ...pagar.antesDoPeriodo].map((x) => [String(x.id), classificacaoDoTitulo(x, projetos)]));
    for (const i of faltam) {
      const k = porId.get(String(i.ID_Titulo));
      if (!k || !(k.categoria || k.centroCusto || k.cliente || k.setor)) continue;
      // Grava só os quatro campos da classificação: nunca a linha inteira, para não desfazer veto, observação ou ajuste feitos por outra rota enquanto o OPP era lido.
      const novo = { Categoria: k.categoria, Centro_Custo: k.centroCusto, Cliente: k.cliente, Setor: k.setor };
      await db.updateRowById('Pagamentos_Itens', 'ID', i.ID, novo);
      Object.assign(i, novo);
    }
    limpaCache(['Pagamentos_Itens']);
    reclassificadas.set(String(lista.ID), 'ok');
  } catch (e) { console.warn('[pagamentos] classificação da lista não completada:', e.message); }
}

// GET /api/pagamentos/listas/:id: o detalhe, que também serve de documento final (na encaminhada, com a conferência do OPP)
router.get('/listas/:id', async (req, res, next) => {
  try {
    const c = await listaParaUsuario(req, res); if (!c) return;
    await completarClassificacao(c.lista, c.itens);
    const conciliacao = P.statusLista(c.lista) === P.STATUS.ENCAMINHADA ? await conciliarComOpp(c.itens) : null;
    res.set('Cache-Control', 'no-store');
    const usuarios = await db.readSheet('USER');
    const cargoDe = (idU) => P.cargoDoUsuario(usuarios.find((u) => String(u.ID) === String(idU)));
    const det = detalhar(c.lista, c.itens, c.votos, await aprovadoresAtivos(), req.user.id, conciliacao, ['Diretoria', 'Financeiro'].includes(req.user.perfilCadastro));
    const aprovadores = (det.aprovadoresIds || []).map((idU) => ({ id: String(idU), nome: ((usuarios.find((u) => String(u.ID) === String(idU)) || {}).Nome) || '' }));
    res.json({ ...det, aprovadores, criadaPorCargo: cargoDe(c.lista.Criada_Por_ID) || 'Financeiro', cientePorCargo: cargoDe(c.lista.Ciente_Por_ID) || 'Diretor Administrativo', permissoes: { encaminha: c.p.encaminha, aprova: c.p.aprova, daCiencia: c.p.daCiencia }, meuId: String(req.user.id) });
  } catch (err) { next(err); }
});

// GET /api/pagamentos/listas/:id/conferencia: conferência automática de cada item (ordem de compra, contrato, saldo, parcela da vez e as duas
// tarefas do ClickUp). Só leitura; é um sinal para quem decide, não trava nada. Quem vê a lista vê a conferência.
router.get('/listas/:id/conferencia', async (req, res, next) => {
  try {
    const c = await listaParaUsuario(req, res); if (!c) return;
    const titulos = await carregarTitulos(opp, hojeFortaleza());
    const porId = new Map(titulos.pagar.map((t) => [String(t.id), t]));
    const [contratos, vinculos, ocs] = await Promise.all([
      db.readSheet('Terceirizados'), db.readSheet('Vinculo_Terceirizacao').catch(() => []), db.readSheet('OrdensCompra_OPP').catch(() => []),
    ]);
    const ordens = {};
    for (const o of ocs) { const id = String(o.ID_OC || '').trim(); if (id) ordens[id] = { total: parseDinheiro(o.Valor_Total || 0), pago: String(o.Valor_Liquidado == null ? '' : o.Valor_Liquidado).trim() === '' ? null : parseDinheiro(o.Valor_Liquidado), situacao: o.Situacao || '', fornecedor: o.Nome_Fornecedor || '' }; }
    const ctx = { contratos, vinculos, ordens, titulosPagar: titulos.pagar, vinculoLigado: process.env.VINCULO_TERCEIRIZACAO === 'true' };
    const itens = {};
    for (const i of c.itens) {
      const t = porId.get(String(i.ID_Titulo));
      itens[String(i.ID)] = t ? conferirPagamento(t, ctx) : { situacao: 'ATENCAO', resumo: 'O título não está mais em aberto na leitura do OPP (pode ter sido pago, alterado ou excluído).', checks: [] };
    }
    const todos = Object.values(itens);
    res.set('Cache-Control', 'no-store');
    res.json({ lidoEm: titulos.lidoEm, itens, totais: { confere: todos.filter((x) => x.situacao === 'CONFERE').length, atencao: todos.filter((x) => x.situacao === 'ATENCAO').length, diverge: todos.filter((x) => x.situacao === 'DIVERGE').length, administrativo: todos.filter((x) => x.situacao === 'ADMINISTRATIVO').length, despesaCentro: todos.filter((x) => x.situacao === 'DESPESA_CENTRO').length, revisarCentro: todos.filter((x) => x.revisarCentro).length, semOC: todos.filter((x) => x.situacao === 'SEM_OC').length } });
  } catch (err) { next(err); }
});

// GET /api/pagamentos/listas/:id/itens/:idItem/compras-cartao: as compras do caixa Cartão que formam uma fatura da lista (a aprovação é uma
// linha só; quem quiser abre a lista à parte). Só leitura; quem vê a lista vê as compras. Item que não é fatura de cartão: 409.
router.get('/listas/:id/itens/:idItem/compras-cartao', async (req, res, next) => {
  try {
    const c = await listaParaUsuario(req, res); if (!c) return;
    const item = c.itens.find((i) => String(i.ID) === String(req.params.idItem));
    if (!item) return res.status(404).json({ error: 'Item não encontrado nesta lista.' });
    const titulos = await carregarTitulos(opp, hojeFortaleza());
    const t = titulos.pagar.find((x) => String(x.id) === String(item.ID_Titulo));
    if (!t) return res.status(409).json({ error: 'O título não está mais em aberto na leitura do OPP (pode ter sido pago, alterado ou excluído).' });
    if (!ehFaturaCartao(t)) return res.status(409).json({ error: 'Este item não é uma fatura de cartão de crédito.' });
    res.set('Cache-Control', 'no-store');
    res.json({ lidoEm: titulos.lidoEm, truncado: !!titulos.truncado, ...comprasDaFatura(t, comprasDoCaixaCartao(titulos.pagar)) });
  } catch (err) { next(err); }
});

// GET /api/pagamentos/cartao/conferencia-mensal: por mês, compras do caixa Cartão x fatura lançada, e quanto da fatura ainda está como despesa
// (6.4.1, duplica o DRE). Só leitura; quem encaminha, aprova ou dá ciência vê. Sem o banco nos títulos do OPP, a parte das compras vem indisponível.
router.get('/cartao/conferencia-mensal', async (req, res, next) => {
  try {
    const p = await eu(req);
    if (!p.encaminha && !p.aprova && !p.daCiencia) return res.status(403).json({ error: 'Sem permissão para ver a conferência do cartão.' });
    if (req.query.atualizar === '1' && (p.aprova || p.daCiencia)) limparCache();
    const titulos = await carregarTitulos(opp, hojeFortaleza());
    res.set('Cache-Control', 'no-store');
    res.json({ lidoEm: titulos.lidoEm, truncado: !!titulos.truncado, ...conferenciaMensalCartao(titulos.pagar) });
  } catch (err) { next(err); }
});

// POST /api/pagamentos/listas/:id/ciencia
router.post('/listas/:id/ciencia', async (req, res, next) => {
  try {
    const c = await listaParaUsuario(req, res); if (!c) return;
    if (!c.p.daCiencia) return res.status(403).json({ error: 'Só um diretor com a permissão de encaminhar dá a ciência.' });
    if (P.statusLista(c.lista) !== P.STATUS.CIENCIA) return res.status(409).json({ error: 'Esta lista já tem ciência ou já foi decidida.' });
    const retrato = await retratoAprovadores();
    if (!retrato) return res.status(409).json({ error: await msgMinAprovadores() });
    // Ciência com seleção (Beto, 09/12/2026): `marcados` = itens encaminhados que SEGUEM para a Diretoria; os demais encaminhados ficam vetados
    // por quem dá a ciência (saem dos encaminhados, mas a Diretoria os vê, com quem vetou, e pode incluí-los). Sem `marcados`, passa tudo, como antes.
    const marcados = req.body && Array.isArray(req.body.marcados) ? req.body.marcados.map(String) : null;
    let vetados = [];
    if (marcados) {
      const encaminhados = c.itens.filter((i) => i.Encaminhado === 'Sim');
      const idsEnc = new Set(encaminhados.map((i) => String(i.ID)));
      if (marcados.some((id) => !idsEnc.has(id))) return res.status(400).json({ error: 'Só se marcam itens que a lista encaminhou.' });
      if (marcados.length === 0) return res.status(400).json({ error: 'Marque ao menos um pagamento para seguir; se nada segue, devolva a lista para ajuste.' });
      const seguem = new Set(marcados);
      vetados = encaminhados.filter((i) => !seguem.has(String(i.ID)));
    }
    const agora = agoraISO();
    for (const i of vetados) await db.updateRowById('Pagamentos_Itens', 'ID', i.ID, { ...i, Encaminhado: 'Nao', Vetado_Por: nome(req), Vetado_Em: agora });
    await db.updateRowById('Pagamentos_Listas', 'ID', c.lista.ID, { ...c.lista, Ciente_Por: nome(req), Ciente_Por_ID: String(req.user.id), Ciente_Em: agora, ...retrato });
    if (vetados.length) limpaCache(TABELAS_PAGAMENTOS);
    registrarAuditoria({ tabela: 'Pagamentos_Listas', acao: 'CIENCIA', idRegistro: c.lista.ID, nomeRegistro: `Lista ${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}`, dadosDepois: marcados ? { seguem: marcados.length, vetados: vetados.length } : undefined, usuario: req.user });
    await avisarLista(c.lista.ID, { tipo: 'PAGAMENTOS_DECISAO', mensagem: `Lista de pagamentos (${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}) com ciência do Diretor Administrativo: pronta para a sua decisão.`, nivel: 'info', setorDestino: ['Diretoria'], usuariosDestino: AV.aprovadores(await db.readSheet('USER').catch(() => [])) });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

/** Quem vota precisa ser aprovador desta lista (o retrato da ciência), além de aprovador hoje. */
function votanteDaLista(lista, idUsuario) {
  return aprovadoresDaLista(lista, []).ids.includes(String(idUsuario));
}

function linhaVoto(c, item, req, decisao, extra) {
  return { ID: uuidv4(), ID_Lista: c.lista.ID, ID_Item: item.ID, Por_ID: String(req.user.id), Por_Nome: nome(req), Decisao: decisao, Em: agoraISO(), Excepcional: extra && extra.excepcional ? 'Sim' : '', Motivo: (extra && extra.motivo) || '' };
}

const MOTIVO_MIN = 5;

// POST /api/pagamentos/listas/:id/votos { votos: [{ idItem, decisao: 'Aprovado'|'Adiado', motivo? }] }: adiar exige motivo (fica no item e na etiqueta da próxima lista)
router.post('/listas/:id/votos', async (req, res, next) => {
  try {
    const c = await listaParaUsuario(req, res, true); if (!c) return;
    if (!c.p.aprova || !votanteDaLista(c.lista, req.user.id)) return res.status(403).json({ error: 'Só quem aprova pagamentos nesta lista vota.' });
    if (P.statusLista(c.lista) !== P.STATUS.DECISAO) return res.status(409).json({ error: 'Esta lista não está aguardando decisão.' });
    if (json(c.lista.Concluidos, []).some((x) => String(x.porId) === String(req.user.id))) return res.status(409).json({ error: 'Você já concluiu a sua decisão desta lista. Se for devolvida, você decide de novo.' });
    const votos = (req.body && req.body.votos) || [];
    if (!Array.isArray(votos) || votos.length === 0 || votos.length > 400) return res.status(400).json({ error: 'Envie os votos.' });
    const porId = new Map(c.itens.map((i) => [String(i.ID), i]));
    for (const v of votos) {
      if (!porId.has(String(v && v.idItem)) || !['Aprovado', 'Adiado'].includes(v && v.decisao)) return res.status(400).json({ error: 'Voto inválido.' });
      if (v.decisao === 'Adiado' && String(v.motivo || '').trim().length < MOTIVO_MIN) return res.status(400).json({ error: `Para adiar um pagamento escreva o motivo (mínimo ${MOTIVO_MIN} caracteres).`, codigo: 'MOTIVO_OBRIGATORIO' });
    }
    const { ids } = aprovadoresDaLista(c.lista, []);
    const jaExcepcional = votos.find((v) => votosDoItem(c.votos, v.idItem).some((x) => ids.includes(x.porId) && x.excepcional && x.decisao === 'Aprovado'));
    if (jaExcepcional) return res.status(409).json({ error: 'Há item já aprovado em caráter excepcional: ele não recebe mais voto. Tire-o do envio.' });
    for (const v of votos) await db.insertRow('Pagamentos_Votos', linhaVoto(c, porId.get(String(v.idItem)), req, v.decisao, { motivo: v.decisao === 'Adiado' ? String(v.motivo).trim().slice(0, 300) : '' }));
    registrarAuditoria({ tabela: 'Pagamentos_Votos', acao: 'VOTO', idRegistro: c.lista.ID, nomeRegistro: `${votos.length} voto(s)`, dadosDepois: { aprovados: votos.filter((v) => v.decisao === 'Aprovado').length, adiados: votos.filter((v) => v.decisao === 'Adiado').length }, usuario: req.user });
    res.json({ ok: true, votos: votos.length });
  } catch (err) { next(err); }
});

// POST /api/pagamentos/listas/:id/concluir: o aprovador diz que terminou a decisão dele (precisa ter votado em todo item que ainda depende de voto).
// Quando todos os aprovadores da lista concluem, ela vai para a validação de quem deu a ciência.
router.post('/listas/:id/concluir', async (req, res, next) => {
  try {
    const c = await listaParaUsuario(req, res, true); if (!c) return;
    if (!c.p.aprova || !votanteDaLista(c.lista, req.user.id)) return res.status(403).json({ error: 'Só quem aprova pagamentos nesta lista conclui.' });
    if (P.statusLista(c.lista) !== P.STATUS.DECISAO) return res.status(409).json({ error: 'Esta lista não está aguardando decisão.' });
    const concluidos = json(c.lista.Concluidos, []);
    if (concluidos.some((x) => String(x.porId) === String(req.user.id))) return res.status(409).json({ error: 'Você já concluiu a sua decisão.' });
    const { ids } = aprovadoresDaLista(c.lista, []);
    // Só o que foi encaminhado exige voto (Beto, 10/12/2026): o que não veio para aprovação e não foi votado fica adiado, sem pedir decisão.
    const semMeuVoto = c.itens.filter((i) => {
      if (i.Encaminhado !== 'Sim') return false;
      const vs = votosDoItem(c.votos, i.ID).filter((v) => ids.includes(v.porId));
      if (vs.some((v) => v.excepcional && v.decisao === 'Aprovado')) return false; // já decidido em caráter excepcional
      return !P.ultimosVotos(vs).some((v) => String(v.porId) === String(req.user.id));
    });
    if (semMeuVoto.length) return res.status(409).json({ error: `Faltam ${semMeuVoto.length} pagamento(s) sem o seu voto. Aprove ou adie cada um (adiar pede o motivo).`, codigo: 'FALTAM_VOTOS', faltam: semMeuVoto.map((i) => i.ID) });
    const sp = await saldoProjetadoDoVotante(c, req.user.id);
    const negativo = sp.projetadoCentavos != null && sp.projetadoCentavos < 0;
    const ciente = !!(req.body && req.body.cienteSaldoNegativo === true);
    if (negativo && !ciente) return res.status(409).json({ error: 'Com o que você aprovou, o saldo projetado fica negativo. Para concluir, declare que está ciente.', codigo: 'SALDO_NEGATIVO', saldoCentavos: sp.saldoCentavos, aprovadoCentavos: sp.aprovadoCentavos, projetadoCentavos: sp.projetadoCentavos });
    concluidos.push({ porId: String(req.user.id), por: nome(req), em: agoraISO(), saldoCentavos: sp.saldoCentavos, aprovadoCentavos: sp.aprovadoCentavos, projetadoCentavos: sp.projetadoCentavos, saldoLidoEm: sp.saldoLidoEm, cienteSaldoNegativo: negativo && ciente });
    const todos = ids.every((id) => concluidos.some((x) => String(x.porId) === id));
    await db.updateRowById('Pagamentos_Listas', 'ID', c.lista.ID, { ...c.lista, Concluidos: JSON.stringify(concluidos), ...(todos ? { Fechada_Por: nome(req), Fechada_Em: agoraISO() } : {}) });
    registrarAuditoria({ tabela: 'Pagamentos_Listas', acao: 'CONCLUSAO_DO_APROVADOR', idRegistro: c.lista.ID, nomeRegistro: `Lista ${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}`, dadosDepois: { todosConcluiram: todos, saldoCentavos: sp.saldoCentavos, aprovadoCentavos: sp.aprovadoCentavos, projetadoCentavos: sp.projetadoCentavos, cienteSaldoNegativo: negativo && ciente }, usuario: req.user });
    if (todos) await avisarLista(c.lista.ID, { tipo: 'PAGAMENTOS_VALIDACAO', mensagem: `Lista de pagamentos (${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}) decidida pelos aprovadores: aguarda a sua validação (Diretor Administrativo).`, nivel: 'info', setorDestino: ['Diretoria'], usuariosDestino: c.lista.Ciente_Por_ID ? [c.lista.Ciente_Por_ID] : AV.quemDaCiencia(await db.readSheet('USER').catch(() => [])) });
    res.json({ ok: true, todosConcluiram: todos });
  } catch (err) { next(err); }
});

// POST /api/pagamentos/listas/:id/encaminhar: quem deu a ciência valida e ENCAMINHA ao Financeiro o que foi aprovado (o resto fica adiado)
router.post('/listas/:id/encaminhar', async (req, res, next) => {
  try {
    const c = await listaParaUsuario(req, res, true); if (!c) return;
    if (!c.p.daCiencia) return res.status(403).json({ error: 'Só um diretor com a permissão de encaminhar valida a lista.' });
    if (P.statusLista(c.lista) !== P.STATUS.VALIDACAO) return res.status(409).json({ error: 'Esta lista não está aguardando a sua validação.' });
    const { ids, necessarios } = aprovadoresDaLista(c.lista, []);
    for (const i of c.itens) {
      const s = P.situacaoItem(votosDoItem(c.votos, i.ID), necessarios, ids);
      await db.updateRowById('Pagamentos_Itens', 'ID', i.ID, { ...i, Situacao_Final: s === 'Pendente' ? 'Adiado' : s });
    }
    await db.updateRowById('Pagamentos_Listas', 'ID', c.lista.ID, { ...c.lista, Encaminhada_Por: nome(req), Encaminhada_Em: agoraISO() });
    registrarAuditoria({ tabela: 'Pagamentos_Listas', acao: 'ENCAMINHADA_AO_FINANCEIRO', idRegistro: c.lista.ID, nomeRegistro: `Lista ${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}`, usuario: req.user });
    await avisarLista(c.lista.ID, { tipo: 'PAGAMENTOS_ENCAMINHADA', mensagem: `Lista de pagamentos (${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}) aprovada e encaminhada ao Financeiro pelo Diretor Administrativo. Veja em "Pagamentos da semana" o que pagar e dê baixa no OPP.`, nivel: 'info', setorDestino: ['Financeiro'] });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// POST /api/pagamentos/listas/:id/devolver { justificativa, itens: [{ idItem, texto }] }: pedido de reavaliação. A lista volta para a decisão dos aprovadores.
router.post('/listas/:id/devolver', async (req, res, next) => {
  try {
    const c = await listaParaUsuario(req, res, true); if (!c) return;
    if (!c.p.daCiencia) return res.status(403).json({ error: 'Só um diretor com a permissão de encaminhar devolve a lista.' });
    if (P.statusLista(c.lista) !== P.STATUS.VALIDACAO) return res.status(409).json({ error: 'Esta lista não está aguardando a sua validação.' });
    const { justificativa, itens } = req.body || {};
    if (String(justificativa || '').trim().length < 20) return res.status(400).json({ error: 'Explique o pedido de reavaliação (mínimo 20 caracteres).' });
    const validos = new Set(c.itens.map((i) => String(i.ID)));
    const porItem = (Array.isArray(itens) ? itens : []).filter((x) => x && validos.has(String(x.idItem)) && String(x.texto || '').trim()).map((x) => ({ idItem: String(x.idItem), texto: String(x.texto).trim().slice(0, 300) }));
    const devolucoes = json(c.lista.Devolucoes, []);
    devolucoes.push({ por: nome(req), em: agoraISO(), justificativa: String(justificativa).trim().slice(0, 500), itens: porItem });
    // volta para a decisão: os dois aprovadores concluem de novo (os votos já dados continuam e podem ser mudados)
    await db.updateRowById('Pagamentos_Listas', 'ID', c.lista.ID, { ...c.lista, Devolucoes: JSON.stringify(devolucoes), Concluidos: '[]', Fechada_Por: '', Fechada_Em: '' });
    registrarAuditoria({ tabela: 'Pagamentos_Listas', acao: 'DEVOLVIDA_PARA_REAVALIACAO', idRegistro: c.lista.ID, nomeRegistro: `Lista ${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}`, dadosDepois: { itensComRessalva: porItem.length, devolucoes: devolucoes.length }, usuario: req.user });
    await avisarLista(c.lista.ID, { tipo: 'PAGAMENTOS_REAVALIACAO', mensagem: `O Diretor Administrativo devolveu a lista de pagamentos (${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}) pedindo a sua reavaliação: ${String(justificativa).trim().slice(0, 160)}`, nivel: 'warning', setorDestino: ['Diretoria'], usuariosDestino: AV.aprovadores(await db.readSheet('USER').catch(() => [])) });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// POST /api/pagamentos/listas/:id/devolver-ajuste { motivo, itens: [{ idItem, texto }] }: quem dá a ciência (Paulo) devolve a lista a quem a criou, ANTES de passar à Diretoria.
// A lista fica com quem criou (status "Devolvida para ajuste") até ser reenviada; nenhum aprovador a vê nesse intervalo.
router.post('/listas/:id/devolver-ajuste', async (req, res, next) => {
  try {
    const c = await listaParaUsuario(req, res, true); if (!c) return;
    if (!c.p.daCiencia) return res.status(403).json({ error: 'Só um diretor com a permissão de encaminhar devolve a lista para ajuste.' });
    if (P.statusLista(c.lista) !== P.STATUS.CIENCIA) return res.status(409).json({ error: 'Só uma lista que aguarda a ciência pode ser devolvida para ajuste.' });
    const { motivo, itens } = req.body || {};
    if (String(motivo || '').trim().length < 10) return res.status(400).json({ error: 'Explique o que o Financeiro deve ajustar (mínimo 10 caracteres).' });
    const validos = new Set(c.itens.map((i) => String(i.ID)));
    const porItem = (Array.isArray(itens) ? itens : []).filter((x) => x && validos.has(String(x.idItem)) && String(x.texto || '').trim()).map((x) => ({ idItem: String(x.idItem), texto: String(x.texto).trim().slice(0, 300) }));
    const ajustes = P.ajustesDe(c.lista);
    ajustes.push({ por: nome(req), porId: String(req.user.id), em: agoraISO(), motivo: String(motivo).trim().slice(0, 500), itens: porItem });
    await db.updateRowById('Pagamentos_Listas', 'ID', c.lista.ID, { ...c.lista, Ajustes: JSON.stringify(ajustes) });
    registrarAuditoria({ tabela: 'Pagamentos_Listas', acao: 'DEVOLVIDA_PARA_AJUSTE', idRegistro: c.lista.ID, nomeRegistro: `Lista ${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}`, dadosDepois: { itensComPedido: porItem.length, pedidos: ajustes.length }, usuario: req.user });
    {
      const criador = await db.findOne('USER', (x) => String(x.ID) === String(c.lista.Criada_Por_ID)).catch(() => null);
      await avisarLista(c.lista.ID, { tipo: 'PAGAMENTOS_AJUSTE', mensagem: `O Diretor Administrativo devolveu a lista de pagamentos (${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}) para ajuste: ${String(motivo).trim().slice(0, 160)}`, nivel: 'warning', setorDestino: [(criador && criador.Perfil) || 'Financeiro'], usuariosDestino: c.lista.Criada_Por_ID ? [c.lista.Criada_Por_ID] : [] });
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});

/** Títulos em aberto no OPP (período da lista e atrasados) que ainda não estão na lista. Leitura nova do OPP. */
async function novosDoOpp(lista, itens) {
  limparCache();
  const hoje = hojeFortaleza();
  const titulos = await carregarTitulos(opp, hoje);
  const pagar = R.montarPagar(titulos.pagar, { hoje, de: lista.Periodo_De, ate: lista.Periodo_Ate, ignorarFornecedores: ignorarFornecedores() });
  const naLista = new Set(itens.map((i) => String(i.ID_Titulo)));
  const emAut = await titulosEmAutorizacao();
  const projetos = await lerProjetos();
  const novos = [...pagar.noPeriodo, ...pagar.atrasadas].filter((x) => !naLista.has(String(x.id))).map((x) => ({ ...x, ...classificacaoDoTitulo(x, projetos), emAutorizacao: emAut.has(String(x.id)) }));
  return { novos, truncado: !!titulos.truncado, lidoEm: titulos.lidoEm };
}

// GET /api/pagamentos/listas/:id/novos: com a lista devolvida para ajuste, quem a criou vê o que entrou no OPP depois dela (releitura do OPP)
router.get('/listas/:id/novos', async (req, res, next) => {
  try {
    const c = await listaParaUsuario(req, res, true); if (!c) return;
    if (!c.p.encaminha || String(c.lista.Criada_Por_ID) !== String(req.user.id)) return res.status(403).json({ error: 'Só quem criou a lista vê os títulos novos.' });
    if (P.statusLista(c.lista) !== P.STATUS.AJUSTE) return res.status(409).json({ error: 'Esta lista não está devolvida para ajuste.' });
    const { novos, truncado, lidoEm } = await novosDoOpp(c.lista, c.itens);
    const avisos = P.avisosDosTitulos(novos.map((n) => String(n.id)), await historicoEncaminhadas());
    res.set('Cache-Control', 'no-store');
    res.json({ lidoEm, truncado, novos: novos.slice(0, 400).map((n) => ({ id: String(n.id), fornecedor: n.parte, descricao: [n.descricao, n.observacao].filter(Boolean).join(' · '), vencimento: n.vencimento, valorCentavos: n.aberto, diasAtraso: n.diasAtraso || 0, categoria: n.categoria, centroCusto: n.centroCusto, cliente: n.cliente, setor: n.setor, emAutorizacao: n.emAutorizacao, aviso: avisos[String(n.id)] ? avisos[String(n.id)].texto : '' })) });
  } catch (err) { next(err); }
});

// POST /api/pagamentos/listas/:id/observacoes { itens: [idItem], texto }: quem dá a ciência escreve uma explicação por título (ou o mesmo texto em vários). Texto vazio apaga.
router.post('/listas/:id/observacoes', async (req, res, next) => {
  try {
    const c = await listaParaUsuario(req, res, true); if (!c) return;
    if (!c.p.daCiencia) return res.status(403).json({ error: 'Só um diretor com a permissão de encaminhar escreve as observações da ciência.' });
    if (P.statusLista(c.lista) !== P.STATUS.CIENCIA) return res.status(409).json({ error: 'As observações só se escrevem enquanto a lista aguarda a ciência.' });
    const { itens, texto } = req.body || {};
    const ids = Array.isArray(itens) ? [...new Set(itens.map(String))] : [];
    if (ids.length === 0 || ids.length > 300) return res.status(400).json({ error: 'Marque de 1 a 300 itens.' });
    const porId = new Map(c.itens.map((i) => [String(i.ID), i]));
    if (ids.some((id) => !porId.has(id))) return res.status(400).json({ error: 'Itens inválidos.' });
    const limpo = String(texto || '').trim().slice(0, 400);
    const agora = agoraISO();
    for (const id of ids) await db.updateRowById('Pagamentos_Itens', 'ID', id, { ...porId.get(id), Obs_Ciencia: limpo, Obs_Por: limpo ? nome(req) : '', Obs_Em: limpo ? agora : '' });
    limpaCache(TABELAS_PAGAMENTOS);
    registrarAuditoria({ tabela: 'Pagamentos_Listas', acao: limpo ? 'OBSERVACAO_DE_CIENCIA' : 'OBSERVACAO_APAGADA', idRegistro: c.lista.ID, nomeRegistro: `Lista ${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}`, dadosDepois: { itens: ids.length }, usuario: req.user }); // sem o texto
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// POST /api/pagamentos/listas/:id/ajustar { incluir: [idItem], retirar: [idItem] }: quem criou a lista (e só ela) muda o que é encaminhado enquanto a lista está devolvida para ajuste.
// Mexe só entre os itens que a lista já trouxe (o período e o atrasado lidos na criação); título fora disso exige cancelar e criar outra lista.
router.post('/listas/:id/ajustar', serializar((req) => `pagamentos-ajuste-${req.params.id}`), async (req, res, next) => {
  try {
    const c = await listaParaUsuario(req, res, true); if (!c) return;
    if (!c.p.encaminha || String(c.lista.Criada_Por_ID) !== String(req.user.id)) return res.status(403).json({ error: 'Só quem criou a lista ajusta.' });
    if (P.statusLista(c.lista) !== P.STATUS.AJUSTE) return res.status(409).json({ error: 'Esta lista não está devolvida para ajuste.' });
    const { incluir, retirar, incluirNovos, confirmaReaparecidos } = req.body || {};
    const lis = (v) => (Array.isArray(v) ? v.map(String) : []);
    const inc = new Set(lis(incluir)); const ret = new Set(lis(retirar)); const novosIds = new Set(lis(incluirNovos));
    const porId = new Map(c.itens.map((i) => [String(i.ID), i]));
    if ([...inc, ...ret].some((id) => !porId.has(id)) || [...inc].some((id) => ret.has(id))) return res.status(400).json({ error: 'Itens inválidos para o ajuste.' });
    if (inc.size + ret.size + novosIds.size === 0) return res.status(400).json({ error: 'Marque o que incluir ou retirar.' });
    if (novosIds.size > 100) return res.status(400).json({ error: 'Inclua no máximo 100 títulos novos por vez.' });
    if (inc.size) {
      const emAut = await titulosEmAutorizacao();
      const dup = [...inc].filter((id) => emAut.has(String(porId.get(id).ID_Titulo)));
      if (dup.length) return res.status(409).json({ error: 'Há pagamento a incluir que já tem uma autorização excepcional em andamento. Não inclua na lista: seria pago duas vezes.', codigo: 'EM_AUTORIZACAO', ids: dup });
    }
    // Novos títulos do OPP (lançados depois da lista): releitura do OPP na hora; só entra o que continua em aberto e não está na lista nem em autorização.
    let novosItens = [];
    if (novosIds.size) {
      const { novos, truncado } = await novosDoOpp(c.lista, c.itens);
      if (truncado) return res.status(409).json({ error: 'A leitura do OPP chegou ao limite de registros e pode estar incompleta. Não é seguro incluir agora; avise o desenvolvimento.' });
      const disponiveis = new Map(novos.map((n) => [String(n.id), n]));
      const invalidos = [...novosIds].filter((id) => !disponiveis.has(id));
      if (invalidos.length) return res.status(409).json({ error: 'Algum título novo já não está disponível (foi pago, incluído ou mudou de data no OPP). Atualize e escolha de novo.', codigo: 'NOVO_INDISPONIVEL', ids: invalidos });
      const emAutNovos = [...novosIds].filter((id) => disponiveis.get(id).emAutorizacao);
      if (emAutNovos.length) return res.status(409).json({ error: 'Há título novo que já tem uma autorização excepcional em andamento. Não inclua na lista: seria pago duas vezes.', codigo: 'EM_AUTORIZACAO', ids: emAutNovos });
      novosItens = [...novosIds].map((id) => disponiveis.get(id));
      // título aprovado numa lista anterior que segue aberto no OPP (baixa pendente?): exige confirmação, como na criação da lista
      const avisosConf = P.avisosDosTitulos(novosItens.map((n) => String(n.id)), await historicoEncaminhadas());
      const reap = novosItens.filter((n) => avisosConf[String(n.id)] && avisosConf[String(n.id)].tipo === 'REAPARECE_APROVADO');
      if (reap.length && confirmaReaparecidos !== true) return res.status(409).json({ error: 'Há título que já foi autorizado numa lista anterior e continua em aberto no OPP. Confirme com o Financeiro se a baixa ficou pendente antes de incluir.', codigo: 'REAPARECE', itens: reap.map((n) => ({ idTitulo: String(n.id), fornecedor: n.parte, valorCentavos: n.aberto })) });
    }
    for (const id of inc) await db.updateRowById('Pagamentos_Itens', 'ID', id, { ...porId.get(id), Encaminhado: 'Sim' });
    for (const id of ret) await db.updateRowById('Pagamentos_Itens', 'ID', id, { ...porId.get(id), Encaminhado: 'Nao' });
    if (novosItens.length) {
      const projetos = await lerProjetos();
      const avisosNovos = P.avisosDosTitulos(novosItens.map((n) => String(n.id)), await historicoEncaminhadas());
      for (const n of novosItens) {
        await db.insertRow('Pagamentos_Itens', linhaDoItem(c.lista.ID, { idTitulo: String(n.id), fornecedor: n.parte, descricao: [n.descricao, n.observacao].filter(Boolean).join(' · '), vencimento: n.vencimento, valorCentavos: n.aberto, diasAtraso: n.diasAtraso || 0, encaminhado: true, categoria: n.categoria, centros: n.centros }, avisosNovos[String(n.id)], projetos));
      }
    }
    limpaCache(TABELAS_PAGAMENTOS);
    registrarAuditoria({ tabela: 'Pagamentos_Listas', acao: 'AJUSTE_DE_ITENS', idRegistro: c.lista.ID, nomeRegistro: `Lista ${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}`, dadosDepois: { incluidos: inc.size, retirados: ret.size, novosDoOpp: novosIds.size }, usuario: req.user });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// POST /api/pagamentos/listas/:id/reenviar: quem criou devolve a lista ajustada ao Paulo (volta a "Aguardando ciência"). Relê o OPP: título pago nesse meio tempo trava o reenvio.
router.post('/listas/:id/reenviar', serializar((req) => `pagamentos-ajuste-${req.params.id}`), async (req, res, next) => {
  try {
    const c = await listaParaUsuario(req, res, true); if (!c) return;
    if (!c.p.encaminha || String(c.lista.Criada_Por_ID) !== String(req.user.id)) return res.status(403).json({ error: 'Só quem criou a lista a reenvia.' });
    if (P.statusLista(c.lista) !== P.STATUS.AJUSTE) return res.status(409).json({ error: 'Esta lista não está devolvida para ajuste.' });
    const marcados = c.itens.filter((i) => i.Encaminhado === 'Sim');
    if (marcados.length === 0) return res.status(409).json({ error: 'Deixe ao menos um pagamento encaminhado antes de reenviar.' });
    const emAutRe = await titulosEmAutorizacao();
    const dupRe = marcados.filter((i) => emAutRe.has(String(i.ID_Titulo)));
    if (dupRe.length) return res.status(409).json({ error: 'Há pagamento encaminhado que já tem uma autorização excepcional em andamento. Retire-o da lista antes de reenviar: seria pago duas vezes.', codigo: 'EM_AUTORIZACAO', ids: dupRe.map((i) => String(i.ID)) });
    limparCache();
    const titulos = await carregarTitulos(opp, hojeFortaleza());
    if (titulos.truncado) return res.status(409).json({ error: 'A leitura do OPP chegou ao limite de registros e pode estar incompleta. Não é seguro reenviar agora; avise o desenvolvimento.' });
    const abertos = new Map(R.emAberto(titulos.pagar).map((t) => [String(t.id), t]));
    const fora = marcados.filter((i) => !abertos.has(String(i.ID_Titulo)));
    if (fora.length) return res.status(409).json({ error: 'Alguns pagamentos encaminhados já não estão em aberto no OPP (pagos, estornados, excluídos ou com outra data). Retire-os e reenvie.', codigo: 'FORA_DO_OPP', ids: fora.map((i) => String(i.ID)) });
    // a leitura do OPP leva segundos: relê a lista antes de gravar para não desfazer um cancelamento feito nesse intervalo
    const atual = await carregarLista(c.lista.ID, true);
    if (!atual || P.statusLista(atual.lista) !== P.STATUS.AJUSTE) return res.status(409).json({ error: 'A lista mudou enquanto o OPP era lido (foi cancelada ou já reenviada). Abra-a de novo.' });
    const ajustes = P.ajustesDe(atual.lista);
    ajustes[ajustes.length - 1] = { ...ajustes[ajustes.length - 1], reenviadoEm: agoraISO(), reenviadoPor: nome(req) };
    await db.updateRowById('Pagamentos_Listas', 'ID', c.lista.ID, { ...atual.lista, Ajustes: JSON.stringify(ajustes), Opp_Lido_Em: titulos.lidoEm });
    registrarAuditoria({ tabela: 'Pagamentos_Listas', acao: 'REENVIADA_APOS_AJUSTE', idRegistro: c.lista.ID, nomeRegistro: `Lista ${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}`, dadosDepois: { encaminhados: marcados.length }, usuario: req.user });
    await avisarLista(c.lista.ID, { tipo: 'PAGAMENTOS_CIENCIA', mensagem: `Lista de pagamentos (${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}) voltou ajustada e aguarda a sua ciência (Diretor Administrativo).`, nivel: 'info', setorDestino: ['Diretoria'], usuariosDestino: AV.quemDaCiencia(await db.readSheet('USER').catch(() => [])) });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// POST /api/pagamentos/listas/:id/cancelar { motivo }: quem criou a lista ou quem tem a permissão de encaminhar cancela uma lista aberta (libera outra)
router.post('/listas/:id/cancelar', async (req, res, next) => {
  try {
    const c = await listaParaUsuario(req, res, true); if (!c) return;
    const podeCancelar = c.p.daCiencia || (c.p.encaminha && String(c.lista.Criada_Por_ID) === String(req.user.id));
    if (!podeCancelar) return res.status(403).json({ error: 'Só quem criou a lista ou um diretor com a permissão de encaminhar a cancela.' });
    if (!P.listaAberta(c.lista)) return res.status(409).json({ error: 'Esta lista já foi encaminhada ou cancelada.' });
    const { motivo } = req.body || {};
    if (String(motivo || '').trim().length < 10) return res.status(400).json({ error: 'Explique por que cancela a lista (mínimo 10 caracteres).' });
    await db.updateRowById('Pagamentos_Listas', 'ID', c.lista.ID, { ...c.lista, Cancelada_Por: nome(req), Cancelada_Em: agoraISO(), Cancelada_Motivo: String(motivo).trim().slice(0, 300) });
    await avisarLista(c.lista.ID, null); // lista cancelada: os avisos dela não esperam mais ninguém
    registrarAuditoria({ tabela: 'Pagamentos_Listas', acao: 'CANCELAMENTO', idRegistro: c.lista.ID, nomeRegistro: `Lista ${c.lista.Periodo_De} a ${c.lista.Periodo_Ate}`, usuario: req.user });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
