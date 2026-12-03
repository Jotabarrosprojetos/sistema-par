const express = require('express');
const { parseDinheiro } = require('../utils/dinheiro');
const { resumoDaOC, ordemCompraPermitida } = require('../utils/ordemCompra');
const { v4: uuidv4 } = require('uuid');
const db = process.env.USE_POSTGRES === 'true'
  ? require('../services/postgresService')
  : require('../services/googleSheetsService');
const { authMiddleware, authorize, PERFIS } = require('../middleware/auth');
const { perfilCadastroDe } = require('../utils/perfis');
const { filtrarPorSetor, podeVerSetor, negarSeOutroSetor, idsProjetosVisiveis } = require('../utils/setorDoPO');
const { createAlert } = require('../services/alertService');
const { auditMiddleware } = require('../middleware/audit');
const { projetosComTetoJustificado } = require('../utils/justificativaTeto');

const router = express.Router();
router.use(authMiddleware);
const audit = auditMiddleware('Terceirizados');

const TETO_AVISO = parseFloat(process.env.TETO_TERCEIROS_AVISO || '15');
const TETO_BLOQUEIO = parseFloat(process.env.TETO_TERCEIROS_BLOQUEIO || '20');

// Calcula % total de terceirizados de um projeto
async function calcPercTerceiros(idProjeto, valorGlobal, excludeId = null) {
  const tercs = await db.findRows('Terceirizados', (t) =>
    t.ID_Projeto === idProjeto && t.Status !== 'Cancelado' && (excludeId ? t.ID !== excludeId : true)
  );
  const total = tercs.reduce((s, t) => s + pBROpp(t.Valor_Contratado || 0), 0);
  const perc = valorGlobal > 0 ? (total / valorGlobal) * 100 : 0;
  return { total, perc, count: tercs.length };
}

// Mapa OC -> valores, lido da aba OrdensCompra_OPP (já sincronizada do OPP a
// cada 2h pelo cron do server.js, via opp.syncOrdensCompra — tabela de verdade
// com id_pedido retornado direto pela API do OPP em /ordens-compra, não um
// texto de observação). Antes esse matching tentava achar "ordem de compra nº
// X" dentro de observacoes_pag em /contas-pagar ao vivo, mas na prática nenhum
// lançamento do OPP tem esse texto (confirmado: 0 de 2438 bateram) — os
// lançamentos lá são coisas como "SERVIÇOS DE CONTABILIDADE", sem menção à OC.
// Usar a tabela já sincronizada por ID é direto e confiável.
// parseFloat() cru não serve aqui: Valor_Total/Valor_Liquidado da
// OrdensCompra_OPP já foram gravados tanto em formato EN ("47370.88", bug já
// corrigido em 21/10/2026 no sync do opp.js — ver formatarBR em oppService.js)
// quanto, dali pra frente, em formato BR ("47.370,88"). Esse parser trata os
// dois corretamente, não assume um formato fixo — mesma lógica já usada em
// medicoesService.js pro mesmo tipo de campo vindo do OPP.
function pBROpp(v) {
  return parseDinheiro(v);
}

// Converte um número pro formato de texto BR que o resto do sistema espera.
// Valor_Contratado/Valor_Estimado de Terceirizados tinham o mesmo bug dos
// campos do OPP: eram gravados com String(numero), que em formato EN some
// com a casa decimal quando lido por um parser BR em outra tela — corrigido
// em 21/10/2026 junto com o resto (ver oppService.js/planejamento.js).
const formatarBR = (v) => (Number(v) || 0).toFixed(2).replace('.', ',');

async function mapaOrdensCompra() {
  try {
    const ocs = await db.readSheet('OrdensCompra_OPP');
    const porOC = {};
    for (const oc of ocs) {
      const id = String(oc.ID_OC || '').trim();
      if (!id) continue;
      porOC[id] = {
        total: pBROpp(oc.Valor_Total || 0),
        pago: pBROpp(oc.Valor_Liquidado || 0),
        situacao: oc.Situacao || '',
        fornecedor: oc.Nome_Fornecedor || '',
      };
    }
    return porOC;
  } catch { return {}; }
}

