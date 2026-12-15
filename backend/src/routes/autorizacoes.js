const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const opp = require('../services/oppService');
const { authMiddleware } = require('../middleware/auth');
const { registrarAuditoria } = require('../middleware/audit');
const { createAlert, encerrarAvisos } = require('../services/alertService');
const AV = require('../utils/avisosPagamentos');
// Avisos da excepcional (Beto, 14/12/2026): cada etapa encerra o aviso anterior e avisa só quem tem de agir; quem pediu recebe a decisão.
// Sem pessoa marcada, o aviso de etapa cai no perfil; os de cortesia (soPessoas) só vão se houver a quem.
async function avisarAut(id, ...avisos) {
  try { await encerrarAvisos('aut:' + id); } catch { /* não encerrar o anterior não impede o novo */ }
  try { for (const { soPessoas, ...a } of avisos.filter(Boolean)) { if (soPessoas && !(a.usuariosDestino || []).length) continue; await createAlert({ ...a, referencia: 'aut:' + id }); } } catch { /* cortesia: o registro já está gravado */ }
}
const { carregarTitulos, hojeFortaleza, ignorarFornecedores } = require('../services/reuniaoDiretoriaService');
const R = require('../utils/reuniaoDiretoria');
const P = require('../utils/pagamentos');
const A = require('../utils/autorizacoes');
const { gerarPdfAutorizacao } = require('../utils/pdfAutorizacao');
const { serializar } = require('../utils/trava');

// Autorização de pagamento avulsa (excepcional), Beto, 02/12/2026. Regras em utils/autorizacoes.js.
// Só se pede quando NÃO há lista aberta. Uma autorização é de UM título. Perfil e marcas vêm do cadastro no banco, nunca da tela.
const router = express.Router();
router.use(authMiddleware);