// GET /api/terceirizados?projeto=ID
router.get('/', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    const { projeto, idProjeto, status } = req.query;
    const filtroId = projeto || idProjeto;

    const [rows0, projetos, porOC] = await Promise.all([
      db.readSheet('Terceirizados'),
      db.readSheet('Projetos_Contratos'),
      mapaOrdensCompra(),
    ]);

    let rows = rows0;
    if (filtroId) rows = rows.filter((r) => r.ID_Projeto === filtroId);
    if (status) rows = rows.filter((r) => r.Status === status);

    const projMap = Object.fromEntries(projetos.map(p => [p.ID_Projeto, p]));

    // Limpa valor de fornecedor que pode ter sido salvo como JSON do ClickUp
    function parseFornecedor(raw) {
      if (!raw) return '';
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.map(u => u.username || u.name || u.email || '').filter(Boolean).join(', ');
        if (parsed && typeof parsed === 'object') return parsed.username || parsed.name || parsed.email || raw;
      } catch {}
      return raw;
    }

    // Último fallback pro Setor: quando nem o campo SETOR* do ClickUp nem o
    // Setor do projeto estão preenchidos, usa o mesmo sinal que o resto do
    // sistema já trata como confiável — o prefixo do NOME do projeto (ARQ-/
    // INF-/SAN-, igual o backend de /projetos usa pra filtrar o que é
    // visível no Par). IMPORTANTE: é o prefixo do Nome (ex.: "SAN-23-SIAA
    // ...") que carrega esse sinal — o ID_Projeto é só um identificador
    // interno sem relação com ele. Cobre casos como "SAN-23-..." que ficava
    // com Setor em branco só porque o campo do projeto nunca foi preenchido
    // no banco.
    function inferirSetorPorPrefixo(nomeProjeto) {
      const s = (nomeProjeto || '').toUpperCase();
      if (s.startsWith('ARQ')) return 'Arquitetura';
      if (s.startsWith('SAN')) return 'Saneamento';
      if (s.startsWith('INF')) return 'Infraestrutura';
      return '';
    }

    rows = rows.map(r => {
      const proj = projMap[r.ID_Projeto];

      // Matching APENAS por OC (preciso) — fallback por fornecedor removido pois soma todos projetos
      const oppEntry = r.OC ? (porOC[String(r.OC).trim()] || null) : null;

      const valorContratadoOPP = oppEntry?.total || 0;
      // Valor Liquidado: o OPP não tem um campo que ligue direto uma conta a
      // pagar a uma Ordem de Compra (ver comentário em syncOrdensCompra, em
      // oppService.js), então isso vem de um casamento por fornecedor+valor
      // feito lá no sync — só quando bate uma única conta. Funciona pra boa
      // parte das O.C. (testado: 4 de 8), mas fica 0 quando não achou um
      // match seguro (não significa necessariamente que não foi pago).
      const valorPagoOPP       = oppEntry?.pago  || 0;
      const valorContratadoPAR = pBROpp(r.Valor_Contratado || r.Valor_Estimado || 0);

      const valorContratado = valorContratadoOPP || valorContratadoPAR;
      const valorLiquidado  = valorPagoOPP;
      const saldo = Math.max(0, valorContratado - valorLiquidado);

      const valorGlobal = pBROpp(proj?.Valor_Global || 0);
      const percCalc = valorGlobal > 0 && valorContratado > 0
        ? ((valorContratado / valorGlobal) * 100).toFixed(2)
        : (r.Percentual_Contrato || r.Percentual_do_Total || '0');

      return {
        ...r,
        nomeProjeto: proj?.Nome || r.ID_Projeto || '',
        Cliente: r.Cliente || proj?.Cliente || proj?.Nome_Cliente || '',
        // Prioriza o campo personalizado "SETOR*" preenchido na própria
        // tarefa do ClickUp (sincronizado em syncTerceirizadosClickUp) — é
        // mais confiável que o Setor do projeto vinculado, porque o vínculo
        // com o projeto às vezes falha (linked_tasks quebrado, URL errada) e
        // aí o Setor ficava em branco mesmo a tarefa já tendo o setor
        // marcado certinho no ClickUp. Só cai pro Setor do projeto quando a
        // tarefa realmente não tem esse campo preenchido, e só cai pro
        // prefixo do NOME do projeto quando nem um nem outro está
        // preenchido.
        Setor: r.Setor || proj?.Setor || inferirSetorPorPrefixo(proj?.Nome) || '',
        Descricao_Servico: r.Descricao_Servico || r.Servico || '',
        // Fornecedor é o nome da empresa terceirizada (campo "Fornecedor" do
        // ClickUp). Responsavel é quem está cuidando da tarefa internamente
        // (pessoa da equipe) — nunca o nome do fornecedor. Antes, quando o
        // campo Fornecedor vinha vazio do ClickUp, caía no Responsavel e
        // mostrava nome de pessoa no lugar de empresa. Melhor deixar vazio
        // (fica claro que falta preencher no ClickUp) do que mostrar errado.
        Fornecedor: parseFornecedor(r.Fornecedor) || '',
        Valor_Contratado: String(valorContratado),
        Valor_Liquidado: String(valorLiquidado),
        Saldo: String(saldo),
        Percentual_Contrato: percCalc,
        Data_Vencimento: r.Data_Vencimento || r.Data_Entrega_Prevista || '',
        ID_Terceirizado: r.ID_Terceirizado || r.ID || '',
        Link_Contrato: r.Link_Contrato || '',
        Nr_Contrato: r.Nr_Contrato || '',
      };
    });

    res.json(filtrarPorSetor(req.user, rows, (r) => r.Setor)); // PO só do seu setor
  } catch (err) {
    next(err);
  }
});