const json = (txt, padrao) => { try { return txt ? JSON.parse(txt) : padrao; } catch { return padrao; } };
const nome = (req) => req.user.nome || req.user.email || '';
const agoraISO = () => new Date().toISOString();
const reais = (c) => (Number(c) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
const TABELA = 'Pagamentos_Autorizacoes';
const TABELAS = [TABELA, 'Pagamentos_Listas'];
function limpaCache() { if (typeof db.invalidarCache === 'function') for (const t of TABELAS) db.invalidarCache(t); }

async function eu(req) {
  const u = await db.findOne('USER', (x) => String(x.ID) === String(req.user.id));
  const ativo = !!u && String(u.Ativo).toLowerCase() !== 'false';
  return { usuario: u, perfil: ativo ? u.Perfil : '', encaminha: P.podeEncaminhar(u, req.user), aprova: P.ehAprovador(u, req.user), daCiencia: P.podeDarCiencia(u, req.user) };
}

async function aprovadoresAtivos() {
  return (await db.readSheet('USER')).filter((u) => u.Perfil === 'Diretoria' && P.flagLigada(u.Aprova_Pagamentos) && String(u.Ativo).toLowerCase() !== 'false');
}
const msgMin = (n) => `É preciso ter a marca de aprovador ligada em pelo menos dois diretores ativos antes de dar a ciência. Hoje há ${n} com a marca ligada. Peça a outro diretor para ligar a marca em Configurações (ninguém liga a própria).`;

async function carregar(id, fresco) {
  if (fresco) limpaCache();
  return (await db.readSheet(TABELA)).find((a) => String(a.ID) === String(id)) || null;
}

function limpaCacheListas() { if (typeof db.invalidarCache === 'function') for (const tb of ['Pagamentos_Listas', 'Pagamentos_Itens']) db.invalidarCache(tb); }
async function listaAberta() {
  return (await db.readSheet('Pagamentos_Listas')).find((l) => P.listaAberta(l)) || null;
}

/** Título em aberto no OPP, lido sem cache. Devolve { titulo, truncado, lidoEm }. */
async function lerTituloNoOpp(idTitulo, comCache = false) {
  const hoje = hojeFortaleza();
  const t = await carregarTitulos(opp, hoje, !comCache);
  const ign = ignorarFornecedores();
  const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const abertos = R.emAberto(t.pagar).filter((x) => !ign.some((i) => semAcento(`${x.parte} ${x.descricao}`).includes(semAcento(i))));
  return { titulos: abertos, titulo: abertos.find((x) => String(x.id) === String(idTitulo)) || null, truncado: !!t.truncado, lidoEm: t.lidoEm, hoje };
}

function resumo(a) {
  return {
    id: a.ID, numero: A.numeroDoDocumento(a), status: A.statusAutorizacao(a), fornecedor: a.Fornecedor, descricao: a.Descricao, vencimento: a.Vencimento,
    valorCentavos: Number(a.Valor_Centavos) || 0, solicitadaPor: a.Solicitada_Por_Nome, solicitadaEm: a.Solicitada_Em, decisao: a.Decisao || '',
  };
}

function detalhar(a, req, extra = {}) {
  const status = A.statusAutorizacao(a);
  return {
    ...resumo(a), idTitulo: a.ID_Titulo, motivoPedido: a.Motivo_Pedido, motivoCategoria: a.Motivo_Categoria || '', listaNoPedido: a.Lista_No_Pedido || '', solicitadaPorId: a.Solicitada_Por_ID,
    cientePor: a.Ciente_Por || '', cienteEm: a.Ciente_Em || '', cientePorId: a.Ciente_Por_ID || '',
    decididaPor: a.Decidida_Por || '', decididaEm: a.Decidida_Em || '', decisaoMotivo: a.Decisao_Motivo || '',
    devolucoes: json(a.Devolucoes, []), encaminhadaPor: a.Encaminhada_Por || '', encaminhadaEm: a.Encaminhada_Em || '',
    encerradaPor: a.Encerrada_Por || '', encerradaEm: a.Encerrada_Em || '',
    canceladaPor: a.Cancelada_Por || '', canceladaEm: a.Cancelada_Em || '', canceladaMotivo: a.Cancelada_Motivo || '',
    aviso: a.Aviso || '', avisoTipo: a.Aviso_Tipo || '', oppLidoEm: a.Opp_Lido_Em || '',
    codigo: status === A.STATUS.ENCAMINHADA ? (a.Codigo_Autenticidade || '') : '',
    meuId: String(req.user.id), ...extra,
  };
}

async function paraUsuario(req, res, fresco) {
  const a = await carregar(req.params.id, fresco);
  const p = await eu(req);
  if (!a || !A.visivelPara(a, { perfil: p.perfil, encaminhador: p.encaminha, idUsuario: req.user.id })) { res.status(404).json({ error: 'Autorização não encontrada.' }); return null; }
  return { a, p };
}

// GET /api/autorizacoes/candidatos: títulos em aberto no OPP para quem solicita escolher (só quem tem a marca de encaminhar)
router.get('/candidatos', async (req, res, next) => {
  try {
    const p = await eu(req);
    if (!p.encaminha) return res.status(403).json({ error: 'Você não tem a permissão de encaminhar pagamentos.' });
    const l = await lerTituloNoOpp('');
    const emCurso = new Set((await db.readSheet(TABELA)).filter(A.emAndamento).map((a) => String(a.ID_Titulo)));
    const aberta = await listaAberta();
    res.set('Cache-Control', 'no-store');
    res.json({
      hoje: l.hoje, lidoEm: l.lidoEm, truncado: l.truncado, motivos: A.MOTIVOS, regraLivre: P.autorizacaoLiberadaComLista({}, l.hoje),
      listaAberta: aberta ? { id: aberta.ID, criadaPor: aberta.Criada_Por_Nome, status: P.statusLista(aberta), liberada: P.autorizacaoLiberadaComLista(aberta, l.hoje) } : null,
      titulos: l.titulos.map((t) => ({ id: String(t.id), fornecedor: t.parte, descricao: [t.descricao, t.observacao].filter(Boolean).join(' · '), vencimento: t.vencimento, valorCentavos: t.aberto, emAutorizacao: emCurso.has(String(t.id)) }))
        .sort((x, y) => x.vencimento.localeCompare(y.vencimento) || x.fornecedor.localeCompare(y.fornecedor)).slice(0, 600),
    });
  } catch (err) { next(err); }
});

// POST /api/autorizacoes { idTitulo, motivo, confirmaReaparecido }
router.post('/', serializar(() => 'pagamentos-criar'), async (req, res, next) => {
  try {
    const p = await eu(req);
    if (!p.encaminha) return res.status(403).json({ error: 'Você não tem a permissão de encaminhar pagamentos.' });
    const { idTitulo, motivo, confirmaReaparecido, categoriaMotivo } = req.body || {};
    if (!idTitulo) return res.status(400).json({ error: 'Escolha o pagamento.' });
    if (!A.MOTIVOS.includes(categoriaMotivo)) return res.status(400).json({ error: 'Escolha na lista a categoria do motivo.' });
    if (String(motivo || '').trim().length < 10) return res.status(400).json({ error: 'Complete com o texto livre explicando exatamente o motivo (mínimo 10 caracteres).' });
    limpaCache();
    const aberta = await listaAberta();
    if (aberta && !P.autorizacaoLiberadaComLista(aberta, hojeFortaleza())) return res.status(409).json({ error: `Há uma lista aberta (criada por ${aberta.Criada_Por_Nome}, ${P.statusLista(aberta)}). A autorização excepcional só vale fora de lista aberta: conclua ou cancele a lista antes.`, codigo: 'LISTA_ABERTA', idListaAberta: aberta.ID });
    if (aberta) {
      // lista devolvida para ajuste: o mesmo título não pode estar na lista (encaminhado) e numa autorização ao mesmo tempo (pagamento em duplicidade)
      limpaCacheListas();
      const naLista = (await db.readSheet('Pagamentos_Itens')).some((i) => String(i.ID_Lista) === String(aberta.ID) && String(i.ID_Titulo) === String(idTitulo) && i.Encaminhado === 'Sim');
      if (naLista) return res.status(409).json({ error: 'Este pagamento está encaminhado na lista devolvida para ajuste. Retire-o da lista antes de pedir a autorização excepcional.', codigo: 'NA_LISTA' });
    }
    const todas = await db.readSheet(TABELA);
    if (todas.some((a) => A.emAndamento(a) && String(a.ID_Titulo) === String(idTitulo))) return res.status(409).json({ error: 'Este pagamento já tem uma autorização em andamento.', codigo: 'EM_ANDAMENTO' });
    const l = await lerTituloNoOpp(idTitulo);
    if (l.truncado) return res.status(409).json({ error: 'A leitura do OPP chegou ao limite de registros e pode estar incompleta. Não é seguro autorizar agora; avise o desenvolvimento.' });
    if (!l.titulo) return res.status(409).json({ error: 'Este pagamento já não está em aberto no OPP (foi pago, estornado, excluído ou não existe). Atualize e escolha de novo.' });
    // Título que já foi autorizado e continua em aberto: baixa esquecida ou pagamento em duplicidade
    const antes = todas.filter((a) => a.Encaminhada_Em && !a.Cancelada_Em && String(a.ID_Titulo) === String(idTitulo)).map((a) => a.Encaminhada_Em);
    // ... e o que foi aprovado numa lista semanal encaminhada
    const listasEnc = (await db.readSheet('Pagamentos_Listas')).filter((l) => l.Encaminhada_Em && !l.Cancelada_Em);
    for (const it of await db.readSheet('Pagamentos_Itens')) {
      if (String(it.ID_Titulo) === String(idTitulo) && it.Situacao_Final === 'Aprovado') { const l = listasEnc.find((x) => String(x.ID) === String(it.ID_Lista)); if (l) antes.push(l.Encaminhada_Em); }
    }
    let aviso = ''; let avisoTipo = '';
    if (antes.length) {
      aviso = `JÁ AUTORIZADO em ${antes.map((d) => String(d).slice(0, 10).split('-').reverse().join('/')).join(', ')} e continua em aberto no OPP: a baixa ficou pendente? Confira antes de pagar de novo.`;
      avisoTipo = 'REAPARECE_APROVADO';
      if (confirmaReaparecido !== true) return res.status(409).json({ error: aviso, codigo: 'REAPARECE', aviso });
    }
    const agora = agoraISO();
    const diretoriaCiente = p.daCiencia; // quem pode dar a ciência e solicita, dá a ciência no mesmo ato (como na lista)
    let retrato = {};
    if (diretoriaCiente) {
      const ap = await aprovadoresAtivos();
      if (ap.length < 2) return res.status(409).json({ error: msgMin(ap.length) });
      retrato = { Aprovadores_IDs: JSON.stringify(ap.map((u) => String(u.ID))) };
    }
    const t = l.titulo;
    const nova = {
      ID: uuidv4(), ID_Titulo: String(t.id), Fornecedor: t.parte, Descricao: [t.descricao, t.observacao].filter(Boolean).join(' · '), Vencimento: t.vencimento,
      Valor_Centavos: String(t.aberto), Motivo_Pedido: String(motivo).trim().slice(0, 400), Motivo_Categoria: categoriaMotivo, Lista_No_Pedido: aberta ? P.statusLista(aberta) : '',
      Solicitada_Por_ID: String(req.user.id), Solicitada_Por_Nome: nome(req), Solicitada_Em: agora,
      Ciente_Por: diretoriaCiente ? nome(req) : '', Ciente_Por_ID: diretoriaCiente ? String(req.user.id) : '', Ciente_Em: diretoriaCiente ? agora : '',
      Aprovadores_IDs: '', Decisao: '', Decidida_Por_ID: '', Decidida_Por: '', Decidida_Em: '', Decisao_Motivo: '', Devolucoes: '[]',
      Encaminhada_Por: '', Encaminhada_Em: '', Encerrada_Por: '', Encerrada_Em: '', Cancelada_Por: '', Cancelada_Em: '', Cancelada_Motivo: '',
      Opp_Lido_Em: l.lidoEm, Aviso: aviso, Aviso_Tipo: avisoTipo, Codigo_Autenticidade: '', ...retrato,
    };
    // segunda checagem, logo antes de gravar: a leitura do OPP levou segundos e uma lista pode ter sido aberta nesse intervalo
    limpaCache();
    const abertaAgora = await listaAberta();
    if (abertaAgora && !P.autorizacaoLiberadaComLista(abertaAgora, hojeFortaleza())) return res.status(409).json({ error: 'Uma lista foi aberta agora há pouco. A autorização excepcional só vale fora de lista aberta.', codigo: 'LISTA_ABERTA', idListaAberta: abertaAgora.ID });
    await db.insertRow(TABELA, nova);
    registrarAuditoria({ tabela: TABELA, acao: 'SOLICITACAO', idRegistro: nova.ID, nomeRegistro: `Autorização ${A.numeroDoDocumento(nova)}`, dadosDepois: { cienciaAutomatica: diretoriaCiente, reaparecido: !!avisoTipo }, usuario: req.user }); // sem fornecedor, valor nem motivo
    {
      const usuariosAv = await db.readSheet('USER').catch(() => []);
      const cargoQuemPediu = AV.cargoDe(usuariosAv, req.user.id);
      await avisarAut(nova.ID, diretoriaCiente
        ? { tipo: 'AUTORIZACAO_DECISAO', mensagem: `Autorização excepcional de pagamento a ${nova.Fornecedor} (R$ ${reais(nova.Valor_Centavos)}), pedida pelo ${cargoQuemPediu}, aguarda a sua aprovação.`, nivel: 'warning', setorDestino: ['Diretoria'], usuariosDestino: AV.aprovadores(usuariosAv, [req.user.id]) }
        : { tipo: 'AUTORIZACAO_CIENCIA', mensagem: `Autorização excepcional de pagamento a ${nova.Fornecedor} (R$ ${reais(nova.Valor_Centavos)}), pedida pelo ${cargoQuemPediu}, aguarda a sua ciência (Diretor Administrativo).`, nivel: 'warning', setorDestino: ['Diretoria'], usuariosDestino: AV.quemDaCiencia(usuariosAv) });
    }
    res.status(201).json({ id: nova.ID, status: A.statusAutorizacao(nova) });
  } catch (err) { next(err); }
});

// GET /api/autorizacoes: o que o usuário pode ver
router.get('/', async (req, res, next) => {
  try {
    const p = await eu(req);
    const todas = await db.readSheet(TABELA);
    const minhas = todas.filter((a) => A.visivelPara(a, { perfil: p.perfil, encaminhador: p.encaminha, idUsuario: req.user.id }));
    minhas.sort((x, y) => String(y.Solicitada_Em).localeCompare(String(x.Solicitada_Em)));
    res.set('Cache-Control', 'no-store');
    res.json({ autorizacoes: minhas.slice(0, 200).map(resumo), permissoes: { encaminha: p.encaminha, aprova: p.aprova, daCiencia: p.daCiencia } });
  } catch (err) { next(err); }
});

// GET /api/autorizacoes/verificar?numero=AUT-XXXXXXXX&codigo=...: confere se o documento bate com o que está gravado (exige login e acesso ao documento)
router.get('/verificar', async (req, res, next) => {
  try {
    const p = await eu(req);
    const numero = String(req.query.numero || '').trim().toUpperCase();
    const codigo = String(req.query.codigo || '').trim().toUpperCase();
    const segredo = process.env.AUTENTICIDADE_SEGREDO;
    if (!segredo || segredo.length < 16) return res.status(503).json({ error: 'O segredo do código de autenticidade ainda não foi configurado no servidor.' });
    const a = (await db.readSheet(TABELA)).find((x) => x.Encaminhada_Em && !x.Cancelada_Em && A.numeroDoDocumento(x) === numero);
    if (!a || !A.visivelPara(a, { perfil: p.perfil, encaminhador: p.encaminha, idUsuario: req.user.id })) return res.json({ confere: false, motivo: 'Documento não encontrado com esse número.' });
    const segredos = [segredo, process.env.AUTENTICIDADE_SEGREDO_ANTERIOR].filter((x) => x && x.length >= 16);
    const confere = segredos.some((sg) => A.codigoConfere(a, sg, codigo)) && a.Codigo_Autenticidade === codigo;
    registrarAuditoria({ tabela: TABELA, acao: 'VERIFICACAO_DE_DOCUMENTO', idRegistro: a.ID, nomeRegistro: `Autorização ${numero}`, dadosDepois: { confere }, usuario: req.user });
    res.json({ confere, id: a.ID, numero, motivo: confere ? '' : 'O código não confere com o registro gravado no Par: o registro mudou depois da emissão ou o código foi digitado errado. Atenção: esta conferência vale para o REGISTRO; para saber se o arquivo PDF em mãos é fiel, compare os dados impressos com os da tela da autorização.' });
  } catch (err) { next(err); }
});

// GET /api/autorizacoes/:id/pdf: documento da autorização encaminhada, com o código de autenticidade
router.get('/:id/pdf', async (req, res, next) => {
  try {
    const c = await paraUsuario(req, res); if (!c) return;
    if (A.statusAutorizacao(c.a) !== A.STATUS.ENCAMINHADA || !c.a.Codigo_Autenticidade) return res.status(409).json({ error: 'O documento só existe depois que a autorização é encaminhada ao Financeiro.' });
    const pdf = await gerarPdfAutorizacao(c.a);
    registrarAuditoria({ tabela: TABELA, acao: 'PDF_BAIXADO', idRegistro: c.a.ID, nomeRegistro: `Autorização ${A.numeroDoDocumento(c.a)}`, usuario: req.user });
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${A.numeroDoDocumento(c.a)}.pdf"`, 'Cache-Control': 'no-store' });
    res.send(pdf);
  } catch (err) { next(err); }
});

// GET /api/autorizacoes/:id
router.get('/:id', async (req, res, next) => {
  try {
    const c = await paraUsuario(req, res); if (!c) return;
    res.set('Cache-Control', 'no-store');
    let opp_ = '';
    if (A.statusAutorizacao(c.a) === A.STATUS.ENCAMINHADA) {
      try {
        const l = await lerTituloNoOpp(c.a.ID_Titulo, true); // cache de 5 minutos já vale aqui
        opp_ = l.truncado ? '' : (l.titulo ? 'EM_ABERTO' : 'NAO_LOCALIZADO');
      } catch { opp_ = ''; }
    }
    res.json(detalhar(c.a, req, { opp: opp_, permissoes: { encaminha: c.p.encaminha, aprova: c.p.aprova, daCiencia: c.p.daCiencia }, podeDecidir: c.p.aprova && String(c.a.Solicitada_Por_ID) !== String(req.user.id) && json(c.a.Aprovadores_IDs, []).includes(String(req.user.id)) && A.statusAutorizacao(c.a) === A.STATUS.DECISAO }));
  } catch (err) { next(err); }
});

// POST /api/autorizacoes/:id/ciencia
router.post('/:id/ciencia', serializar((r) => 'aut-' + r.params.id), async (req, res, next) => {
  try {
    const c = await paraUsuario(req, res, true); if (!c) return;
    if (!c.p.daCiencia) return res.status(403).json({ error: 'Só um diretor com a permissão de encaminhar dá a ciência.' });
    if (A.statusAutorizacao(c.a) !== A.STATUS.CIENCIA) return res.status(409).json({ error: 'Esta autorização já tem ciência ou já foi encerrada.' });
    const ap = await aprovadoresAtivos();
    if (ap.length < 2) return res.status(409).json({ error: msgMin(ap.length) });
    await db.updateRowById(TABELA, 'ID', c.a.ID, { ...c.a, Ciente_Por: nome(req), Ciente_Por_ID: String(req.user.id), Ciente_Em: agoraISO(), Aprovadores_IDs: JSON.stringify(ap.map((u) => String(u.ID))) });
    registrarAuditoria({ tabela: TABELA, acao: 'CIENCIA', idRegistro: c.a.ID, nomeRegistro: `Autorização ${A.numeroDoDocumento(c.a)}`, usuario: req.user });
    await avisarAut(c.a.ID, { tipo: 'AUTORIZACAO_DECISAO', mensagem: `Autorização excepcional de pagamento a ${c.a.Fornecedor} (R$ ${reais(c.a.Valor_Centavos)}), com ciência do Diretor Administrativo, aguarda a sua aprovação.`, nivel: 'warning', setorDestino: ['Diretoria'], usuariosDestino: AV.ids(ap).filter((x) => x !== String(c.a.Solicitada_Por_ID) && x !== String(req.user.id)) });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// POST /api/autorizacoes/:id/decisao { decisao: 'Aprovado'|'Reprovado', motivo }: um aprovador do retrato decide; o outro recebe o aviso. Quem pediu não decide.
router.post('/:id/decisao', serializar((r) => 'aut-' + r.params.id), async (req, res, next) => {
  try {
    const c = await paraUsuario(req, res, true); if (!c) return;
    const { decisao, motivo } = req.body || {};
    if (!['Aprovado', 'Reprovado'].includes(decisao)) return res.status(400).json({ error: 'Decisão inválida.' });
    if (!c.p.aprova || !json(c.a.Aprovadores_IDs, []).includes(String(req.user.id))) return res.status(403).json({ error: 'Só quem aprova pagamentos nesta autorização pode decidir.' });
    if (String(c.a.Solicitada_Por_ID) === String(req.user.id)) return res.status(403).json({ error: 'Quem solicitou não decide a própria autorização.' });
    if (String(c.a.Ciente_Por_ID) === String(req.user.id)) return res.status(403).json({ error: 'Quem deu a ciência não decide: a decisão é do outro diretor.' });
    if (A.statusAutorizacao(c.a) !== A.STATUS.DECISAO) return res.status(409).json({ error: 'Esta autorização não está aguardando aprovação (talvez o outro diretor já tenha decidido).' });
    const m = String(motivo || '').trim();
    if (decisao === 'Reprovado' && m.length < 10) return res.status(400).json({ error: 'Explique o motivo da reprovação (mínimo 10 caracteres).' });
    await db.updateRowById(TABELA, 'ID', c.a.ID, { ...c.a, Decisao: decisao, Decidida_Por_ID: String(req.user.id), Decidida_Por: nome(req), Decidida_Em: agoraISO(), Decisao_Motivo: m.slice(0, 400) });
    registrarAuditoria({ tabela: TABELA, acao: decisao === 'Aprovado' ? 'APROVACAO' : 'REPROVACAO', idRegistro: c.a.ID, nomeRegistro: `Autorização ${A.numeroDoDocumento(c.a)}`, usuario: req.user });
    {
      // Decisão (Beto, 14/12/2026): avisa quem valida, o outro aprovador e quem pediu; o cargo de quem decidiu, nunca o nome.
      const usuariosAv = await db.readSheet('USER').catch(() => []);
      const cargo = AV.cargoDe(usuariosAv, req.user.id);
      const verbo = decisao === 'Aprovado' ? 'aprovou' : 'reprovou';
      const base = `O ${cargo} ${verbo} a autorização excepcional de pagamento a ${c.a.Fornecedor} (R$ ${reais(c.a.Valor_Centavos)})`;
      const validadorId = String(c.a.Ciente_Por_ID || '');
      const outrosAprovadores = json(c.a.Aprovadores_IDs, []).map(String).filter((x) => x !== String(req.user.id) && x !== validadorId && x !== String(c.a.Solicitada_Por_ID));
      await avisarAut(c.a.ID,
        { tipo: 'AUTORIZACAO_DECIDIDA', mensagem: `${base}. Aguarda a sua validação (Diretor Administrativo).`, nivel: 'info', setorDestino: ['Diretoria'], usuariosDestino: validadorId ? [validadorId] : AV.quemDaCiencia(usuariosAv) },
        { soPessoas: true, tipo: 'AUTORIZACAO_DECIDIDA_INFO', mensagem: `${base}. Segue para a validação do Diretor Administrativo.${m && decisao === 'Reprovado' ? ` Motivo: ${m.slice(0, 160)}` : ''}`, nivel: 'info', setorDestino: ['Diretoria'], usuariosDestino: outrosAprovadores },
        { soPessoas: true, tipo: 'AUTORIZACAO_DECIDIDA_SOLICITANTE', mensagem: `${base.replace('a autorização excepcional', 'a sua autorização excepcional')}.${m && decisao === 'Reprovado' ? ` Motivo: ${m.slice(0, 160)}` : ''}`, nivel: decisao === 'Aprovado' ? 'info' : 'warning', setorDestino: ['Financeiro'], usuariosDestino: c.a.Solicitada_Por_ID && String(c.a.Solicitada_Por_ID) !== validadorId ? [String(c.a.Solicitada_Por_ID)] : [] });
    }
    res.json({ ok: true });
  } catch (err) { next(err); }
});

/** Quem dá a validação: quem deu a ciência (o Paulo). */
function validador(c, req) { return c.p.daCiencia && String(c.a.Ciente_Por_ID) === String(req.user.id); }

// POST /api/autorizacoes/:id/encaminhar: aprovada -> Financeiro. Relê o OPP: título já pago não é encaminhado.
router.post('/:id/encaminhar', serializar((r) => 'aut-' + r.params.id), async (req, res, next) => {
  try {
    const c = await paraUsuario(req, res, true); if (!c) return;
    if (!validador(c, req)) return res.status(403).json({ error: 'Só quem deu a ciência valida e encaminha.' });
    if (A.statusAutorizacao(c.a) !== A.STATUS.VALIDACAO || c.a.Decisao !== 'Aprovado') return res.status(409).json({ error: 'Só se encaminha uma autorização aprovada que aguarda a validação.' });
    const segredo = process.env.AUTENTICIDADE_SEGREDO;
    if (!segredo || segredo.length < 16) return res.status(503).json({ error: 'O segredo do código de autenticidade ainda não foi configurado no servidor (AUTENTICIDADE_SEGREDO). Avise o desenvolvimento.' });
    const l = await lerTituloNoOpp(c.a.ID_Titulo);
    if (l.truncado) return res.status(409).json({ error: 'A leitura do OPP chegou ao limite de registros. Não é seguro encaminhar agora.' });
    if (!l.titulo) return res.status(409).json({ error: 'Este pagamento já não está em aberto no OPP (foi pago, estornado ou excluído). Cancele a autorização.', codigo: 'NAO_ESTA_EM_ABERTO' });
    const outraEnc = (await db.readSheet(TABELA)).find((x) => x.ID !== c.a.ID && String(x.ID_Titulo) === String(c.a.ID_Titulo) && x.Encaminhada_Em && !x.Cancelada_Em && String(x.Encaminhada_Em) >= String(c.a.Solicitada_Em));
    if (outraEnc) return res.status(409).json({ error: 'Já existe outra autorização encaminhada para este mesmo pagamento. Cancele esta para não pagar em duplicidade.', codigo: 'DUPLICIDADE' });
    if (Number(l.titulo.aberto) !== Number(c.a.Valor_Centavos)) return res.status(409).json({ error: `O valor em aberto no OPP mudou de R$ ${reais(c.a.Valor_Centavos)} para R$ ${reais(l.titulo.aberto)} desde o pedido (pagamento parcial ou ajuste). Cancele esta autorização e solicite de novo com o valor atual.`, codigo: 'VALOR_MUDOU' });
    const nova = { ...c.a, Encaminhada_Por: nome(req), Encaminhada_Em: agoraISO(), Opp_Lido_Em: l.lidoEm };
    nova.Codigo_Autenticidade = A.codigoDeAutenticidade(nova, segredo);
    await db.updateRowById(TABELA, 'ID', c.a.ID, nova);
    registrarAuditoria({ tabela: TABELA, acao: 'ENCAMINHADA_AO_FINANCEIRO', idRegistro: c.a.ID, nomeRegistro: `Autorização ${A.numeroDoDocumento(c.a)}`, usuario: req.user });
    await avisarAut(c.a.ID, { tipo: 'AUTORIZACAO_ENCAMINHADA', mensagem: `Autorização de pagamento a ${c.a.Fornecedor} (R$ ${reais(c.a.Valor_Centavos)}) encaminhada ao Financeiro pelo Diretor Administrativo. Documento ${A.numeroDoDocumento(c.a)}.`, nivel: 'info', setorDestino: ['Financeiro'] });
    res.json({ ok: true, codigo: nova.Codigo_Autenticidade });
  } catch (err) { next(err); }
});

// POST /api/autorizacoes/:id/devolver { justificativa }: pedido de reavaliação; volta à aprovação e a decisão anterior fica no histórico
router.post('/:id/devolver', serializar((r) => 'aut-' + r.params.id), async (req, res, next) => {
  try {
    const c = await paraUsuario(req, res, true); if (!c) return;
    if (!validador(c, req)) return res.status(403).json({ error: 'Só quem deu a ciência valida e devolve.' });
    if (A.statusAutorizacao(c.a) !== A.STATUS.VALIDACAO) return res.status(409).json({ error: 'Só se devolve uma autorização que aguarda a validação.' });
    const j = String((req.body || {}).justificativa || '').trim();
    if (j.length < 20) return res.status(400).json({ error: 'Escreva a justificativa do pedido de reavaliação (mínimo 20 caracteres).' });
    const hist = json(c.a.Devolucoes, []);
    hist.push({ por: nome(req), em: agoraISO(), justificativa: j.slice(0, 600), decisaoAnterior: c.a.Decisao, decididaPor: c.a.Decidida_Por, motivoAnterior: c.a.Decisao_Motivo });
    await db.updateRowById(TABELA, 'ID', c.a.ID, { ...c.a, Decisao: '', Decidida_Por_ID: '', Decidida_Por: '', Decidida_Em: '', Decisao_Motivo: '', Devolucoes: JSON.stringify(hist) });
    registrarAuditoria({ tabela: TABELA, acao: 'DEVOLVIDA_PARA_REAVALIACAO', idRegistro: c.a.ID, nomeRegistro: `Autorização ${A.numeroDoDocumento(c.a)}`, usuario: req.user });
    await avisarAut(c.a.ID,
      { tipo: 'AUTORIZACAO_DECISAO', mensagem: `O Diretor Administrativo pediu a sua reavaliação da autorização de pagamento a ${c.a.Fornecedor} (R$ ${reais(c.a.Valor_Centavos)}). Justificativa: ${j.slice(0, 200)}`, nivel: 'warning', setorDestino: ['Diretoria'], usuariosDestino: json(c.a.Aprovadores_IDs, []).map(String).filter((x) => x !== String(c.a.Solicitada_Por_ID) && x !== String(c.a.Ciente_Por_ID)) },
      { soPessoas: true, tipo: 'AUTORIZACAO_REAVALIACAO_SOLICITANTE', mensagem: `A sua autorização de pagamento a ${c.a.Fornecedor} (R$ ${reais(c.a.Valor_Centavos)}) voltou para a reavaliação dos diretores.`, nivel: 'info', setorDestino: ['Financeiro'], usuariosDestino: c.a.Solicitada_Por_ID && String(c.a.Solicitada_Por_ID) !== String(req.user.id) ? [String(c.a.Solicitada_Por_ID)] : [] });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// POST /api/autorizacoes/:id/encerrar: o Paulo aceita a reprovação e encerra
router.post('/:id/encerrar', serializar((r) => 'aut-' + r.params.id), async (req, res, next) => {
  try {
    const c = await paraUsuario(req, res, true); if (!c) return;
    if (!validador(c, req)) return res.status(403).json({ error: 'Só quem deu a ciência valida e encerra.' });
    if (A.statusAutorizacao(c.a) !== A.STATUS.VALIDACAO || c.a.Decisao !== 'Reprovado') return res.status(409).json({ error: 'Só se encerra uma autorização reprovada que aguarda a validação.' });
    await db.updateRowById(TABELA, 'ID', c.a.ID, { ...c.a, Encerrada_Por: nome(req), Encerrada_Em: agoraISO() });
    registrarAuditoria({ tabela: TABELA, acao: 'ENCERRADA', idRegistro: c.a.ID, nomeRegistro: `Autorização ${A.numeroDoDocumento(c.a)}`, usuario: req.user });
    await avisarAut(c.a.ID); // encerrada: o "aguarda a sua validação" não espera mais ninguém
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// POST /api/autorizacoes/:id/cancelar { motivo }: quem solicitou ou quem dá a ciência, antes de encaminhar ou encerrar
router.post('/:id/cancelar', serializar((r) => 'aut-' + r.params.id), async (req, res, next) => {
  try {
    const c = await paraUsuario(req, res, true); if (!c) return;
    if (!(String(c.a.Solicitada_Por_ID) === String(req.user.id) || c.p.daCiencia)) return res.status(403).json({ error: 'Só quem solicitou ou um diretor com a permissão de encaminhar cancela.' });
    if (!A.emAndamento(c.a)) return res.status(409).json({ error: 'Esta autorização já foi encaminhada, encerrada ou cancelada.' });
    const m = String((req.body || {}).motivo || '').trim();
    if (m.length < 10) return res.status(400).json({ error: 'Explique o motivo do cancelamento (mínimo 10 caracteres).' });
    await db.updateRowById(TABELA, 'ID', c.a.ID, { ...c.a, Cancelada_Por: nome(req), Cancelada_Em: agoraISO(), Cancelada_Motivo: m.slice(0, 300) });
    await avisarAut(c.a.ID); // cancelada: os avisos dela não esperam mais ninguém
    registrarAuditoria({ tabela: TABELA, acao: 'CANCELAMENTO', idRegistro: c.a.ID, nomeRegistro: `Autorização ${A.numeroDoDocumento(c.a)}`, usuario: req.user });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