// GET /api/terceirizados/oc/:oc — quanto já foi pago numa ordem de compra do OPP (só leitura; o PO digita a OC no item do plano)
router.get('/oc/:oc', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    // PO: só a ordem de compra que já está num plano de projeto do setor dele (senão varreria as OCs de outros setores)
    const idsVis = idsProjetosVisiveis(req.user, await db.readSheet('Projetos_Contratos'));
    if (idsVis && !ordemCompraPermitida(await db.readSheet('Planejamentos'), idsVis, req.params.oc)) {
      return res.json({ encontrada: false, oc: String(req.params.oc || '').trim(), semAcesso: true });
    }
    res.json(resumoDaOC(await mapaOrdensCompra(), req.params.oc));
  } catch (err) { next(err); }
});

// GET /api/terceirizados/:id
router.get('/:id', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    const row = await db.findOne('Terceirizados', (r) => r.ID === req.params.id);
    if (!row) return res.status(404).json({ error: 'Terceirizado não encontrado.' });
    const projTerc = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === row.ID_Projeto);
    if (negarSeOutroSetor(req, res, row.Setor || (projTerc && projTerc.Setor))) return;
    res.json(row);
  } catch (err) {
    next(err);
  }
});

// POST /api/terceirizados — cria novo terceirizado
router.post('/', authMiddleware, authorize(...PERFIS.TERCEIRIZADOS_CRIA_EXCLUI), audit, async (req, res, next) => {
  try {
    const {
      idProjeto, ID_Projeto,
      servico, Servico, Descricao_Servico,
      fornecedor, Fornecedor,
      cnpjCpf, CNPJ_CPF,
      valorContratado, Valor_Contratado,
      valorEstimado, Valor_Estimado,
      idTarefaClickUp, dataEntregaPrevista, Data_Vencimento,
      observacao, Observacoes,
      Nr_NF, Data_Pagamento,
      Link_Contrato, Nr_Contrato,
      Status,
    } = req.body;

    const _idProjeto = idProjeto || ID_Projeto;
    const _servico = servico || Servico || Descricao_Servico;
    const _fornecedor = fornecedor || Fornecedor;

    if (!_idProjeto || !_servico || !_fornecedor) {
      return res.status(400).json({ error: 'Projeto, serviço e fornecedor são obrigatórios.' });
    }
    const projDoNovo = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === _idProjeto);
    if (projDoNovo && negarSeOutroSetor(req, res, projDoNovo.Setor)) return;

    const idProjetoFinal = _idProjeto;
    const servicoFinal = _servico;
    const fornecedorFinal = _fornecedor;

    const project = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === idProjetoFinal);
    if (!project) return res.status(404).json({ error: 'Projeto não encontrado.' });

    const valor = pBROpp(valorContratado || Valor_Contratado || 0);
    const valorEst = pBROpp(valorEstimado || Valor_Estimado || valor || 0);
    const valorGlobal = pBROpp(project.Valor_Global || 0);

    // Verifica teto ANTES de inserir
    const { total, perc } = await calcPercTerceiros(idProjetoFinal, valorGlobal);
    const novoPerc = valorGlobal > 0 ? ((total + valor) / valorGlobal) * 100 : 0;

    // Acima do teto so com justificativa no planejamento do projeto (ressalva ou bypass); com ela, nao bloqueia nem alerta.
    const tetoJustificado = projetosComTetoJustificado(await db.readSheet('Planejamentos')).has(idProjetoFinal);

    if (novoPerc > TETO_BLOQUEIO && !tetoJustificado) {
      await createAlert({
        tipo: 'TETO_TERCEIROS_BLOQUEIO',
        idProjeto: idProjetoFinal,
        mensagem: `Tentativa bloqueada: adicionar ${fornecedorFinal} elevaria terceirizados para ${novoPerc.toFixed(1)}% (limite: ${TETO_BLOQUEIO}%).`,
        nivel: 'error',
        setorDestino: ['PO', 'Comercial', 'Coordenador'],
      });
      return res.status(400).json({ error: `Terceirizados ultrapassariam ${TETO_BLOQUEIO}% do contrato (${novoPerc.toFixed(1)}%). Operação bloqueada.` });
    }

    if (perfilCadastroDe(req.user) === 'Comercial') {
      const duplicado = await db.findOne('Terceirizados', (t) =>
        t.ID_Projeto === idProjetoFinal &&
        t.Fornecedor?.toLowerCase() === fornecedorFinal.toLowerCase() &&
        t.Status !== 'Cancelado'
      );
      if (duplicado) {
        return res.status(400).json({
          error: `Fornecedor "${fornecedorFinal}" já possui serviço ativo neste projeto.`,
        });
      }
    }

    const percTotal = valorGlobal > 0 ? ((total + valor) / valorGlobal) * 100 : 0;

    const terceirizado = {
      ID: uuidv4(),
      ID_Projeto: idProjetoFinal,
      Servico: servicoFinal,
      Descricao_Servico: servicoFinal,
      Fornecedor: fornecedorFinal,
      CNPJ_CPF: cnpjCpf || CNPJ_CPF || '',
      Nr_Contrato: Nr_Contrato || '',
      Valor_Estimado: formatarBR(valorEst),
      Valor_Contratado: formatarBR(valor),
      Valor_Pago: '0',
      Status: Status || 'Backlog',
      ID_Tarefa_ClickUp: idTarefaClickUp || '',
      ID_Medicao_Vinculada: '',
      Percentual_do_Total: percTotal.toFixed(2),
      Data_Entrega_Prevista: dataEntregaPrevista || Data_Vencimento || '',
      Data_Vencimento: dataEntregaPrevista || Data_Vencimento || '',
      Data_Entrega_Real: '',
      Observacao: observacao || Observacoes || '',
      Nr_NF: Nr_NF || '',
      Data_Pagamento: Data_Pagamento || '',
      Link_Contrato: Link_Contrato || '',
      Aprovado_Por: '',
      Criado_Em: new Date().toISOString(),
    };

    await db.insertRow('Terceirizados', terceirizado);

    // Emite aviso preventivo se >= 15%
    if (novoPerc >= TETO_AVISO && novoPerc < TETO_BLOQUEIO && !tetoJustificado) {
      await createAlert({
        tipo: 'TETO_TERCEIROS_AVISO',
        idProjeto: idProjetoFinal,
        mensagem: `Aviso: terceirizados do projeto "${project.Nome}" agora em ${novoPerc.toFixed(1)}% (aviso: ${TETO_AVISO}%).`,
        nivel: 'warning',
        setorDestino: ['PO', 'Comercial'],
      });
    }

    res.status(201).json(terceirizado);
  } catch (err) {
    next(err);
  }
});

// PUT /api/terceirizados/:id — atualiza status ou dados
router.put('/:id', authMiddleware, authorize(...PERFIS.TERCEIRIZADOS_EDITA), audit, async (req, res, next) => {
  try {
    const row = await db.findOne('Terceirizados', (r) => r.ID === req.params.id);
    if (!row) return res.status(404).json({ error: 'Terceirizado não encontrado.' });
    const projDoTerc = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === row.ID_Projeto);
    if (negarSeOutroSetor(req, res, row.Setor || (projDoTerc && projDoTerc.Setor))) return;

    const WORKFLOW = [
      'Backlog', 'Autorizado', 'Em Negociação', 'Ordem de Compra',
      'Em Andamento', 'Análise Técnica', 'Aguardando Aprovação Externa',
      'Contas a Pagar', 'Concluído', 'Cancelado',
    ];

    const updated = { ...row, ...req.body, ID: row.ID, ID_Projeto: row.ID_Projeto };

    // Se a edição mandou um valor monetário novo, normaliza pro formato BR
    // de texto antes de gravar — sem isso, um número vindo direto do
    // formulário (ex.: 47370.88) seria gravado cru e lido errado depois por
    // qualquer tela que assume formato BR (mesmo bug do Valor_Contrato/
    // Valor_Estimado corrigido no POST acima).
    for (const campo of ['Valor_Contratado', 'Valor_Estimado', 'Valor_Pago']) {
      if (req.body[campo] !== undefined && req.body[campo] !== null && req.body[campo] !== '') {
        updated[campo] = formatarBR(pBROpp(req.body[campo]));
      }
    }

    // Pagamento só após análise técnica aprovada
    if (updated.Status === 'Contas a Pagar' && row.Status !== 'Aguardando Aprovação Externa' && row.Status !== 'Análise Técnica') {
      if (!['PO', 'Coordenador', 'Diretoria'].includes(perfilCadastroDe(req.user))) {
        return res.status(400).json({ error: 'Pagamento só pode ser liberado após análise técnica aprovada.' });
      }
    }

    await db.updateRowById('Terceirizados', 'ID', req.params.id, updated);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// DELETE /api/terceirizados/:id — cancela (soft delete)
router.delete('/:id', authMiddleware, authorize(...PERFIS.TERCEIRIZADOS_CRIA_EXCLUI), audit, async (req, res, next) => {
  try {
    const row = await db.findOne('Terceirizados', (r) => r.ID === req.params.id);
    if (!row) return res.status(404).json({ error: 'Terceirizado não encontrado.' });
    const projDoTerc = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === row.ID_Projeto);
    if (negarSeOutroSetor(req, res, row.Setor || (projDoTerc && projDoTerc.Setor))) return;

    await db.updateRowById('Terceirizados', 'ID', req.params.id, { ...row, Status: 'Cancelado' });
    res.json({ message: 'Terceirizado cancelado.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
