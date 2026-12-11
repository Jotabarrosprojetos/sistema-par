const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { parseDinheiro, parseNumero, passaDoLimitePercentual } = require('../utils/dinheiro');
const { perfilPodeAutorizarTeto } = require('../utils/justificativaTeto');
const { negarSeNaoDiretoria, podeDecidirPlanejamento, negarSeNaoPodeReabrir, perfilCadastroDe } = require('../utils/perfis');
const { conferirMedicoesContrato, mensagemMedicoesContrato } = require('../utils/medicoesContrato');
const { valorGlobalParaGravar } = require('../utils/valorGlobal');
const { COMISSAO_FIXA_PERC, statusPermitidoNoCorpo, dadosSeguros, camposDescartados, bloqueiaAutoAprovacao, temCentroDeCusto, nomeDoCentroDeCusto, resolverCentroDeCusto, aplicarTravaCentroCusto, planoQueUsaOCentroDeCusto } = require('../utils/regrasAprovacao');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const { authMiddleware, authorize, PERFIS } = require('../middleware/auth');
const { filtrarPorSetor, negarSeOutroSetor, restricaoDeSetor } = require('../utils/setorDoPO');
const { auditMiddleware, registrarAuditoria } = require('../middleware/audit');
const { regrasDoPlano } = require('../utils/regrasPlanejamento');

// ── Constantes hardcoded PAR (Metodologia Jota Barros) ───────────────────────
// Margem mínima, teto de custo de produção e teto de despesas gerais dependem da data de criação do plano: utils/regrasPlanejamento.js (Beto, 10/12/2026)
// Regra dos terceirizados (Beto, 29/11/2026): onde ha valor de referencia, o limite e 25% do valorRef de cada item;
// onde nao ha referencia, vale 20% do valor total do contrato (soma dos terceirizados), com aviso a partir de 15%.
const TETO_TERCEIROS_PERC     = 20;    // ⚠️ Soma dos terceirizados sobre o contrato, sem bypass de diretoria
const AVISO_TERCEIROS_PERC    = 15;
const LIMITE_ITEM_SOBRE_REF_PERC = 25; // ⚠️ Cada item terceirizado sobre o seu valorRef
const CUSTO_HORA_INTERNA      = 36.40; // R$/hora — equipe técnica interna
const MAX_HORAS_TAREFA        = 16;    // horas — acima disso exige particionamento
const PRAZO_MAX_PLANEJAMENTO  = 7;     // dias — máximo para sair do status "A PLANEJAR"

const { createAlert } = require('../services/alertService');
const { idCentroDoPlano } = require('../utils/sugestaoOS');
const { decidirOSNaAprovacao, lerTitulosParaDecidir } = require('../utils/osNaAprovacao');

// Pessoas por Setor — pra @mencionar no ClickUp quando um planejamento é
// encaminhado/aprovado/rejeitado. Combinado com o nome aqui, o casamento com
// a conta ClickUp é feito por NOME (clickupService.encontrarClickUpIdPorNome),
// não por e-mail — é mais simples e mais confiável do que depender do e-mail
// de login do PAR ser igual ao da ClickUp. Lista dada pelo chef em 07/10/2026.
// Setores Administrativo não têm um "P.O." equivalente definido ainda — só
// o Diretor é mencionado nesse caso.
const SETOR_PESSOAS = {
  'Infraestrutura': { diretor: 'Claudio', po: 'Artur Othon', teclider: 'Celmo' },
  'Saneamento':      { diretor: 'Claudio', po: 'Eduardo', teclider: 'Levy Sarmento' },
  'Arquitetura':     { diretor: 'Roberto', po: 'Cassio Dultra', teclider: 'Rayane' },
  'Administrativo':  { diretor: 'Paulo', financeiro: 'Roberta', comercial: 'Ricardo', dp: 'Carol' },
};

// Tarefa fixa de notificações do PAR, uma por projeto — onde postar/mencionar
// sobre um planejamento. Testamos comentar direto na LISTA do ClickUp (sem
// depender de nenhuma tarefa específica), mas confirmamos que @menção em
// comentário de lista NÃO gera notificação de verdade pro ClickUp (não some
// na caixa de entrada nem em lugar nenhum, só fica meio perdida — problema
// conhecido, outros usuários do ClickUp relatam a mesma coisa). Comentário em
// TAREFA, por outro lado, testamos e confirmamos que funciona (menção vira
// link clicável de verdade). Por isso: em vez de procurar uma tarefa que já
// exista (tipo Medição — nem todo projeto tem uma, alguns têm várias), o
// sistema cria UMA tarefa fixa própria pra isso na 1ª vez que precisa, e
// guarda o ID dela em Projetos_Contratos.ID_Tarefa_Notificacoes_PAR pra
// reaproveitar sempre depois (nunca cria uma segunda).
async function criarOuAcharTarefaNotificacao(plan) {
  const projeto = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === plan.ID_Projeto);
  if (!projeto) return null;
  if (projeto.ID_Tarefa_Notificacoes_PAR) return projeto.ID_Tarefa_Notificacoes_PAR;

  // Projeto sem vínculo de lista no ClickUp (ex: criado na mão no PAR, sem
  // ter vindo da importação automática) — não tem onde criar a tarefa.
  // Último recurso: campo "Link ClickUp" do planejamento, caso alguém tenha
  // colado manualmente o link de uma tarefa específica (com /t/).
  if (!projeto.ID_ClickUp) {
    const clickup = require('../services/clickupService');
    return clickup.extrairTaskId(plan.Link_ClickUp);
  }

  const clickup = require('../services/clickupService');

  // Responsável: o P.O. do setor do projeto (lista fixa em SETOR_PESSOAS) —
  // pedido do chef pra tarefa não ficar "órfã" sem ninguém dono dela.
  const pessoas = SETOR_PESSOAS[plan.Setor] || {};
  const assignees = [];
  if (pessoas.po) {
    try {
      const idPo = await clickup.encontrarClickUpIdPorNome(pessoas.po);
      if (idPo) assignees.push(idPo);
    } catch (e) { console.error('[Planejamento] Falha ao achar ID ClickUp do P.O. pra Responsável (não bloqueante):', e.message); }
  }

  // Vencimento: usa a data de entrega do contrato do projeto, se tiver —
  // é a única data que já existe e faz sentido associar a essa tarefa (não é
  // um prazo de trabalho de verdade, só preenche o campo pra não ficar vazio).
  const dueDate = projeto.Data_Entrega_Contrato ? new Date(projeto.Data_Entrega_Contrato) : null;

  const tarefa = await clickup.criarTarefa(
    projeto.ID_ClickUp,
    '📌 Notificações PAR',
    'Tarefa criada automaticamente pelo Sistema PAR — não precisa mexer aqui. Usada só pra postar avisos de planejamento financeiro (encaminhado, aprovado, rejeitado) e mencionar o Diretor/P.O. do setor.',
    { assignees, dueDate: dueDate && !Number.isNaN(dueDate.getTime()) ? dueDate : null }
  );
  await db.updateRowById('Projetos_Contratos', 'ID_Projeto', projeto.ID_Projeto, {
    ...projeto,
    ID_Tarefa_Notificacoes_PAR: tarefa.id,
  });
  return tarefa.id;
}

const router = express.Router();
router.use(authMiddleware);
const audit = auditMiddleware('Planejamentos');

// Calcula os totais financeiros de um planejamento
// Lê valor monetário/texto em QUALQUER um dos dois formatos: BR com milhar
// ("367.211,45"), BR sem milhar ("367211,45") ou EN/decimal US ("367211.45",
// que é o que sai de String(numero) em JS quando o número tem casas
// decimais). Antes isto só aceitava formato BR e qualquer valor em EN virava
// "36721145" (perdia a casa decimal, inflando em 100x) — bug real confirmado
// em 21/10/2026 (projeto Hospital Menandro de Faria, R$6.374.331,00 exibido
// no lugar de R$63.743,31). Corrigido pra sempre detectar o formato certo,
// independente de quem gravou o valor. Ver formatarBR() abaixo para o
// caminho inverso (sempre grava em BR, nunca deixa a corrupção acontecer de
// novo na escrita).
const parseBR = (v) => {
  return parseDinheiro(v);
};

// Converte um número de volta pro formato de texto BR que o sistema usa pra
// gravar Valor_Contrato/Valor_Global. Serializar um número recalculado com
// String(numero) em vez disto é o que causava o bug dos valores inflados em
// 100x — qualquer gravação de valor monetário TEM que passar por aqui, nunca
// por String() direto.
const formatarBR = (v) => (Number(v) || 0).toFixed(2).replace('.', ',');

// Categorias de contas a pagar da OPP que representam serviço de
// terceiro/subcontratado para um projeto — usado pra comparar "Terceirizados
// Previsto" (aba Plan vs Real) contra o gasto real na mesma unidade, em vez
// de contra TODAS as categorias do centro de custo (que incluem material,
// folha, viagem, imposto etc.). Baseado no plano de contas da OPP: o bloco
// "2.1." é "Serviços Diretos de Projeto" (sempre executado por especialista
// contratado de fora — Engenharia Especializada, Geologia e Topografia
// Subcontratados, Outros Serviços Técnicos Diretos de Projeto); "2.2." é
// material, não entra. Qualquer categoria de qualquer bloco que já diz no
// nome "terceirizado"/"subcontratado" também conta (ex: "3.2.8. Serviços
// Terceirizados Gerais", que é uma categoria administrativa geral mas que
// pode ser lançada no centro de custo de um projeto específico).
function ehCategoriaTerceirizada(categoria) {
  const cat = String(categoria || '').trim();
  if (/^2\.1\./.test(cat)) return true;
  const norm = cat.toLowerCase();
  return norm.includes('terceiriz') || norm.includes('subcontrat');
}

function calcularTotais(dados, regras = regrasDoPlano(null)) {
  const V = parseBR(dados.valorContrato);

  // Taxas ajustáveis — com mínimos protegidos
  const ip = Math.max(parseNumero(dados.impostosPerc || 16.33), 16.33);  // min 16.33%
  const ta = Math.max(parseNumero(dados.taxaAdmPerc || 12),  5);     // min 5%
  const co = 7.50;                                                     // FIXO — não ajustável

  const impostos = V * ip / 100;
  const taxaAdm  = V * ta / 100;
  const comissao = V * co / 100;
  const totalDevolutivas = impostos + taxaAdm + comissao;
  const receitaLiquida = V - totalDevolutivas;

  const medicoes       = dados.medicoes       || [];
  const terceirizados  = dados.terceirizados  || [];
  const equipe         = dados.equipe         || [];
  const despesas       = dados.despesas       || [];

  const totalMedicoes  = medicoes.reduce((s, m) => s + parseBR(m.valor), 0);
  const totalTerceiros = terceirizados.reduce((s, t) => s + parseBR(t.custo), 0);
  const totalEquipe    = equipe.reduce((s, e) => {
    const hh = parseBR(e.horas);
    const hr = parseBR(e.mediaHora) || CUSTO_HORA_INTERNA;
    return s + (hh * hr);
  }, 0);
  const totalDespesas  = despesas.reduce((s, d) => s + parseBR(d.valor), 0);
  const totalDespesasInternas = (dados.despesasInternas || []).reduce((s, d) => s + parseBR(d.custo), 0);
  const totalCustos    = totalTerceiros + totalEquipe + totalDespesasInternas + totalDespesas;

  // Custo de Produção (Custo Direto): planos antigos (v1, regra de 08/12/2026) = Terceirizados + Equipe + Despesas internas + Despesas gerais, teto 30%;
  // planos novos (v2/v3, Beto 10/12/2026) = Terceirizados + Equipe + Despesas internas, teto 36%; as despesas gerais vão para a Reserva de Contingência (2%).
  const custoProducao     = totalEquipe + totalTerceiros + totalDespesasInternas + (regras.despesasGeraisNoCustoDireto ? totalDespesas : 0);
  const custoProducaoPerc = V > 0 ? (custoProducao / V) * 100 : 0;

  const lucroEstimado = receitaLiquida - totalCustos;
  const lucroPerc     = V > 0 ? (lucroEstimado / V) * 100 : 0;
  const breakEven     = totalCustos + totalDevolutivas;

  // ── Validações das regras PAR ────────────────────────────────────────────────
  const percTerceiros = V > 0 ? (totalTerceiros / V) * 100 : 0;

  // Teto terceirizados: soma sobre o contrato (20%) e, item a item, 25% do valorRef quando ele existe
  // com tolerância de meio centavo, como o limite por item (evita 20,000000000000004% bloquear)
  const terceirosUltrapassouTeto = passaDoLimitePercentual(totalTerceiros, V, TETO_TERCEIROS_PERC);
  const itensAcimaDoRef = terceirizados
    .filter((t) => passaDoLimitePercentual(parseBR(t.custo), parseBR(t.valorRef), LIMITE_ITEM_SOBRE_REF_PERC))
    .map((t) => ({ servico: t.servico || '', custo: parseBR(t.custo), valorRef: parseBR(t.valorRef) }));

  // Custo de produção (30% hardcode)
  const custoProducaoUltrapassou = passaDoLimitePercentual(custoProducao, V, regras.tetoCustoProducao);

  // Despesas gerais = Reserva de Contingência, 2% do contrato (só planos novos; nos antigos o teto de 7,5% fica na tela)
  const percDespesasGerais = V > 0 ? (totalDespesas / V) * 100 : 0;
  const despesasGeraisUltrapassou = !regras.despesasGeraisNoCustoDireto && passaDoLimitePercentual(totalDespesas, V, regras.tetoDespesasGerais);

  // Margem mínima (23% hardcode)
  const margemAbaixoMinimo = lucroPerc < regras.margemMinima;

  // Terceirizados sem vínculo com item do contrato
  const tercSemVinculo = terceirizados.filter(t => !t.vinculo || String(t.vinculo).trim() === '');

  return {
    V, ip, ta, co,
    impostos, taxaAdm, comissao, totalDevolutivas, receitaLiquida,
    totalMedicoes, totalTerceiros, totalEquipe, totalDespesas, totalCustos,
    custoProducao, custoProducaoPerc,
    lucroEstimado, lucroPerc, breakEven, percTerceiros,

    // Flags de validação PAR
    terceirosUltrapassouTeto,
    itensAcimaDoRef,
    custoProducaoUltrapassou,
    despesasGeraisUltrapassou, percDespesasGerais,
    margemAbaixoMinimo,
    regras,
    tercSemVinculo: tercSemVinculo.length,

    // Nível de alerta terceiros
    alertaTerceiros: terceirosUltrapassouTeto
      ? 'bloqueio'
      : percTerceiros >= AVISO_TERCEIROS_PERC ? 'aviso' : null,

    // Limites para referência no frontend
    limites: {
      margemMinima: regras.margemMinima,
      tetoDespesasGerais: regras.tetoDespesasGerais,
      tetoTerceiros: TETO_TERCEIROS_PERC,
      avisoTerceiros: AVISO_TERCEIROS_PERC,
      limiteItemSobreRef: LIMITE_ITEM_SOBRE_REF_PERC,
      tetoCustoProducao: regras.tetoCustoProducao,
      custoHoraInterna: CUSTO_HORA_INTERNA,
    },
  };
}


// GET /api/planejamento — lista todos os planejamentos
// ── POST /api/planejamento/migrar-baselines ─── deve vir ANTES das rotas /:id
router.post('/migrar-baselines', authMiddleware, authorize(...PERFIS.ESCRITA_PLANEJAMENTO), async (req, res, next) => {
  try {
    if (!['Admin', 'Diretoria'].includes(req.user?.perfil)) {
      return res.status(403).json({ error: 'Sem permissão.' });
    }
    // Mesmo parser dual-formato do parseBR() acima — lê BR e EN corretamente.
    const parseBRLocal = (v) => {
      return parseDinheiro(v);
    };
    const aprovados = await db.findRows('Planejamentos', (p) => p.Status === 'Aprovado');
    let travados = 0, jaExistia = 0, erros = 0;
    for (const plan of aprovados) {
      try {
        let dados = {};
        try { dados = JSON.parse(plan.Dados_JSON || '{}'); } catch {}
        if (dados._baseline?.travado) { jaExistia++; continue; }
        const equipe = dados.equipe || [];
        const medicoes = dados.medicoes || [];
        const versaoNova = (dados._baseline?.versao || 0) + 1;
        const baseline = {
          travado: true, travadoEm: new Date().toISOString(),
          travadoPor: 'Sistema (migração)', travadoPorId: 'system',
          versao: versaoNova, versaoLabel: `Versão ${versaoNova}`,
          dataInicioOS: dados.dataInicioOS || plan.Data_Inicio_OS || '',
          dataEntregaContrato: dados.dataEntregaContrato || plan.Data_Entrega_Contrato || '',
          dataEntregaPlanejada: dados.dataEntregaPlanejada || plan.Data_Entrega_Planejada || '',
          horasPorColaborador: equipe.map((e) => ({ colaborador: e.colaborador || e.nome || '', horasEstimadas: parseNumero(e.horas || 0), mediaHora: parseNumero(e.mediaHora || 0), custoEstimado: parseNumero(e.mediaHora || 0) * parseNumero(e.horas || 0) })),
          totalHorasEstimadas: equipe.reduce((s, e) => s + parseNumero(e.horas || 0), 0),
          totalCustoEquipe: equipe.reduce((s, e) => s + (parseNumero(e.mediaHora || 0) * parseNumero(e.horas || 0)), 0),
          medicoes: medicoes.map((m) => ({ etapa: m.etapa || m.nome || '', percentual: parseBRLocal(m.percentual || 0), valor: parseBRLocal(m.valor || 0), dataPrevisao: m.dataPrevisao || m.data_previsao || '' })),
          terceirizados: (dados.terceirizados || []).map((t) => ({ descricao: t.descricao || t.servico || t.nome || '', custo: parseBRLocal(t.custo), fornecedor: t.fornecedor || '' })),
          despesas: (dados.despesas || []).map((d) => ({ descricao: d.descricao || '', valor: parseBRLocal(d.valor || 0) })),
          valorContrato: parseBRLocal(dados.valorContrato || plan.Valor_Contrato || 0),
          impostosPerc: parseBRLocal(dados.impostosPerc || plan.Impostos_Perc || 16.33),
          taxaAdmPerc: parseBRLocal(dados.taxaAdmPerc || plan.Taxa_Adm_Perc || 12),
          comissaoPerc: COMISSAO_FIXA_PERC,
        };
        const historicoBaselines = dados._historicoBaselines || [];
        if (dados._baseline) historicoBaselines.push({ ...dados._baseline, arquivadoEm: new Date().toISOString() });
        const dadosAtualizados = { ...dados, _baseline: baseline, _historicoBaselines: historicoBaselines };
        await db.updateRowById('Planejamentos', 'ID', plan.ID, { ...plan, Dados_JSON: JSON.stringify(dadosAtualizados) });
        console.log(`[Migração Baseline] Travado para ${plan.Nome_Projeto}`);
        travados++;
      } catch (e) { console.error(`[Migração Baseline] Erro em ${plan.Nome_Projeto}:`, e.message); erros++; }
    }
    res.json({ ok: true, total: aprovados.length, travados, jaExistia, erros });
  } catch (err) { next(err); }
});

router.get('/', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    const [planejamentos, projetos, terceirizados, ocs] = await Promise.all([
      db.readSheet('Planejamentos'),
      db.readSheet('Projetos_Contratos'),
      db.readSheet('Terceirizados'),
      db.readSheet('OrdensCompra_OPP'),
    ]);
    const projMap = Object.fromEntries(projetos.map(p => [p.ID_Projeto, p]));
    // Mapa ID_OC -> Valor_Total (apenas OCs não canceladas)
    const ocValorMap = {};
    for (const oc of ocs) {
      if ((oc.Situacao || '').toLowerCase() !== 'cancelado') {
        ocValorMap[String(oc.ID_OC)] = parseBR(oc.Valor_Total || 0);
      }
    }
    // Soma dos valores de OC por projeto (via Terceirizados.OC)
    const valorOCPorProjeto = {};
    for (const t of terceirizados) {
      if (!t.ID_Projeto || !t.OC) continue;
      const val = ocValorMap[String(t.OC)];
      if (val > 0) {
        valorOCPorProjeto[t.ID_Projeto] = (valorOCPorProjeto[t.ID_Projeto] || 0) + val;
      }
    }

    // PO só vê os planejamentos do seu setor, o do projeto cadastrado (sem projeto ou sem setor, não vê)
    const enriched = filtrarPorSetor(req.user, planejamentos, (p) => (projMap[p.ID_Projeto] || {}).Setor).map(p => {
      const proj = projMap[p.ID_Projeto] || {};
      const valorContrato = parseBR(p.Valor_Contrato || 0);
      const valorGlobal = parseBR(proj.Valor_Global || 0);
      const valorOC = valorOCPorProjeto[p.ID_Projeto] || 0;
      // Prioridade: planejamento > Projetos_Contratos > soma das OCs no OPP
      const valorFinal = valorContrato > 0 ? valorContrato : valorGlobal > 0 ? valorGlobal : valorOC;
      return {
        ...p,
        // formatarBR, não String() — ver comentário na definição de parseBR
        // logo acima no arquivo. Esse era o bug dos valores 100x inflados em
        // Aprovações/Baseline e no total da carteira do Dashboard.
        Valor_Contrato: formatarBR(valorFinal),
      };
    });
    res.json(enriched);
  } catch (err) {
    next(err);
  }
});

// PO só do seu setor: o do plano, ou o do projeto quando o plano não traz.
async function negarPlanoDeOutroSetor(req, res, plan) {
  const proj = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === plan.ID_Projeto);
  return negarSeOutroSetor(req, res, proj && proj.Setor);
}

// PO só lê o que é do seu setor, também nas rotas que aceitam centro de custo ou O.S. pela query:
// para PO o id da rota precisa ser de um plano ou projeto do setor dele (senão 404).
async function negarIdDeOutroSetor(req, res, id) {
  if (restricaoDeSetor(req.user) === null) return false;
  const plan = await db.findOne('Planejamentos', (p) => p.ID === id || p.ID_Projeto === id);
  if (plan) return negarPlanoDeOutroSetor(req, res, plan);
  const proj = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === id);
  return negarSeOutroSetor(req, res, proj && proj.Setor);
}

// GET /api/planejamento/:id — detalhe de um planejamento
router.get('/:id', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    const plan = await db.findOne('Planejamentos', (p) => p.ID === req.params.id || p.ID_Projeto === req.params.id);
    if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });
    if (await negarPlanoDeOutroSetor(req, res, plan)) return;

    // Desserializa o JSON de dados completos
    let dadosCompletos = {};
    try { dadosCompletos = JSON.parse(plan.Dados_JSON || '{}'); } catch {}

    const totais = calcularTotais(dadosCompletos, regrasDoPlano(plan.Criado_Em || '1900-01-01'));

    res.json({ ...plan, dadosCompletos, totais });
  } catch (err) {
    next(err);
  }
});

// POST /api/planejamento — cria ou salva rascunho de planejamento
router.post('/', authMiddleware, authorize(...PERFIS.ESCRITA_PLANEJAMENTO), audit, async (req, res, next) => {
  try {
    const dados = req.body;
    // PO só grava planejamento de projeto do seu setor (setor lido do cadastro do projeto, nunca do corpo da requisição)
    if (dados.idProjeto) {
      const projDoPlano = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === dados.idProjeto);
      if (projDoPlano && negarSeOutroSetor(req, res, projDoPlano.Setor)) return;
      if (!projDoPlano && restricaoDeSetor(req.user) !== null) return res.status(404).json({ error: 'Não encontrado.' });
    } else if (restricaoDeSetor(req.user) !== null) {
      return res.status(400).json({ error: 'Informe o projeto do planejamento.' });
    }
    const planoExistente = dados.idProjeto ? await db.findOne('Planejamentos', (p) => p.ID_Projeto === dados.idProjeto) : null;
    const regras = regrasDoPlano(planoExistente ? (planoExistente.Criado_Em || '1900-01-01') : null); // plano que já existe sem data legível = regra antiga
    const totais = calcularTotais(dados, regras);

    // Valida se medições somam 100%
    const medicoes = dados.medicoes || [];
    const somaMedicoes = medicoes.reduce((s, m) => s + parseBR(m.percentual), 0);
    const status = dados.status || 'Rascunho';
    // Aprovado só nasce em /aprovar (teto, comentário e perfil conferidos lá). Corpo do cliente não aprova plano.
    if (!statusPermitidoNoCorpo(status)) {
      return res.status(400).json({ error: `Status "${status}" não pode ser enviado aqui. Use Rascunho ou Pendente Aprovação. O plano só passa a Aprovado quando outra pessoa autorizada o aprova em Aprovações. Nada foi gravado.`, codigo: 'STATUS_INVALIDO' });
    }

    // ── Validações que só bloqueiam ao submeter para aprovação ───────────────
    // temRessalva=true indica que o Gerente reconheceu os desvios PAR e forneceu justificativa
    const enviadoComRessalva = dados.temRessalva === true && dados.justificativaRessalva && dados.justificativaRessalva.trim().length > 0;

    if (status !== 'Rascunho') {
      if (Math.abs(somaMedicoes - 100) > 0.01 && medicoes.length > 0) {
        return res.status(400).json({
          error: `A soma das medições deve ser exatamente 100%. Atual: ${somaMedicoes.toFixed(2)}%`,
          codigo: 'MEDICOES_SEM_100',
        });
      }

      const confMed = conferirMedicoesContrato(dados);
      if (!confMed.ok) {
        return res.status(400).json({
          error: mensagemMedicoesContrato(confMed),
          codigo: 'MEDICOES_DIFERENTES_DO_CONTRATO',
          valorContrato: confMed.contrato, somaMedicoes: confMed.soma, diferenca: confMed.diferenca,
        });
      }

      if (totais.margemAbaixoMinimo && !enviadoComRessalva) {
        return res.status(400).json({
          error: `Margem de lucro (${totais.lucroPerc.toFixed(1)}%) está abaixo do mínimo obrigatório de ${regras.margemMinima}%. Ajuste os custos antes de enviar para aprovação.`,
          codigo: 'MARGEM_ABAIXO_MINIMO',
          margemAtual: totais.lucroPerc,
          margemMinima: regras.margemMinima,
        });
      }

      if (totais.custoProducaoUltrapassou && !enviadoComRessalva) {
        return res.status(400).json({
          error: `Custo de produção (${totais.custoProducaoPerc.toFixed(1)}%) ultrapassa o teto de ${regras.tetoCustoProducao}%. Revise terceirizados, equipe e despesas.`,
          codigo: 'CUSTO_PRODUCAO_ULTRAPASSOU',
          custoAtual: totais.custoProducaoPerc,
          tetoPermitido: regras.tetoCustoProducao,
        });
      }

      if (totais.despesasGeraisUltrapassou && !enviadoComRessalva) {
        return res.status(400).json({
          error: `Despesas gerais (${totais.percDespesasGerais.toFixed(1)}% do contrato) ultrapassam a Reserva de Contingência de ${regras.tetoDespesasGerais}%. Revise as despesas gerais ou use a justificativa de ressalva.`,
          codigo: 'DESPESAS_GERAIS_ULTRAPASSOU',
          percAtual: totais.percDespesasGerais,
          tetoPermitido: regras.tetoDespesasGerais,
        });
      }

      if ((totais.terceirosUltrapassouTeto || totais.itensAcimaDoRef.length > 0) && !enviadoComRessalva) {
        const bypasAutorizado = dados.bypassDiretoria === true;
        const ehDiretoria = podeDecidirPlanejamento(req.user); // perfil cadastrado: Financeiro e Diretoria entram como Admin no token
        if (!bypasAutorizado || !ehDiretoria) {
          return res.status(400).json({
            error: totais.terceirosUltrapassouTeto
              ? `Terceirizados em ${totais.percTerceiros.toFixed(1)}% do contrato (limite: ${TETO_TERCEIROS_PERC}%). Requer autorização da Diretoria com justificativa.`
              : `Terceirizado acima de ${LIMITE_ITEM_SOBRE_REF_PERC}% do valor de referência: ${totais.itensAcimaDoRef.map((i) => i.servico || 'sem nome').join(', ')}. Requer autorização da Diretoria com justificativa.`,
            codigo: 'TERCEIROS_REQUER_BYPASS',
            percAtual: totais.percTerceiros,
            tetoPermitido: TETO_TERCEIROS_PERC,
            itensAcimaDoRef: totais.itensAcimaDoRef,
            requerBypass: true,
          });
        }
        if (!dados.justificativaBypass || dados.justificativaBypass.trim().length < 20) {
          return res.status(400).json({
            error: 'Justificativa de bypass obrigatória (mínimo 20 caracteres).',
            codigo: 'BYPASS_SEM_JUSTIFICATIVA',
          });
        }
      }
    }

    // Verifica se já existe planejamento para o projeto
    const existing = await db.findOne('Planejamentos', (p) => p.ID_Projeto === dados.idProjeto);
    if (existing && existing.Status === 'Arquivado') return res.status(409).json({ error: 'Este planejamento está arquivado. A Diretoria precisa restaurá-lo antes de qualquer alteração.', codigo: 'PLANEJAMENTO_ARQUIVADO' });
    // Centro de custo já ligado ao OPP não muda mais (decisão do Beto, 03/12/2026): replanejamento ou tela antiga não trocam nome nem ID.
    Object.assign(dados, aplicarTravaCentroCusto(dados, existing));
    const planData = {
      ID: existing?.ID || uuidv4(),
      ID_Projeto: dados.idProjeto || '',
      Nome_Projeto: dados.nomeProjeto || '',
      Cliente: dados.cliente || '',
      Nr_Contrato_OS: dados.nrContratoOS || '',
      // A O.S. não se digita no planejamento (Beto, 04/12/2026): nasce na aprovação (criarOSDoPlano) ou se liga na tela Vincular O.S.,
      // que aplica a regra "um centro de custo, uma O.S.". Aqui só se preserva o que já está gravado, inclusive quando o corpo vem vazio.
      Nr_OS_OPP: existing?.Nr_OS_OPP || '',
      // Vínculo confirmado com o centro de custo real do OPP (escolhido numa
      // lista, não digitado) — fonte confiável usada no Baseline x Real, nas
      // Medições e no Dashboard Financeiro. Preserva o valor existente quando
      // o formulário não manda nada (ex.: telas antigas em cache).
      ID_Centro_Custo_OPP: dados.idCentroCustoOpp || existing?.ID_Centro_Custo_OPP || '',
      Resp_Planejamento: dados.respPlanejamento || '',
      Resp_Aprovacao: dados.respAprovacao || '',
      Setor: dados.setor || '',
      Tipologia: dados.tipologia || '',
      Empresa: dados.empresa || '',
      Link_ClickUp: dados.linkClickUp || '',
      // formatarBR(parseBR(...)), não String() — ver comentário na definição
      // de parseBR/formatarBR acima. String(numero) grava em formato EN
      // quando o valor tem centavos, e isso é a causa raiz do bug de
      // valores inflados em 100x (confirmado 21/10/2026). parseBR() antes
      // de formatarBR() normaliza tanto um número vindo direto do frontend
      // quanto um texto herdado (BR ou EN) que caia aqui por engano.
      Valor_Contrato: formatarBR(parseBR(dados.valorContrato || 0)),
      Impostos_Perc: String(dados.impostosPerc || 16.33),
      Taxa_Adm_Perc: String(dados.taxaAdmPerc || 12),
      Comissao_Perc: String(COMISSAO_FIXA_PERC),
      Data_Inicio_OS: dados.dataInicioOS || '',
      Data_OS_Externa: dados.dataOsExterna || '',
      Data_Entrega_Contrato: dados.dataEntregaContrato || '',
      Data_Entrega_Planejada: dados.dataEntregaPlanejada || '',
      Status: status,
      Justificativa: dados.justificativa || '',
      // Quem criou fica gravado só na primeira vez (decisão do Beto, 30/11/2026): salvar de novo não troca o criador.
      Criado_Por: existing?.Criado_Por || req.user.id,
      Criado_Em: existing ? (existing.Criado_Em || '') : new Date().toISOString(),
      Aprovado_Por: existing?.Aprovado_Por || '',
      Aprovado_Em: existing?.Aprovado_Em || '',
      Dados_JSON: JSON.stringify(dadosSeguros(dados, existing)),
    };

    if (existing) {
      // Guarda snapshot do estado aprovado antes da primeira edição (para rollback de replanejamento rejeitado)
      if (existing.Status === 'Aprovado' && !existing.Snapshot_Anterior) {
        planData.Snapshot_Anterior = existing.Dados_JSON;
      } else {
        planData.Snapshot_Anterior = existing.Snapshot_Anterior || '';
      }
      await db.updateRowById('Planejamentos', 'ID', existing.ID, planData);
    } else {
      await db.insertRow('Planejamentos', planData);
    }

    // Atualiza status do projeto
    if (dados.idProjeto) {
      const project = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === dados.idProjeto);
      if (project) {
        await db.updateRowById('Projetos_Contratos', 'ID_Projeto', dados.idProjeto, {
          ...project,
          Status: project.Status, // mantém status do ClickUp, não sobrescreve
          // Mesma correção do Valor_Contrato acima: nunca String() direto.
          // Rascunho com o contrato apagado (ou 0,00) não pode zerar o valor do cadastro: só atualiza com valor maior que zero.
          Valor_Global: valorGlobalParaGravar(dados.valorContrato, project.Valor_Global),
          Atualizado_Em: new Date().toISOString(),
        });
      }
    }

    // ── Avisa coordenação/diretoria que o planejamento foi encaminhado ──────
    // Dispara só numa transição real pra "Pendente Aprovação" — evita
    // duplicar alerta a cada autosave de rascunho com o mesmo status.
    if (status === 'Pendente Aprovação' && existing?.Status !== 'Pendente Aprovação') {
      try {
        await createAlert({
          tipo: 'PLANEJAMENTO_PENDENTE_APROVACAO',
          idProjeto: planData.ID_Projeto,
          mensagem: `"${planData.Nome_Projeto}" foi encaminhado por ${req.user.nome} e está aguardando aprovação.`,
          nivel: 'warning',
          setorDestino: ['Coordenador', 'Diretoria', 'Admin'],
        });
      } catch (e) { console.error('[Planejamento] Falha ao criar alerta de encaminhamento:', e.message); }

      try {
        const clickup = require('../services/clickupService');
        const taskId = await criarOuAcharTarefaNotificacao(planData);
        if (taskId) {
          const msg = `⏳ Planejamento Financeiro encaminhado para aprovação no Sistema PAR\n\nProjeto: ${planData.Nome_Projeto}\nEncaminhado por: ${req.user.nome}\nData: ${new Date().toLocaleDateString('pt-BR')}`;
          // Menciona o Diretor e o P.O. do setor do projeto (lista fixa em
          // SETOR_PESSOAS) — mais simples e confiável do que casar por e-mail.
          const pessoas = SETOR_PESSOAS[planData.Setor] || {};
          const nomes = [pessoas.diretor, pessoas.po].filter(Boolean);
          await clickup.criarComentarioComMencoes(taskId, msg, { nomes });
          console.log(`[Planejamento] Comentário ClickUp (encaminhado) criado na tarefa ${taskId}`);
        } else {
          console.log(`[Planejamento] "${planData.Nome_Projeto}" encaminhado, mas sem vínculo com o ClickUp — não comentei nada.`);
        }
      } catch (errCU) { console.error('[Planejamento] Falha ao comentar no ClickUp (não bloqueante):', errCU.message); }
    }

    const avisos = camposDescartados(dados).map((c) => `O campo "${c}" enviado foi ignorado e NÃO foi gravado: ele só é definido pelo servidor, na aprovação.`);
    res.status(existing ? 200 : 201).json({ ...planData, totais, ...(avisos.length ? { avisos } : {}) });
  } catch (err) {
    next(err);
  }
});

async function handleAprovar(req, res, next, acaoForced) {
  try {
    const plan = await db.findOne('Planejamentos', (p) => p.ID === req.params.id);
    if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });
    if (await negarPlanoDeOutroSetor(req, res, plan)) return;

    const acao = acaoForced || req.body.acao || 'aprovar';
    const comentario = req.body.comentario || req.body.justificativa || '';

    // PO inicia replanejamento: qualquer cargo pode fazer. Libera a edição na
    // hora — não passa mais por um gate de pré-aprovação da diretoria. O chef
    // só entra no fim, quando o PO encaminhar o replanejamento editado pra
    // aprovação (mesmo fluxo de "Encaminhar para Aprovação" normal).
    if (acao === 'replanejamento') {
      if (negarSeNaoPodeReabrir(req, res)) return;
      if (plan.Status !== 'Aprovado') {
        return res.status(409).json({ error: 'Somente planejamentos "Aprovados" podem ser replanejados.' });
      }
      // Guarda snapshot do estado aprovado, pra referência/auditoria (não é
      // mais usado pra rollback automático, já que não há mais rejeição do
      // pedido de replanejamento em si).
      const snapshot = plan.Snapshot_Anterior || plan.Dados_JSON || '';
      const updated = {
        ...plan,
        Status: 'Em Elaboração',
        Comentario_Aprovacao: comentario,
        Justificativa_Replanejamento: comentario,
        Snapshot_Anterior: snapshot,
      };
      await db.updateRowById('Planejamentos', 'ID', plan.ID, updated);
      // Avisa a diretoria que o replanejamento começou (ciência, não é mais
      // uma aprovação pendente).
      try {
        await createAlert({
          tipo: 'REPLANEJAMENTO_SOLICITADO',
          idProjeto: plan.ID_Projeto,
          mensagem: `Replanejamento iniciado para "${plan.Nome_Projeto}" por ${req.user.nome}. Justificativa: ${comentario || '(sem justificativa)'}`,
          nivel: 'info',
          setorDestino: ['Diretoria', 'Admin'],
        });
      } catch (e) { console.error('[Replanejamento] Falha ao criar alerta:', e.message); }
      return res.json({ ok: true, message: 'Replanejamento iniciado. Planejamento liberado para edição.' });
    }

    // Legado: aprova um pedido de replanejamento que ficou pendente antes
    // dessa mudança de fluxo (novos pedidos já liberam a edição na hora, ver
    // acao==='replanejamento' acima).
    if (acao === 'aprovar_replanejamento') {
      if (!podeDecidirPlanejamento(req.user)) {
        return res.status(403).json({ error: 'Somente Diretoria pode aprovar o replanejamento.' });
      }
      if (plan.Status !== 'Pendente Replanejamento') {
        return res.status(409).json({ error: 'Planejamento não está aguardando replanejamento.' });
      }
      const updated = {
        ...plan,
        Status: 'Em Elaboração',
        Aprovado_Por: req.user.nome,
        Aprovado_Em: new Date().toISOString(),
        Snapshot_Anterior: '', // Limpa snapshot — alterações foram aprovadas
      };
      await db.updateRowById('Planejamentos', 'ID', plan.ID, updated);
      try {
        await createAlert({
          tipo: 'REPLANEJAMENTO_APROVADO',
          idProjeto: plan.ID_Projeto,
          mensagem: `Replanejamento de "${plan.Nome_Projeto}" aprovado por ${req.user.nome}. Planejamento liberado para edição.`,
          nivel: 'info',
          setorDestino: ['PO', 'Coordenador'],
        });
      } catch (e) { console.error('[Replanejamento] Falha ao criar alerta:', e.message); }
      return res.json({ ok: true, message: 'Replanejamento aprovado. Planejamento liberado para edição.' });
    }

    // Legado: rejeita um pedido de replanejamento que ficou pendente antes
    // dessa mudança de fluxo (restaura o estado aprovado anterior)
    if (acao === 'rejeitar_replanejamento') {
      if (!podeDecidirPlanejamento(req.user)) {
        return res.status(403).json({ error: 'Somente Diretoria pode rejeitar o replanejamento.' });
      }
      if (plan.Status !== 'Pendente Replanejamento') {
        return res.status(409).json({ error: 'Planejamento não está aguardando replanejamento.' });
      }
      // Restaura Dados_JSON do snapshot (estado antes das alterações propostas)
      const updated = {
        ...plan,
        Status: 'Aprovado',
        Dados_JSON: plan.Snapshot_Anterior || plan.Dados_JSON,
        Snapshot_Anterior: '',
        Justificativa_Replanejamento: '',
        Comentario_Aprovacao: comentario || '',
      };
      await db.updateRowById('Planejamentos', 'ID', plan.ID, updated);
      try {
        await createAlert({
          tipo: 'REPLANEJAMENTO_REJEITADO',
          idProjeto: plan.ID_Projeto,
          mensagem: `Replanejamento de "${plan.Nome_Projeto}" rejeitado por ${req.user.nome}.${comentario ? ' Motivo: ' + comentario : ''} Planejamento restaurado ao estado aprovado.`,
          nivel: 'error',
          setorDestino: ['PO', 'Coordenador'],
        });
      } catch (e) { console.error('[Replanejamento] Falha ao criar alerta:', e.message); }
      return res.json({ ok: true, message: 'Replanejamento rejeitado. Planejamento restaurado ao estado aprovado anterior.' });
    }

    // Se o plano está Aprovado, trata como início de replanejamento (libera
    // edição direto, sem gate de pré-aprovação — mesmo comportamento do
    // acao==='replanejamento' acima).
    if (plan.Status === 'Aprovado') {
      if (negarSeNaoPodeReabrir(req, res)) return;
      const snapshot = plan.Snapshot_Anterior || plan.Dados_JSON || '';
      const updated = { ...plan, Status: 'Em Elaboração', Comentario_Aprovacao: comentario, Justificativa_Replanejamento: comentario, Snapshot_Anterior: snapshot };
      await db.updateRowById('Planejamentos', 'ID', plan.ID, updated);
      return res.json({ ok: true, message: 'Replanejamento iniciado. Planejamento liberado para edição.' });
    }

    // Legado: planejamentos que ficaram em "Pendente Replanejamento" de antes
    // dessa mudança — mantém a liberação via aprovação da diretoria pra não
    // travar quem já estava nesse status.
    if (plan.Status === 'Pendente Replanejamento') {
      if (!podeDecidirPlanejamento(req.user)) {
        return res.status(403).json({ error: 'Somente Diretoria pode aprovar o replanejamento.' });
      }
      const updated = { ...plan, Status: 'Em Elaboração', Aprovado_Por: req.user.nome, Aprovado_Em: new Date().toISOString(), Snapshot_Anterior: '' };
      await db.updateRowById('Planejamentos', 'ID', plan.ID, updated);
      return res.json({ ok: true, message: 'Replanejamento aprovado. Planejamento liberado para edição.' });
    }

    if (plan.Status !== 'Pendente Aprovação') {
      return res.status(409).json({ error: `Planejamento está em status "${plan.Status}". Somente "Pendente Aprovação" pode ser aprovado.` });
    }

    if (!['aprovar', 'rejeitar'].includes(acao)) {
      return res.status(400).json({ error: 'Campo "acao" deve ser "aprovar" ou "rejeitar".' });
    }

    // Só a Diretoria cadastrada aprova ou rejeita planejamento (decisão do Beto, 01/12/2026). Replanejamento iniciado por PO é outro caminho, acima.
    if (negarSeNaoDiretoria(req, res)) return;

    // Quem criou o plano não o aprova (decisão do Beto, 30/11/2026); Diretoria e Admin cadastrado ficam de fora da regra.
    // Sem o centro de custo do OPP o plano não liga ao financeiro e a conferência diária não casa por vínculo (decisão de 25/11/2026).
    let vinculoOppPendente = false;
    let osNaoCriadaMotivo = ''; // preenchido na aprovação quando o Par não cria nem liga a O.S. (o Financeiro é avisado)
    if (acao === 'aprovar' && !temCentroDeCusto(plan)) {
      // Regra do Beto (03/12/2026): aprovar exige só o NOME padrão do centro de custo. O Financeiro cria o centro de custo no OPP
      // depois da aprovação; se o nome já existir lá (igual e único), o servidor liga o ID agora, senão fica pendente e o Par avisa o Financeiro.
      const nomeCC = nomeDoCentroDeCusto(plan);
      if (!nomeCC) {
        return res.status(409).json({ error: 'Este planejamento não tem o nome do centro de custo. Informe o nome padrão do centro de custo no planejamento e envie de novo para aprovação. Nada foi aprovado.', codigo: 'SEM_CENTRO_DE_CUSTO' });
      }
      let listaCC = null;
      try {
        const { oppRequest } = require('../services/oppService');
        const r = await oppRequest('GET', '/centros-custo?limit=500');
        listaCC = Array.isArray(r) ? r : (r?.data || []);
      } catch (e) {
        console.error('[Aprovação] OPP indisponível para ligar o centro de custo (segue pendente):', e.message);
      }
      const achado = listaCC ? resolverCentroDeCusto(listaCC, nomeCC) : { ok: false, motivo: 'OPP_INDISPONIVEL' };
      if (achado.ok) {
        const emUso = planoQueUsaOCentroDeCusto(await db.findRows('Planejamentos', (p) => p.ID_Projeto !== plan.ID_Projeto), achado.id, plan.ID_Projeto);
        if (emUso) {
          return res.status(409).json({ error: `O centro de custo "${nomeCC}" (ID ${achado.id}) já está ligado ao planejamento "${emUso.Nome_Projeto}". Dois planejamentos não podem usar o mesmo centro de custo: corrija o nome neste planejamento e envie de novo para aprovação. Nada foi aprovado.`, codigo: 'CENTRO_DE_CUSTO_EM_USO' });
        }
        plan.ID_Centro_Custo_OPP = achado.id;
      } else if (achado.motivo === 'AMBIGUO') {
        return res.status(409).json({ error: `Há mais de um centro de custo com o nome "${nomeCC}" no OPP. Corrija o nome no planejamento, igual ao do OPP, e envie de novo para aprovação. Nada foi aprovado.`, codigo: 'SEM_CENTRO_DE_CUSTO' });
      } else {
        vinculoOppPendente = true;
      }
    }

    if (acao === 'aprovar') {
      let dadosMed = {};
      try { dadosMed = JSON.parse(plan.Dados_JSON || '{}'); } catch { dadosMed = {}; }
      const confMed = conferirMedicoesContrato(dadosMed);
      if (!confMed.ok) {
        return res.status(409).json({ error: mensagemMedicoesContrato(confMed).replace('antes de enviar para aprovação', 'e reenvie o plano'), codigo: 'MEDICOES_DIFERENTES_DO_CONTRATO', valorContrato: confMed.contrato, somaMedicoes: confMed.soma, diferenca: confMed.diferenca });
      }
    }

    if (acao === 'aprovar' && bloqueiaAutoAprovacao(plan, req.user)) {
      return res.status(403).json({ error: 'Você criou este planejamento e não pode aprová-lo. Peça a outra pessoa ou à Diretoria.', codigo: 'AUTO_APROVACAO' });
    }

    // Terceirizar mais de 20% do valor do contrato: só a Diretoria aprova, com justificativa (decisão do Beto, 29/11/2026).
    // A autorização fica gravada no planejamento e é o que tira o alerta de teto e libera o módulo Terceirizados.
    let dadosDoPlano = {};
    try { dadosDoPlano = JSON.parse(plan.Dados_JSON || '{}'); } catch { dadosDoPlano = {}; }
    if (acao === 'aprovar') {
      const totaisAprov = calcularTotais(dadosDoPlano, regrasDoPlano(plan.Criado_Em || '1900-01-01'));
      if (totaisAprov.terceirosUltrapassouTeto) {
        if (!perfilPodeAutorizarTeto(req.user)) {
          return res.status(403).json({
            error: `Terceirizados em ${totaisAprov.percTerceiros.toFixed(1)}% do contrato (limite: ${TETO_TERCEIROS_PERC}%). Só a Diretoria pode aprovar, com justificativa.`,
            codigo: 'TETO_SO_DIRETORIA',
          });
        }
        if (String(comentario).trim().length < 20) {
          return res.status(400).json({
            error: `Terceirizados em ${totaisAprov.percTerceiros.toFixed(1)}% do contrato (limite: ${TETO_TERCEIROS_PERC}%). A justificativa da Diretoria é obrigatória (mínimo 20 caracteres).`,
            codigo: 'TETO_REQUER_JUSTIFICATIVA_DIRETORIA',
          });
        }
        dadosDoPlano._autorizacaoTeto = {
          por: req.user.nome, perfil: req.user.perfilCadastro || req.user.perfil, em: new Date().toISOString(),
          justificativa: String(comentario).trim(), percTerceiros: totaisAprov.percTerceiros, totalTerceiros: totaisAprov.totalTerceiros,
        };
      } else if (dadosDoPlano._autorizacaoTeto) {
        delete dadosDoPlano._autorizacaoTeto; // voltou para dentro do limite: a autorização antiga não vale mais
      }
    }

    const novoStatus = acao === 'aprovar' ? 'Aprovado' : 'Rejeitado';
    const updated = {
      ...plan,
      Status: novoStatus,
      Aprovado_Por: req.user.nome,
      Aprovado_Em: new Date().toISOString(),
      Comentario_Aprovacao: comentario || '',
      ...(acao === 'aprovar' ? { Dados_JSON: JSON.stringify(dadosDoPlano) } : {}),
    };

    await db.updateRowById('Planejamentos', 'ID', plan.ID, updated);

    // ── Trava baseline automaticamente ao aprovar ───────────────────────────
    if (acao === 'aprovar') {
      try {
        let dados = {};
        try { dados = JSON.parse(updated.Dados_JSON || '{}'); } catch {}
        if (!dados._baseline?.travado) {
          // Mesmo parser dual-formato do parseBR() acima — lê BR e EN corretamente.
    const parseBRLocal = (v) => {
      return parseDinheiro(v);
    };
          const equipe = dados.equipe || [];
          const medicoes = dados.medicoes || [];
          const versaoAnterior = dados._baseline?.versao || 0;
          const versaoNova = versaoAnterior + 1;
          const baseline = {
            travado: true, travadoEm: new Date().toISOString(),
            travadoPor: req.user.nome, travadoPorId: req.user.id,
            versao: versaoNova, versaoLabel: `Versão ${versaoNova}`,
            dataInicioOS: dados.dataInicioOS || plan.Data_Inicio_OS || '',
            dataEntregaContrato: dados.dataEntregaContrato || plan.Data_Entrega_Contrato || '',
            dataEntregaPlanejada: dados.dataEntregaPlanejada || plan.Data_Entrega_Planejada || '',
            horasPorColaborador: equipe.map((e) => ({ colaborador: e.colaborador || e.nome || '', horasEstimadas: parseNumero(e.horas || 0), mediaHora: parseNumero(e.mediaHora || 0), custoEstimado: parseNumero(e.mediaHora || 0) * parseNumero(e.horas || 0) })),
            totalHorasEstimadas: equipe.reduce((s, e) => s + parseNumero(e.horas || 0), 0),
            totalCustoEquipe: equipe.reduce((s, e) => s + (parseNumero(e.mediaHora || 0) * parseNumero(e.horas || 0)), 0),
            medicoes: medicoes.map((m) => ({ etapa: m.etapa || m.nome || '', percentual: parseBRLocal(m.percentual || 0), valor: parseBRLocal(m.valor || 0), dataPrevisao: m.dataPrevisao || m.data_previsao || '' })),
            terceirizados: (dados.terceirizados || []).map((t) => ({ descricao: t.descricao || t.servico || t.nome || '', custo: parseBRLocal(t.custo), fornecedor: t.fornecedor || '' })),
            despesas: (dados.despesas || []).map((d) => ({ descricao: d.descricao || '', valor: parseBRLocal(d.valor || 0) })),
            valorContrato: parseBRLocal(dados.valorContrato || plan.Valor_Contrato || 0),
            impostosPerc: parseBRLocal(dados.impostosPerc || plan.Impostos_Perc || 16.33),
            taxaAdmPerc: parseBRLocal(dados.taxaAdmPerc || plan.Taxa_Adm_Perc || 12),
            comissaoPerc: COMISSAO_FIXA_PERC,
          };
          const historicoBaselines = dados._historicoBaselines || [];
          if (dados._baseline) historicoBaselines.push({ ...dados._baseline, arquivadoEm: new Date().toISOString() });
          const dadosAtualizados = { ...dados, _baseline: baseline, _historicoBaselines: historicoBaselines };
          await db.updateRowById('Planejamentos', 'ID', plan.ID, { ...updated, Dados_JSON: JSON.stringify(dadosAtualizados) });
          console.log(`[Aprovação] Baseline ${baseline.versaoLabel} travada automaticamente para ${plan.Nome_Projeto}`);
        }
      } catch (errBaseline) {
        console.error('[Aprovação] Falha ao travar baseline automaticamente (não bloqueante):', errBaseline.message);
      }
    }

    // Atualiza status do projeto se aprovado
    if (acao === 'aprovar' && plan.ID_Projeto) {
      const project = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === plan.ID_Projeto);
      if (project) {
        await db.updateRowById('Projetos_Contratos', 'ID_Projeto', plan.ID_Projeto, {
          ...project, Status: 'Planejado', Atualizado_Em: new Date().toISOString(),
        });
      }

      // ── Cria O.S. no OPP automaticamente ao aprovar ────────────────────
      // Só cria se este planejamento ainda não tem uma O.S. vinculada —
      // sem essa checagem, toda reaprovação de replanejamento (que passa
      // de novo por este mesmo bloco) criava uma O.S. DUPLICADA no OPP.
      if (!plan.Nr_OS_OPP) {
      try {
        const opp = require('../services/oppService');
        // Antes de criar, olha o OPP: se o Financeiro já lançou a O.S. e os títulos no centro de custo do projeto, liga essa O.S.
        // em vez de criar outra (Beto, 04/12/2026). Só lê o OPP quando o plano já tem centro de custo ligado.
        let titulosOPP = [];
        if (idCentroDoPlano(plan)) {
          try {
            titulosOPP = await lerTitulosParaDecidir(opp.oppRequest);
          } catch (errLeitura) {
            console.error('[Aprovação] Não deu para conferir a O.S. no OPP (não cria nem liga):', errLeitura.message);
            titulosOPP = null;
          }
        }
        const decisao = decidirOSNaAprovacao(plan, titulosOPP);
        if (decisao.acao === 'ligar') {
          await db.updateRowById('Planejamentos', 'ID', plan.ID, { ...updated, Nr_OS_OPP: String(decisao.os) });
          console.log(`[Aprovação] O.S. OPP #${decisao.os} já existia nos títulos do centro de custo de ${plan.Nome_Projeto}: ligada, não criada.`);
        } else if (decisao.acao === 'nao-criar') {
          osNaoCriadaMotivo = decisao.motivo;
          console.warn(`[Aprovação] O.S. não criada para ${plan.Nome_Projeto}: ${decisao.motivo}. O Financeiro liga na tela Vincular O.S.`);
        } else {
          const projeto = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === plan.ID_Projeto);
          const osResult = await opp.criarOSDoPlano(plan, projeto);
          const osId = osResult?.id_ordem || osResult?.id_os || osResult?.id || osResult?.codigo_os || '';
          if (osId) {
            // Salva o ID da O.S. no planejamento
            await db.updateRowById('Planejamentos', 'ID', plan.ID, {
              ...updated,
              Nr_OS_OPP: String(osId),
            });
            console.log(`[Aprovação] O.S. OPP #${osId} criada para ${plan.Nome_Projeto}`);
          }
        }
      } catch (errOpp) {
        // Não bloqueia a aprovação se o OPP falhar — só registra
        console.error('[Aprovação] Falha ao criar O.S. no OPP (não bloqueante):', errOpp.message);
      }
      } else {
        console.log(`[Aprovação] O.S. OPP já existe (#${plan.Nr_OS_OPP}) para ${plan.Nome_Projeto} — não recriando.`);
      }
    }

    // ── Notifica no ClickUp (comentário na tarefa fixa de notificações do
    // projeto) — aprovado e rejeitado, pro P.O. do setor saber sem precisar
    // entrar no PAR ──────────────────────────────────────────────────────
    try {
      const clickup = require('../services/clickupService');
      const taskId = await criarOuAcharTarefaNotificacao(plan);
      if (taskId) {
        let msg;
        if (acao === 'aprovar') {
          const valor = (() => {
            try {
              const d = JSON.parse(plan.Dados_JSON || '{}');
              const v = d._baseline?.valorContrato || d.valorContrato || 0;
              return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
            } catch { return ''; }
          })();
          msg = `✅ Planejamento Financeiro aprovado no Sistema PAR\n\nProjeto: ${plan.Nome_Projeto}${valor ? `\nValor: ${valor}` : ''}\nAprovado por: ${req.user.nome}\nData: ${new Date().toLocaleDateString('pt-BR')}`;
        } else {
          msg = `❌ Planejamento Financeiro rejeitado no Sistema PAR\n\nProjeto: ${plan.Nome_Projeto}\nRejeitado por: ${req.user.nome}${comentario ? `\nMotivo: ${comentario}` : ''}\nData: ${new Date().toLocaleDateString('pt-BR')}`;
        }
        // Menciona o P.O. do setor do projeto (lista fixa em SETOR_PESSOAS).
        const pessoas = SETOR_PESSOAS[plan.Setor] || {};
        const nomes = [pessoas.po].filter(Boolean);
        await clickup.criarComentarioComMencoes(taskId, msg, { nomes });
        console.log(`[Aprovação] Comentário ClickUp (${novoStatus}) criado na tarefa ${taskId}`);
      } else {
        console.log(`[Aprovação] "${plan.Nome_Projeto}" ${novoStatus}, mas sem vínculo com o ClickUp — não comentei nada.`);
      }
    } catch (errCU) {
      console.error('[Aprovação] Falha ao comentar no ClickUp (não bloqueante):', errCU.message);
    }

    // ── Avisa o PO que a decisão saiu (aprovado ou rejeitado) ───────────────
    try {
      await createAlert({
        tipo: acao === 'aprovar' ? 'PLANEJAMENTO_APROVADO' : 'PLANEJAMENTO_REJEITADO',
        idProjeto: plan.ID_Projeto,
        mensagem: acao === 'aprovar'
          ? `"${plan.Nome_Projeto}" foi aprovado por ${req.user.nome}.`
          : `"${plan.Nome_Projeto}" foi rejeitado por ${req.user.nome}.${comentario ? ' Motivo: ' + comentario : ''}`,
        nivel: acao === 'aprovar' ? 'info' : 'error',
        setorDestino: ['PO', 'Coordenador'],
      });
    } catch (e) { console.error('[Aprovação] Falha ao criar alerta de decisão:', e.message); }

    if (vinculoOppPendente) {
      try {
        const jaTem = (await db.findRows('Alertas', (x) => x.Tipo_Alerta === 'CENTRO_CUSTO_OPP_PENDENTE' && x.ID_Projeto === plan.ID_Projeto && x.Status === 'ativo')).length > 0;
        if (!jaTem) await createAlert({
          tipo: 'CENTRO_CUSTO_OPP_PENDENTE',
          idProjeto: plan.ID_Projeto,
          mensagem: `"${plan.Nome_Projeto}" foi aprovado. Criar no OPP o centro de custo "${nomeDoCentroDeCusto(plan)}", com este nome exato. O Par liga sozinho na conferência das 06h30 do dia seguinte.`,
          nivel: 'warning',
          setorDestino: ['Financeiro'],
        });
      } catch (e) { console.error('[Aprovação] Falha ao avisar o Financeiro do centro de custo pendente:', e.message); }
    }

    if (osNaoCriadaMotivo) {
      try {
        const jaTem = (await db.findRows('Alertas', (x) => x.Tipo_Alerta === 'OS_OPP_NAO_CRIADA' && x.ID_Projeto === plan.ID_Projeto && x.Status === 'ativo')).length > 0;
        if (!jaTem) await createAlert({
          tipo: 'OS_OPP_NAO_CRIADA',
          idProjeto: plan.ID_Projeto,
          mensagem: `"${plan.Nome_Projeto}" foi aprovado sem O.S.: o Par não criou nem ligou nenhuma, para não duplicar no OPP. Motivo: ${osNaoCriadaMotivo}. Ligue a O.S. certa na tela Vincular O.S. (ou crie no OPP, se ainda não existe).`,
          nivel: 'warning',
          setorDestino: ['Financeiro'],
        });
      } catch (e) { console.error('[Aprovação] Falha ao avisar o Financeiro da O.S. não criada:', e.message); }
    }

    console.log(`[Aprovação] Planejamento ${plan.ID} ${novoStatus} por ${req.user.nome}`);
    registrarAuditoria({
      tabela: 'Planejamentos',
      acao: acao === 'aprovar' ? 'APROVACAO' : 'REJEICAO',
      idRegistro: plan.ID,
      nomeRegistro: plan.Nome_Projeto,
      dadosAntes: { Status: plan.Status },
      dadosDepois: { Status: novoStatus },
      usuario: req.user,
    });
    res.json(vinculoOppPendente ? { ...updated, vinculoOppPendente: true, aviso: 'Aprovado. O centro de custo ainda não existe no OPP: o Financeiro foi avisado para criá-lo com o nome exato.' } : updated);
  } catch (err) {
    next(err);
  }
}

// POST /api/planejamento/:id/aprovar — aprova um planejamento
router.post('/:id/aprovar', authMiddleware, authorize('PO','Financeiro','Coordenador','Diretoria'), (req, res, next) => handleAprovar(req, res, next, 'aprovar'));

// POST /api/planejamento/:id/rejeitar — rejeita um planejamento
router.post('/:id/rejeitar', authMiddleware, authorize('PO','Financeiro','Coordenador','Diretoria'), (req, res, next) => handleAprovar(req, res, next, 'rejeitar'));

// GET /api/planejamento/pendentes — planejamentos aguardando aprovação
router.get('/pendentes/lista', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    if (!['Coordenador', 'Diretoria'].includes(perfilCadastroDe(req.user))) {
      return res.status(403).json({ error: 'Sem permissão.' });
    }
    const all = await db.readSheet('Planejamentos');
    const pendentes = all.filter(p => p.Status === 'Pendente Aprovação');
    res.json(pendentes);
  } catch (err) {
    next(err);
  }
});

// ── POST /api/planejamento/:id/checar-integridade ───────────────────────────
// Checklist de integridade antes de mover para baseline / aprovação
router.get('/:id/checar-integridade', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    const plan = await db.findOne('Planejamentos', (p) => p.ID === req.params.id || p.ID_Projeto === req.params.id);
    if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });
    if (await negarPlanoDeOutroSetor(req, res, plan)) return;

    let dados = {};
    try { dados = JSON.parse(plan.Dados_JSON || '{}'); } catch {}

    const totais = calcularTotais(dados, regrasDoPlano(plan.Criado_Em || '1900-01-01'));
    const medicoes = dados.medicoes || [];
    const equipe = dados.equipe || [];
    const terceirizados = dados.terceirizados || [];

    const somaMedicoes = medicoes.reduce((s, m) => s + parseBR(m.percentual), 0);
    const temDataInicio = !!(dados.dataInicioOS || plan.Data_Inicio_OS);
    const temDataEntrega = !!(dados.dataEntregaContrato || plan.Data_Entrega_Contrato);
    const tarefasGrandes = equipe.filter(e => parseNumero(e.horas || 0) > MAX_HORAS_TAREFA);

    const checklist = [
      { item: `Margem de lucro ≥ ${totais.regras.margemMinima}%`,           ok: !totais.margemAbaixoMinimo,         valor: `${totais.lucroPerc.toFixed(1)}%`,         critico: true  },
      { item: 'Terceirizados ≤ 20% do contrato',  ok: !totais.terceirosUltrapassouTeto,   valor: `${totais.percTerceiros.toFixed(1)}%`,     critico: true  },
      { item: 'Cada terceirizado ≤ 25% do valor de referência', ok: totais.itensAcimaDoRef.length === 0, valor: `${totais.itensAcimaDoRef.length} item(ns) acima`, critico: true  },
      { item: `Custo de produção ≤ ${totais.regras.tetoCustoProducao}%`,          ok: !totais.custoProducaoUltrapassou,   valor: `${totais.custoProducaoPerc.toFixed(1)}%`, critico: true  },
      { item: 'Medições somam 100%',              ok: Math.abs(somaMedicoes - 100) < 0.01, valor: `${somaMedicoes.toFixed(2)}%`,            critico: true  },
      { item: 'Nº ou data da O.S. definido',      ok: temDataInicio,                       valor: dados.dataInicioOS || '—',                critico: false },
      { item: 'Data de entrega definida',         ok: temDataEntrega,                      valor: dados.dataEntregaContrato || '—',         critico: false },
      { item: 'Equipe cadastrada',                ok: equipe.length > 0,                   valor: `${equipe.length} membro(s)`,             critico: false },
      { item: 'Sem tarefas > 16h (particionadas)',ok: tarefasGrandes.length === 0,         valor: `${tarefasGrandes.length} pendente(s)`,  critico: false },
      { item: 'Terceirizados com vínculo',        ok: totais.tercSemVinculo === 0,         valor: `${totais.tercSemVinculo} sem vínculo`,  critico: false },
    ];

    const podeAprovar = checklist.filter(c => c.critico).every(c => c.ok);
    const criticosFalhando = checklist.filter(c => c.critico && !c.ok);

    res.json({ podeAprovar, criticosFalhando, checklist, totais });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/planejamento/:id/baseline ──────────────────────────────────────
// Trava o baseline PAR com versionamento (Versão 1, Versão 2...)
router.post('/:id/baseline', authMiddleware, authorize(...PERFIS.ESCRITA_PLANEJAMENTO), async (req, res, next) => {
  try {
    const plan = await db.findOne('Planejamentos', (p) => p.ID === req.params.id);
    if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });
    if (await negarPlanoDeOutroSetor(req, res, plan)) return;

    // Somente PO, Coordenador ou Diretoria podem travar
    if (!['PO', 'Coordenador', 'Diretoria'].includes(perfilCadastroDe(req.user))) {
      return res.status(403).json({ error: 'Sem permissão para travar o baseline.' });
    }

    let dados = {};
    try { dados = JSON.parse(plan.Dados_JSON || '{}'); } catch {}

    // Verifica se já existe baseline travado
    if (dados._baseline && dados._baseline.travado) {
      return res.status(409).json({
        error: 'Baseline já travado em ' + new Date(dados._baseline.travadoEm).toLocaleString('pt-BR') +
          ' por ' + dados._baseline.travadoPor + '. Um baseline só pode ser travado uma vez.',
      });
    }

    const equipe = dados.equipe || [];
    const medicoes = dados.medicoes || [];

    // Monta o snapshot imutável do planejado
    const baseline = {
      travado: true,
      travadoEm: new Date().toISOString(),
      travadoPor: req.user.nome,
      travadoPorId: req.user.id,

      // Datas planejadas
      dataInicioOS: dados.dataInicioOS || plan.Data_Inicio_OS || '',
      dataEntregaContrato: dados.dataEntregaContrato || plan.Data_Entrega_Contrato || '',
      dataEntregaPlanejada: dados.dataEntregaPlanejada || plan.Data_Entrega_Planejada || '',

      // Horas estimadas por colaborador
      horasPorColaborador: equipe.map((e) => ({
        colaborador: e.colaborador || e.nome || '',
        horasEstimadas: parseNumero(e.horas || e.horas_estimadas || 0),
        mediaHora: parseNumero(e.mediaHora || e.valor_hora || 0),
        custoEstimado: parseNumero(e.mediaHora || 0) * parseNumero(e.horas || 0),
      })),

      // Total de horas estimadas
      totalHorasEstimadas: equipe.reduce((s, e) => s + parseNumero(e.horas || e.horas_estimadas || 0), 0),
      totalCustoEquipe: equipe.reduce((s, e) => s + (parseNumero(e.mediaHora || 0) * parseNumero(e.horas || 0)), 0),

      // Cronograma de medições planejado
      medicoes: medicoes.map((m) => ({
        etapa: m.etapa || m.nome || '',
        percentual: parseBR(m.percentual || 0),
        valor: parseBR(m.valor || 0),
        dataPrevisao: m.dataPrevisao || m.data_previsao || '',
      })),

      // Terceirizados planejados
      terceirizados: (dados.terceirizados || []).map((t) => ({
        descricao: t.descricao || t.servico || t.nome || '',
        custo: parseBR(t.custo),
        fornecedor: t.fornecedor || '',
      })),

      // Despesas gerais planejadas
      despesas: (dados.despesas || []).map((d) => ({
        descricao: d.descricao || '',
        valor: parseBR(d.valor || 0),
      })),

      // Resumo financeiro planejado
      valorContrato: parseBR(dados.valorContrato || plan.Valor_Contrato || 0),
      impostosPerc: parseBR(dados.impostosPerc || plan.Impostos_Perc || 16.33),
      taxaAdmPerc: parseBR(dados.taxaAdmPerc || plan.Taxa_Adm_Perc || 12),
      comissaoPerc: COMISSAO_FIXA_PERC,
    };

    // ── Versionamento de Baseline ─────────────────────────────────────────────
    // Se já existe baseline travado, não bloqueia — cria uma nova versão
    const versaoAnterior = dados._baseline?.versao || 0;
    const versaoNova = versaoAnterior + 1;
    baseline.versao = versaoNova;
    baseline.versaoLabel = `Versão ${versaoNova}`;

    // Guarda histórico de versões anteriores
    const historicoBaselines = dados._historicoBaselines || [];
    if (dados._baseline) {
      historicoBaselines.push({ ...dados._baseline, arquivadoEm: new Date().toISOString() });
    }

    const dadosAtualizados = { ...dados, _baseline: baseline, _historicoBaselines: historicoBaselines };

    await db.updateRowById('Planejamentos', 'ID', plan.ID, {
      ...plan,
      Dados_JSON: JSON.stringify(dadosAtualizados),
    });

    console.log(`[Baseline] ${baseline.versaoLabel} travada por ${req.user.nome} para ${plan.Nome_Projeto}`);

    res.json({
      message: `${baseline.versaoLabel} do baseline PAR travada com sucesso!`,
      baseline,
      versaoAnterior: versaoAnterior > 0 ? versaoAnterior : null,
    });
  } catch (err) {
    next(err);
  }
});

// ── GET /api/planejamento/:id/comparativo ────────────────────────────────────
// Retorna lado a lado: planejado (baseline) vs executado (Log_Horas do ClickUp)
router.get('/:id/comparativo', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    // Aceita tanto o ID do planejamento quanto o ID do projeto
    const plan = await db.findOne('Planejamentos', (p) => p.ID === req.params.id || p.ID_Projeto === req.params.id);
    if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });
    if (await negarPlanoDeOutroSetor(req, res, plan)) return;

    let dados = {};
    try { dados = JSON.parse(plan.Dados_JSON || '{}'); } catch {}

    const baseline = dados._baseline || null;

    // Busca horas, medições, projeto e despesas OPP em paralelo
    const centroCusto = plan.Nr_Contrato_OS || '';
    const [logHoras, medicoesReais, projeto, lancamentosOPP] = await Promise.all([
      db.findRows('Log_Horas', (l) => l.ID_Projeto === plan.ID_Projeto),
      db.findRows('Medicoes', (m) => m.ID_Projeto === plan.ID_Projeto),
      db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === plan.ID_Projeto),
      (async () => {
        try {
          const { oppRequest } = require('../services/oppService');
          // Prioriza o vínculo confirmado (escolhido na lista real do OPP);
          // só cai pro casamento por texto pros planejamentos ainda não
          // vinculados dessa forma.
          let ccId = plan.ID_Centro_Custo_OPP ? String(plan.ID_Centro_Custo_OPP) : null;
          if (!ccId) {
            if (!centroCusto) return [];
            const ccNorm = centroCusto.toLowerCase().trim();
            const todosCC = await oppRequest('GET', '/centros-custo?limit=500');
            const listaCC = Array.isArray(todosCC) ? todosCC : (todosCC?.data || []);
            const cc = listaCC.find(c => {
              const desc = (c.desc_centro_custos || '').toLowerCase().trim();
              return desc === ccNorm || desc.includes(ccNorm) || ccNorm.includes(desc);
            });
            if (!cc) return [];
            ccId = String(cc.id_centro_custos);
          }
          let offset = 0, todos = [];
          while (true) {
            const r = await oppRequest('GET', `/contas-pagar?limit=250&offset=${offset}&lixeira=Nao`);
            const lista = Array.isArray(r) ? r : (r?.data || []);
            if (lista.length === 0) break;
            todos.push(...lista);
            if (lista.length < 250) break;
            offset += 250;
          }
          const validos = todos.filter(d => !d.lixeira?.includes('Sim') && !String(d.situacao || '').toLowerCase().includes('estornada'));
          const lancamentosCC = [];
          for (const d of validos) {
            // Despesa rateada por centro de custo (ex.: comissões): id_centro_custos do
            // cabeçalho vem vazio/0, a fatia de cada projeto fica no array centro_custo.
            // Mesmo bug do GET /despesas-opp logo abaixo — sem isso, toda despesa
            // rateada sumia do comparativo plan x real de todos os projetos.
            if (Array.isArray(d.centro_custo) && d.centro_custo.length > 0) {
              for (const linha of d.centro_custo) {
                if (String(linha.id_centro_custos || '') !== ccId) continue;
                const valorPag = parseDinheiro(d.valor_pag || 0);
                const valorLinha = parseDinheiro(linha.valor || 0);
                const proporcao = linha.percentual
                  ? parseFloat(linha.percentual) / 100
                  : (valorPag > 0 ? valorLinha / valorPag : 0);
                lancamentosCC.push({
                  descricao: d.nome_conta || '',
                  fornecedor: d.nome_fornecedor || '',
                  categoria: d.categoria || d.nome_categoria || d.categoria_pag || '',
                  // parseBR é pra número DIGITADO em formato BR ("5.000,00") — a OPP
                  // devolve o valor em formato decimal comum ("1750.00"), e o parseBR
                  // tratava o "." como separador de milhar, inflando tudo em 100x
                  // (ex: "1750.00" virava 175000). O resto do sistema (medicoesService,
                  // oppService) já usa parseFloat puro pra ler valor da OPP — só esse
                  // trecho e o de baixo (GET /despesas-opp) estavam errados.
                  valor: valorLinha,
                  valorPago: parseDinheiro(d.valor_pago || 0) * proporcao,
                  liquidado: d.liquidado_pag === 'Sim',
                  data: d.vencimento_pag || d.data_emissao || '',
                  rateado: true,
                });
              }
              continue;
            }
            if (String(d.id_centro_custos || '') !== ccId) continue;
            lancamentosCC.push({
              descricao: d.nome_conta || '',
              fornecedor: d.nome_fornecedor || '',
              categoria: d.categoria || d.nome_categoria || d.categoria_pag || '',
              valor: parseDinheiro(d.valor_pag || 0),
              valorPago: parseDinheiro(d.valor_pago || 0),
              liquidado: d.liquidado_pag === 'Sim',
              data: d.vencimento_pag || d.data_emissao || '',
            });
          }
          return lancamentosCC;
        } catch { return []; }
      })(),
    ]);

    // Agrupa horas rastreadas por colaborador
    const horasReaisPorColab = {};
    for (const entry of logHoras) {
      const colab = entry.Colaborador || entry.colaborador || 'Não identificado';
      if (!horasReaisPorColab[colab]) horasReaisPorColab[colab] = 0;
      horasReaisPorColab[colab] += parseNumero(entry.Horas_Logadas || entry.horas_logadas || 0);
    }
    const totalHorasRastreadas = Object.values(horasReaisPorColab).reduce((s, h) => s + h, 0);

    // ── Monta o comparativo ──
    const comparativo = {
      temBaseline: !!baseline,
      planejamento: {
        id: plan.ID,
        nome: plan.Nome_Projeto,
        status: plan.Status,
      },

      // Datas: planejado vs atual
      datas: {
        planejado: {
          dataInicioOS: baseline?.dataInicioOS || plan.Data_Inicio_OS || '',
          dataEntregaContrato: baseline?.dataEntregaContrato || plan.Data_Entrega_Contrato || '',
          dataEntregaPlanejada: baseline?.dataEntregaPlanejada || plan.Data_Entrega_Planejada || '',
        },
        atual: {
          dataInicioOS: plan.Data_Inicio_OS || '',
          dataEntregaContrato: projeto?.Data_Entrega_Contrato || plan.Data_Entrega_Contrato || '',
          dataEntregaPlanejada: projeto?.Data_Entrega_Planejada || plan.Data_Entrega_Planejada || '',
        },
      },

      // Horas: planejado vs rastreado
      horas: (() => {
        const totalPlanejado = parseFloat(
          baseline?.totalHorasEstimadas ||
          dados.totalHorasEstimadas ||
          (dados.equipe || []).reduce((s, e) => s + parseNumero(e.horas_estimadas || e.horasEstimadas || e.horas || 0), 0) ||
          0
        );
        const totalRastreado = parseFloat(totalHorasRastreadas.toFixed(2));
        const desvioPerc = totalPlanejado > 0
          ? parseFloat(((totalRastreado / totalPlanejado - 1) * 100).toFixed(1))
          : null;

        const planejadosPorColab = baseline?.horasPorColaborador || dados.equipe || [];
        const todos = new Set([
          ...planejadosPorColab.map((p) => p.colaborador || p.nome || p.membro || p.Colaborador),
          ...Object.keys(horasReaisPorColab),
        ]);

        const porColaborador = [...todos].filter(Boolean).map((colab) => {
          const planColab = planejadosPorColab.find(
            (p) => (p.colaborador || p.nome || p.membro || p.Colaborador)?.toLowerCase() === colab.toLowerCase()
          );
          const rastreado = parseFloat((horasReaisPorColab[colab] || 0).toFixed(2));
          const planejadoH = parseNumero(planColab?.horasEstimadas || planColab?.horas_estimadas || planColab?.horas || planColab?.horasTotal || 0);
          const desvio = rastreado - planejadoH;
          const dp = planejadoH > 0 ? ((rastreado / planejadoH - 1) * 100) : null;
          return {
            nome: colab,
            colaborador: colab,
            horasEstimadas: planejadoH,
            horasPlanejadas: planejadoH,
            horasLogadas: rastreado,
            horasRastreadas: rastreado,
            desvioAbsoluto: parseFloat(desvio.toFixed(2)),
            desvioPerc: dp !== null ? parseFloat(dp.toFixed(1)) : null,
            custoEstimado: planColab?.custoEstimado || 0,
          };
        }).sort((a, b) => Math.abs(b.desvioAbsoluto) - Math.abs(a.desvioAbsoluto));

        return {
          planejadas: totalPlanejado,
          totalPlanejado,
          rastreadas: totalRastreado,
          totalRastreado,
          desvioAbsoluto: parseFloat((totalRastreado - totalPlanejado).toFixed(2)),
          desvioPerc,
          porColaborador,
        };
      })(),

      // Medições: cronograma planejado vs realizado
      medicoes: (() => {
        // Usa medições da baseline se existir, senão usa dados do plano
        const planejadas = baseline?.medicoes || dados.medicoes || [];
        return planejadas.map((mp, i) => {
          // Tenta casar pelo nome/etapa, depois por índice
          const realizada = medicoesReais.find((mr) => {
            if (mp.etapa && mr.Descricao) {
              return mr.Descricao.toLowerCase().trim() === mp.etapa.toLowerCase().trim();
            }
            return false;
          }) || medicoesReais[i];

          const dataP = mp.dataPrevisao || mp.dataPrevista ? new Date(mp.dataPrevisao || mp.dataPrevista) : null;
          const dataR = realizada?.Data_Realizacao ? new Date(realizada.Data_Realizacao) : null;
          const hoje = new Date();
          // Se não realizou mas já passou da data prevista — calcula atraso em relação a hoje
          const atrasoDias = dataP
            ? (dataR
                ? Math.round((dataR - dataP) / 86400000)
                : hoje > dataP ? Math.round((hoje - dataP) / 86400000) : 0)
            : 0;

          const descricao = mp.etapa || mp.descricao || mp.etapaDescricao || `Medição ${i + 1}`;
          const valor = mp.valor || mp.valorMedicao || 0;
          const dataPrevista = mp.dataPrevisao || mp.dataPrevista || '';

          return {
            descricao,
            etapa: descricao,
            percentual: mp.percentual || mp.percentualMedicao || 0,
            valor,
            valorPlanejado: valor,
            dataPrevista,
            dataPrevisaoPlanejada: dataPrevista,
            dataRealizacao: realizada?.Data_Realizacao || null,
            statusFinanceiro: realizada?.Status_Financeiro || realizada?.statusFinanceiro || 'Pendente',
            statusFisico: realizada?.Status_Fisico || realizada?.statusFisico || 'Não iniciado',
            atrasoDias: Math.max(0, atrasoDias),
            valorRealizado: parseBR(realizada?.Valor_Medicao || realizada?.valorRealizado || 0),
          };
        });
      })(),

      // Terceirizados planejados
      terceirizadosPlanejados: (() => {
        const lista = baseline?.terceirizados || dados.terceirizados || [];
        return {
          total: lista.reduce((s, t) => s + parseBR(t.custo), 0),
          itens: lista.map(t => ({ descricao: t.descricao || t.servico || '', custo: parseBR(t.custo) })),
        };
      })(),

      // Equipe interna — custo planejado vs rastreado
      equipePlanejada: (() => {
        const equipe = baseline?.horasPorColaborador || dados.equipe || [];
        const totalHorasRastreadasProj = parseFloat(totalHorasRastreadas.toFixed(2));
        const totalHorasPlan = equipe.reduce((s, e) => s + parseNumero(e.horasEstimadas || e.horas_estimadas || e.horas || 0), 0);

        // Casa por nome normalizado (minúsculo + sem espaço nas pontas) —
        // mesma normalização usada no bloco "horas" acima. Sem isso, uma
        // diferença de maiúscula/espaço entre o nome digitado no
        // planejamento e o nome vindo do log de horas faz essa pessoa
        // "sumir" do match: as horas dela viram "não matchadas" e são
        // redistribuídas proporcionalmente pro resto da equipe — com o
        // valor/hora de outra pessoa, distorcendo o custo Real total.
        const normNome = (s) => String(s || '').toLowerCase().trim();
        const horasReaisPorColabNorm = {};
        for (const [colab, h] of Object.entries(horasReaisPorColab)) {
          const k = normNome(colab);
          horasReaisPorColabNorm[k] = (horasReaisPorColabNorm[k] || 0) + h;
        }

        // Tenta casar pelo nome; se não achar, distribui proporcionalmente pelas horas rastreadas totais
        const horasMatchadas = equipe.reduce((s, e) => {
          const nome = e.colaborador || e.nome || e.membro || '';
          return s + (horasReaisPorColabNorm[normNome(nome)] || 0);
        }, 0);
        const horasNaoMatchadas = Math.max(0, totalHorasRastreadasProj - horasMatchadas);

        return equipe.map(e => {
          const nome = e.colaborador || e.nome || e.membro || '';
          const horasPlan = parseNumero(e.horasEstimadas || e.horas_estimadas || e.horas || 0);
          const valorHora = parseNumero(e.mediaHora || e.valor_hora || CUSTO_HORA_INTERNA);
          const custoPlan = horasPlan * valorHora;
          // Horas reais = match direto + proporção das não-matchadas
          const horasMatch = horasReaisPorColabNorm[normNome(nome)] || 0;
          const proporcao = totalHorasPlan > 0 ? horasPlan / totalHorasPlan : 0;
          const horasReal = parseFloat((horasMatch + horasNaoMatchadas * proporcao).toFixed(2));
          const custoReal = parseFloat((horasReal * valorHora).toFixed(2));
          return { nome, horasPlan, valorHora, custoPlan, horasReal, custoReal };
        });
      })(),

      // Despesas internas planejadas
      despesasPlanejadas: (baseline?.despesas || dados.despesas || []).map(d => ({
        descricao: d.descricao || '',
        valor: parseDinheiro(d.valor || 0),
      })),

      // Info do baseline
      baseline: baseline ? {
        travadoEm: baseline.travadoEm,
        travadoPor: baseline.travadoPor,
      } : null,

      // Despesas reais do OPP agrupadas por categoria
      despesasOPP: (() => {
        if (!lancamentosOPP.length) return { temDados: false, lancamentos: [], porCategoria: [], totalGasto: 0, totalPago: 0, totalGastoTerceirizados: 0 };
        const grupos = {};
        for (const l of lancamentosOPP) {
          const cat = l.categoria || 'Sem categoria';
          if (!grupos[cat]) grupos[cat] = { categoria: cat, lancamentos: [], total: 0, totalPago: 0 };
          grupos[cat].lancamentos.push(l);
          grupos[cat].total += l.valor;
          // Só soma no "Pago" da categoria quando o lançamento está de fato
          // liquidado — senão o total por categoria não bate com o total
          // geral (que já filtra por liquidado), igual ao bug da aba
          // "Despesas Reais — OPP" no Previsto.
          if (l.liquidado) grupos[cat].totalPago += l.valorPago;
        }
        return {
          temDados: true,
          lancamentos: lancamentosOPP,
          porCategoria: Object.values(grupos).sort((a, b) => a.categoria.localeCompare(b.categoria)),
          totalGasto: lancamentosOPP.reduce((s, l) => s + l.valor, 0),
          totalPago: lancamentosOPP.filter(l => l.liquidado).reduce((s, l) => s + l.valorPago, 0),
          // Só as categorias de terceiro/subcontratado, pro card "Terceirizados"
          // comparar previsto vs gasto na mesma unidade (ver ehCategoriaTerceirizada).
          totalGastoTerceirizados: lancamentosOPP.filter(l => ehCategoriaTerceirizada(l.categoria)).reduce((s, l) => s + l.valor, 0),
        };
      })(),
    };

    res.json(comparativo);
  } catch (err) {
    next(err);
  }
});

// GET /api/planejamento/:id/despesas-opp — busca despesas reais do OPP pelo centro de custo
router.get('/:id/despesas-opp', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    if (await negarIdDeOutroSetor(req, res, req.params.id)) return;
    // Aceita centro de custo direto via query param (para importação sem salvar antes)
    let centroCusto = req.query.centroCusto || '';
    let ccIdConfirmado = null;
    if (!centroCusto) {
      const plan = await db.findOne('Planejamentos', p => p.ID === req.params.id || p.ID_Projeto === req.params.id);
      if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });
      centroCusto = plan.Nr_Contrato_OS || '';
      // Prioriza o vínculo confirmado (escolhido na lista real do OPP) — só
      // cai pro casamento por texto se o planejamento ainda não tiver isso
      if (plan.ID_Centro_Custo_OPP) ccIdConfirmado = String(plan.ID_Centro_Custo_OPP);
    }
    if (!centroCusto && !ccIdConfirmado) return res.json({ centroCusto: '', lancamentos: [], total: 0 });

    const { oppRequest } = require('../services/oppService');

    // Busca todos centros de custo (precisamos da lista mesmo com vínculo
    // confirmado, pra achar o item certo por id)
    const todosCC = await oppRequest('GET', '/centros-custo?limit=500');
    const listaCC = Array.isArray(todosCC) ? todosCC : (todosCC?.data || []);

    let cc = null;
    if (ccIdConfirmado) {
      cc = listaCC.find(c => String(c.id_centro_custos) === ccIdConfirmado) || null;
    } else {
      const ccNorm = centroCusto.toLowerCase().trim();
      cc = listaCC.find(c => {
        const desc = (c.desc_centro_custos || '').toLowerCase().trim();
        return desc === ccNorm || desc.includes(ccNorm) || ccNorm.includes(desc);
      }) || null;
    }

    console.log(`[OPP] centros encontrados: ${listaCC.length}, buscando: "${centroCusto}" (id confirmado: ${ccIdConfirmado || 'não'}), encontrou: ${cc ? cc.id_centro_custos : 'NÃO'}`);

    if (!cc) return res.json({ centroCusto, centroCustoEncontrado: false, lancamentos: [], total: 0, debug: listaCC.slice(0,5).map(c => c.desc_centro_custos) });

    // Busca todos os registros (1.8k total) e filtra localmente por id_centro_custos
    // A API VHSys não suporta filtro por CC — usamos id_centro_custos (campo escalar)
    let offset = 0, todos = [];
    while (true) {
      const r = await oppRequest('GET', `/contas-pagar?limit=250&offset=${offset}&lixeira=Nao`);
      const lista = Array.isArray(r) ? r : (r?.data || []);
      if (lista.length === 0) break;
      todos.push(...lista);
      if (lista.length < 250) break;
      offset += 250;
    }
    const ccId = String(cc.id_centro_custos);
    console.log(`[OPP] Total buscado: ${todos.length}, filtrando por CC ID=${ccId}`);
    // Uma despesa RATEADA por centro de custo no OPP (ex.: comissões "COMISSÕES NFS"
    // divididas entre vários projetos) vem com o id_centro_custos do CABEÇALHO vazio/0 —
    // a fatia de cada projeto fica no array `centro_custo`, cada linha com seu próprio
    // id_centro_custos (numérico, comparável direto com ccId) e valor. Comparando só o
    // id_centro_custos do cabeçalho, toda despesa rateada sumia do extrato de TODOS os
    // projetos — bug relatado pelo Beto/chefe em 14/10, confirmado com a ordem 637
    // (id_conta_pag 57742461, R$650,64 rateados entre 3 projetos). O valor pago de cada
    // fatia é estimado proporcionalmente ao percentual da linha, já que o OPP não devolve
    // um "valor pago" por linha de rateio.
    const lancamentos = [];
    for (const d of todos) {
      if (d.lixeira === 'Sim') continue;
      if ((d.situacao || '').toLowerCase().includes('estornada')) continue;

      if (Array.isArray(d.centro_custo) && d.centro_custo.length > 0) {
        for (const linha of d.centro_custo) {
          if (String(linha.id_centro_custos || '') !== ccId) continue;
          const valorPag = parseDinheiro(d.valor_pag || 0);
          const valorLinha = parseDinheiro(linha.valor || 0);
          const proporcao = linha.percentual
            ? parseFloat(linha.percentual) / 100
            : (valorPag > 0 ? valorLinha / valorPag : 0);
          lancamentos.push({
            id: `${d.id_conta_pag}-rateio-${linha.id_conta_pag_centro || linha.id_centro_custos}`,
            descricao: d.nome_conta || '',
            fornecedor: d.nome_fornecedor || '',
            categoria: d.categoria || d.nome_categoria || d.categoria_pag || '',
            valor: valorLinha,
            valorPago: parseDinheiro(d.valor_pago || 0) * proporcao,
            situacao: d.situacao || '',
            liquidado: d.liquidado_pag === 'Sim',
            data: d.vencimento_pag || d.data_emissao || '',
            oc: d.id_registro || '',
            nrDocumento: d.n_documento_pag || '',
            rateado: true,
          });
        }
        continue;
      }

      if (String(d.id_centro_custos || '') !== ccId) continue;
      lancamentos.push({
        id: d.id_conta_pag,
        descricao: d.nome_conta || '',
        fornecedor: d.nome_fornecedor || '',
        categoria: d.categoria || d.nome_categoria || d.categoria_pag || '',
        // Mesmo bug do /comparativo acima — valor da OPP não é formato BR.
        valor: parseDinheiro(d.valor_pag || 0),
        valorPago: parseDinheiro(d.valor_pago || 0),
        situacao: d.situacao || '',
        liquidado: d.liquidado_pag === 'Sim',
        data: d.vencimento_pag || d.data_emissao || '',
        oc: d.id_registro || '',
        nrDocumento: d.n_documento_pag || '',
      });
    }

    const total = lancamentos.reduce((s, l) => s + l.valor, 0);
    const totalPago = lancamentos.filter(l => l.liquidado).reduce((s, l) => s + l.valorPago, 0);

    res.json({ centroCusto, centroCustoId: cc.id_centro_custos, centroCustoEncontrado: true, lancamentos, total, totalPago });
  } catch (err) { next(err); }
});

// GET /api/planejamento/opp/ordens-servico — lista O.S. do OPP para pesquisa
router.get('/opp/ordens-servico', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    const { oppRequest } = require('../services/oppService');
    const busca = (req.query.busca || '').toLowerCase().trim();
    const data = await oppRequest('GET', '/ordens-servico?limit=200');
    const lista = Array.isArray(data) ? data : (data?.data || []);
    const resultado = lista
      .filter(os => {
        if (!busca) return true;
        const texto = [os.nr_os, os.numero_os, os.id_os, os.problema_ordem, os.descricao_os, os.nome_cliente, os.obs_pedido]
          .map(v => String(v || '').toLowerCase()).join(' ');
        return texto.includes(busca);
      })
      .map(os => ({
        id: os.id_os || os.id_pedido || os.id,
        nr_os: os.nr_os || os.numero_os || '',
        descricao: os.problema_ordem || os.descricao_os || '',
        cliente: os.nome_cliente || '',
        situacao: os.situacao || os.situacao_pedido || '',
        data_pedido: os.data_pedido || '',
      }))
      .slice(0, 50);
    res.json({ total: resultado.length, ordens: resultado });
  } catch (err) { next(err); }
});

// GET /api/planejamento/:id/importar-os — importa terceirizados via número da O.S. no OPP
router.get('/:id/importar-os', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria','Leitura-Financeiro'), async (req, res, next) => {
  try {
    if (await negarIdDeOutroSetor(req, res, req.params.id)) return;
    const { oppRequest } = require('../services/oppService');

    // Aceita nrOs direto via query param ou lê do planejamento salvo
    let nrOs = (req.query.nrOs || '').trim();
    if (!nrOs) {
      const plan = await db.findOne('Planejamentos', p => p.ID === req.params.id || p.ID_Projeto === req.params.id);
      if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });
      nrOs = (plan.Nr_OS_OPP || plan.Nr_Contrato_OS || '').trim();
    }
    if (!nrOs) return res.status(400).json({ error: 'Informe o número da O.S. do OPP.' });

    console.log(`[OPP Import OS] Buscando OS: "${nrOs}"`);

    // 1. Busca a OS pelo número
    const ossData = await oppRequest('GET', `/ordens-servico?limit=200`);
    const ossList = Array.isArray(ossData) ? ossData : (ossData?.data || []);
    const nrNorm = nrOs.toLowerCase().replace(/\s/g, '');

    const osEncontrada = ossList.find(os => {
      const campos = [os.nr_os, os.numero_os, os.id_os, os.problema_ordem, os.obs_pedido, os.descricao_os]
        .map(v => String(v || '').toLowerCase().replace(/\s/g, ''));
      return campos.some(c => c === nrNorm || c.includes(nrNorm));
    });

    console.log(`[OPP Import OS] OS encontrada: ${osEncontrada ? JSON.stringify({ id: osEncontrada.id_os || osEncontrada.id_pedido, nr: osEncontrada.nr_os }) : 'NÃO'}`);
    console.log(`[OPP Import OS] Campos da 1ª OS: ${ossList[0] ? Object.keys(ossList[0]).join(', ') : 'lista vazia'}`);

    if (!osEncontrada) {
      return res.json({
        osEncontrada: false,
        nrOs,
        debug_campos: ossList[0] ? Object.keys(ossList[0]) : [],
        debug_primeiros: ossList.slice(0, 3).map(o => ({ nr_os: o.nr_os, id_os: o.id_os, problema: o.problema_ordem })),
      });
    }

    const idOs = osEncontrada.id_os || osEncontrada.id_pedido || osEncontrada.id;

    // 2. Busca ordens de compra vinculadas à OS
    let ocs = [];
    try {
      const ocsData = await oppRequest('GET', `/ordens-compra?id_os=${idOs}&limit=200`);
      ocs = Array.isArray(ocsData) ? ocsData : (ocsData?.data || []);
      console.log(`[OPP Import OS] OCs via id_os=${idOs}: ${ocs.length}`);
    } catch (e) {
      console.log(`[OPP Import OS] Fallback: buscando todas as OCs`);
    }

    // Fallback: busca todas as OCs e filtra pelo id da OS
    if (!ocs.length) {
      const todasOcs = await oppRequest('GET', `/ordens-compra?limit=500`);
      const listaOcs = Array.isArray(todasOcs) ? todasOcs : (todasOcs?.data || []);
      ocs = listaOcs.filter(oc => String(oc.id_os || oc.id_ordem || '') === String(idOs));
      console.log(`[OPP Import OS] OCs após filtro local: ${ocs.length} de ${listaOcs.length}`);
      if (!ocs.length && listaOcs.length > 0) {
        console.log(`[OPP Import OS] Campos de OC: ${Object.keys(listaOcs[0]).join(', ')}`);
      }
    }

    const terceirizados = ocs
      .filter(oc => (oc.situacao_pedido || '').toLowerCase() !== 'cancelado')
      .map(oc => ({
        descricao: oc.problema_ordem || oc.descricao_os || oc.obs_pedido || '',
        fornecedor: oc.nome_cliente || oc.nome_fornecedor || '',
        oc: String(oc.id_pedido || ''),
        custo: String(parseFloat(oc.valor_total_nota || oc.valor_total || 0).toFixed(2)).replace('.', ','),
        vinculo: '',
      }));

    res.json({
      osEncontrada: true,
      nrOs,
      idOs,
      totalOCs: ocs.length,
      terceirizados,
    });
  } catch (err) { next(err); }
});

// POST /api/planejamento/calcular — calcula totais sem salvar (preview)
router.post('/calcular', authMiddleware, authorize('PO','Comercial','Financeiro','Coordenador','Diretoria'), async (req, res, next) => {
  try {
    const totais = calcularTotais(req.body);
    res.json(totais);
  } catch (err) {
    next(err);
  }
});

// POST /api/planejamento/:id/travar — trava o vínculo OPP pelo Nome do Centro de Custo
router.post('/:id/travar', authMiddleware, authorize(...PERFIS.ESCRITA_PLANEJAMENTO), async (req, res, next) => {
  try {
    const plan = await db.findOne('Planejamentos', p => p.ID_Projeto === req.params.id);
    if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });
    if (await negarPlanoDeOutroSetor(req, res, plan)) return;
    // Travado vem de uma coluna TEXT: qualquer string nao-vazia e truthy em
    // JS, entao 'false' (o valor atual de todo mundo) tambem passava aqui e
    // bloqueava o travamento de QUALQUER planejamento, sempre. Comparacao
    // explicita corrige sem mudar o valor ja gravado por quem chamou /travar
    // antes (nunca ninguem, pois sempre dava 400 antes de chegar no update).
    if (plan.Travado === true || plan.Travado === 'true') return res.status(400).json({ error: 'Planejamento já está travado.' });
    if (!plan.Nr_Contrato_OS) return res.status(400).json({ error: 'Preencha o Nome do Centro de Custo antes de travar.' });
    // Exige o vínculo confirmado (escolhido na lista real do OPP) — não deixa
    // travar com só um nome digitado que ainda não bateu com nada no OPP.
    if (!plan.ID_Centro_Custo_OPP) {
      return res.status(400).json({ error: 'Selecione o centro de custo na lista do OPP (não apenas digite o nome) antes de travar.' });
    }

    await db.updateRowById('Planejamentos', 'ID', plan.ID, {
      ...plan,
      Travado: true,
      Travado_Em: new Date().toISOString(),
      Travado_Por: req.user.nome || req.user.id,
    });

    // ── Auto-vínculo do Cliente OPP (ID_OPP_Cliente) ──────────────────────
    // O /centros-custo do OPP não traz o cliente junto (só id + nome). Mas
    // todo lançamento real (contas a receber/pagar) tem id_centro_custos E
    // id_cliente no mesmo registro — então dá pra descobrir o cliente de um
    // Centro de Custo procurando qualquer lançamento que já exista com esse
    // id_centro_custos. Isso fecha o vínculo necessário pro casamento por
    // valor da tela de Medições sem precisar de nenhum script manual depois
    // — só não funciona ainda pra projeto tão novo que o OPP não tem nenhum
    // lançamento dele (aí fica pendente até a primeira conta ser lançada).
    let clienteAutoVinculado = null;
    try {
      const proj = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === req.params.id);
      if (proj && !proj.ID_OPP_Cliente) {
        const { listarLancamentos } = require('../services/oppService');
        const lancamentos = await listarLancamentos({});
        const match = lancamentos.find((l) =>
          String(l.id_centro_custos || '') === String(plan.ID_Centro_Custo_OPP) && l.id_cliente
        );
        if (match) {
          await db.updateRowById('Projetos_Contratos', 'ID_Projeto', proj.ID_Projeto, {
            ...proj,
            ID_OPP_Cliente: String(match.id_cliente),
          });
          clienteAutoVinculado = { id: String(match.id_cliente), nome: match.nome_cliente || '' };
        }
      }
    } catch (errAutoVinculo) {
      console.error('[Travar OPP] Falha ao tentar auto-vincular cliente OPP (não bloqueante):', errAutoVinculo.message);
    }

    res.json({
      ok: true,
      centroCusto: plan.Nr_Contrato_OS,
      centroCustoId: plan.ID_Centro_Custo_OPP,
      clienteOppVinculado: clienteAutoVinculado,
      message: clienteAutoVinculado
        ? `Vínculo travado. PAR vai buscar o centro de custo "${plan.Nr_Contrato_OS}" (ID ${plan.ID_Centro_Custo_OPP}) no OPP a partir de agora. Cliente OPP vinculado automaticamente: ${clienteAutoVinculado.nome} (ID ${clienteAutoVinculado.id}).`
        : `Vínculo travado. PAR vai buscar o centro de custo "${plan.Nr_Contrato_OS}" (ID ${plan.ID_Centro_Custo_OPP}) no OPP a partir de agora.`,
    });
  } catch (err) { next(err); }
});

// POST /api/planejamento/:id/corrigir-centro-custo — só a Diretoria troca o ID do centro de custo já ligado (a trava do salvar não deixa),
// com motivo, conferindo no OPP que o ID existe e que nenhum outro planejamento o usa. Fica no histórico do plano e na auditoria.
router.post('/:id/corrigir-centro-custo', authMiddleware, authorize(...PERFIS.ESCRITA_PLANEJAMENTO), async (req, res, next) => {
  try {
    if (negarSeNaoDiretoria(req, res, { mensagem: 'Só a Diretoria corrige o centro de custo ligado ao OPP. Se você é da Diretoria e vê esta mensagem, saia e entre de novo no Par.', codigo: 'SO_DIRETORIA_CORRIGE' })) return;
    const localizar = () => db.findOne('Planejamentos', (p) => p.ID === req.params.id || p.ID_Projeto === req.params.id);
    const plan = await localizar();
    if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });
    if (plan.Status !== 'Aprovado') return res.status(409).json({ error: `A correção vale só para planejamento Aprovado; este está em "${plan.Status}". Nada foi alterado.`, codigo: 'STATUS_NAO_APROVADO' });
    const novoId = String(req.body?.idCentroCusto == null ? '' : req.body.idCentroCusto).trim();
    const motivo = String(req.body?.motivo || '').trim();
    if (!/^\d+$/.test(novoId) || novoId === '0') return res.status(400).json({ error: 'Informe o ID numérico do centro de custo do OPP.', codigo: 'ID_INVALIDO' });
    if (motivo.length < 20) return res.status(400).json({ error: 'Motivo obrigatório (mínimo 20 caracteres).', codigo: 'MOTIVO_CURTO' });
    let lista;
    try {
      const { oppRequest } = require('../services/oppService');
      const r = await oppRequest('GET', '/centros-custo?limit=500');
      lista = Array.isArray(r) ? r : (r?.data || []);
    } catch (e) {
      return res.status(503).json({ error: 'Não consegui consultar o OPP agora. Tente de novo em instantes. Nada foi alterado.', codigo: 'OPP_INDISPONIVEL' });
    }
    const item = lista.find((c) => String(c.id_centro_custos) === novoId);
    if (!item) return res.status(404).json({ error: `O ID ${novoId} não existe no OPP (ou passou do limite de 500 centros de custo lidos). Nada foi alterado.`, codigo: 'ID_NAO_EXISTE_NO_OPP' });
    const emUso = planoQueUsaOCentroDeCusto(await db.findRows('Planejamentos', (p) => p.ID_Projeto !== plan.ID_Projeto), novoId, plan.ID_Projeto);
    if (emUso) return res.status(409).json({ error: `O centro de custo ID ${novoId} já está ligado ao planejamento "${emUso.Nome_Projeto}". Nada foi alterado.`, codigo: 'CENTRO_DE_CUSTO_EM_USO' });
    // Relê o plano logo antes de gravar: a consulta ao OPP leva segundos e um salvar ou a conferência das 06h30 nesse intervalo não pode ser sobrescrito.
    const atual = await localizar();
    if (!atual || atual.Status !== 'Aprovado') return res.status(409).json({ error: 'O planejamento mudou enquanto a correção era conferida. Nada foi alterado; tente de novo.', codigo: 'PLANO_MUDOU' });
    const outroUsou = planoQueUsaOCentroDeCusto(await db.findRows('Planejamentos', (p) => p.ID_Projeto !== atual.ID_Projeto), novoId, atual.ID_Projeto);
    if (outroUsou) return res.status(409).json({ error: `O centro de custo ID ${novoId} já está ligado ao planejamento "${outroUsou.Nome_Projeto}". Nada foi alterado.`, codigo: 'CENTRO_DE_CUSTO_EM_USO' });
    let dados = {};
    try { dados = JSON.parse(atual.Dados_JSON || '{}'); } catch { dados = {}; }
    const antes = { id: atual.ID_Centro_Custo_OPP || dados.idCentroCustoOpp || '', nome: atual.Nr_Contrato_OS || dados.nrContratoOS || '' };
    const nomeNovo = String(item.desc_centro_custos || '').trim();
    const historico = [...(dados._historicoCentroCusto || []), { data: new Date().toISOString(), usuario: req.user?.nome || req.user?.email || 'Sistema', de: antes, para: { id: novoId, nome: nomeNovo }, motivo }];
    await db.updateRowById('Planejamentos', 'ID', atual.ID, {
      ...atual,
      ID_Centro_Custo_OPP: novoId,
      Nr_Contrato_OS: nomeNovo || atual.Nr_Contrato_OS,
      Dados_JSON: JSON.stringify({ ...dados, idCentroCustoOpp: novoId, nrContratoOS: nomeNovo || dados.nrContratoOS, _historicoCentroCusto: historico }),
    });
    registrarAuditoria({
      tabela: 'Planejamentos', acao: 'CORRECAO_CENTRO_CUSTO', idRegistro: atual.ID, nomeRegistro: atual.Nome_Projeto,
      dadosAntes: antes, dadosDepois: { id: novoId, nome: nomeNovo, motivo }, usuario: req.user,
    });
    res.json({ ok: true, message: `Centro de custo trocado para "${nomeNovo}" (ID ${novoId}).` });
  } catch (err) { next(err); }
});

// POST /api/planejamento/:id/sincronizar-nome-centro-custo — só a Diretoria alinha o NOME do centro de custo ao que está no OPP, sem mexer no ID
// (a trava do salvar não deixa o nome mudar; planos salvos com o nome padrão ficavam divergentes do OPP, 11/12/2026). Vale para qualquer status
// menos Arquivado. Lê o nome do OPP pelo ID já ligado; o corpo não manda nome nenhum. Fica no histórico do plano e na auditoria.
router.post('/:id/sincronizar-nome-centro-custo', authMiddleware, authorize(...PERFIS.ESCRITA_PLANEJAMENTO), async (req, res, next) => {
  try {
    if (negarSeNaoDiretoria(req, res, { mensagem: 'Só a Diretoria alinha o nome do centro de custo com o OPP. Se você é da Diretoria e vê esta mensagem, saia e entre de novo no Par.', codigo: 'SO_DIRETORIA_SINCRONIZA' })) return;
    const localizar = () => db.findOne('Planejamentos', (p) => p.ID === req.params.id || p.ID_Projeto === req.params.id);
    const plan = await localizar();
    if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });
    if (plan.Status === 'Arquivado') return res.status(409).json({ error: 'Este planejamento está arquivado. A Diretoria precisa restaurá-lo antes de qualquer alteração. Nada foi alterado.', codigo: 'PLANEJAMENTO_ARQUIVADO' });
    const idDe = (p) => {
      let d = {};
      try { d = JSON.parse(p.Dados_JSON || '{}'); } catch { d = {}; }
      return String(p.ID_Centro_Custo_OPP || d.idCentroCustoOpp || '').trim();
    };
    const id = idDe(plan);
    if (!/^\d+$/.test(id) || id === '0') return res.status(409).json({ error: 'Este planejamento ainda não está ligado a um centro de custo do OPP. Nada foi alterado.', codigo: 'SEM_ID_OPP' });
    let lista;
    try {
      const { oppRequest } = require('../services/oppService');
      const r = await oppRequest('GET', '/centros-custo?limit=500');
      lista = Array.isArray(r) ? r : (r?.data || []);
    } catch (e) {
      return res.status(503).json({ error: 'Não consegui consultar o OPP agora. Tente de novo em instantes. Nada foi alterado.', codigo: 'OPP_INDISPONIVEL' });
    }
    const item = lista.find((c) => String(c.id_centro_custos) === id);
    if (!item) return res.status(404).json({ error: `O ID ${id} não existe no OPP (ou passou do limite de 500 centros de custo lidos). Nada foi alterado.`, codigo: 'ID_NAO_EXISTE_NO_OPP' });
    const nomeNovo = String(item.desc_centro_custos || '').trim();
    if (!nomeNovo) return res.status(409).json({ error: `O centro de custo ID ${id} está sem nome no OPP. Nada foi alterado.`, codigo: 'NOME_VAZIO_NO_OPP' });
    // Relê o plano logo antes de gravar: um salvar ou a conferência das 06h30 durante a consulta ao OPP não pode ser sobrescrito.
    const atual = await localizar();
    if (!atual || atual.Status === 'Arquivado' || idDe(atual) !== id) return res.status(409).json({ error: 'O planejamento mudou enquanto o nome era conferido. Nada foi alterado; tente de novo.', codigo: 'PLANO_MUDOU' });
    let dados = {};
    try { dados = JSON.parse(atual.Dados_JSON || '{}'); } catch { dados = {}; }
    const nomeAntes = String(atual.Nr_Contrato_OS || dados.nrContratoOS || '').trim();
    if (nomeAntes === nomeNovo) return res.json({ ok: true, semMudanca: true, nome: nomeNovo, message: 'O nome já está igual ao do OPP. Nada foi alterado.' });
    const historico = [...(dados._historicoCentroCusto || []), { data: new Date().toISOString(), usuario: req.user?.nome || req.user?.email || 'Sistema', de: { id, nome: nomeAntes }, para: { id, nome: nomeNovo }, motivo: 'Nome alinhado ao cadastro do OPP (ID mantido).' }];
    await db.updateRowById('Planejamentos', 'ID', atual.ID, {
      ...atual,
      Nr_Contrato_OS: nomeNovo,
      Dados_JSON: JSON.stringify({ ...dados, nrContratoOS: nomeNovo, _historicoCentroCusto: historico }),
    });
    registrarAuditoria({
      tabela: 'Planejamentos', acao: 'SINCRONIZAR_NOME_CENTRO_CUSTO', idRegistro: atual.ID, nomeRegistro: atual.Nome_Projeto,
      dadosAntes: { id, nome: nomeAntes }, dadosDepois: { id, nome: nomeNovo }, usuario: req.user,
    });
    res.json({ ok: true, nomeAntes, nome: nomeNovo, message: `Nome do centro de custo alinhado ao OPP: "${nomeNovo}" (ID ${id}).` });
  } catch (err) { next(err); }
});

// POST /api/planejamento/:id/destravar — estorna o planejamento aprovado (com motivo)
router.post('/:id/destravar', authMiddleware, authorize(...PERFIS.ESCRITA_PLANEJAMENTO), async (req, res, next) => {
  try {
    const plan = await db.findOne('Planejamentos', p => p.ID_Projeto === req.params.id);
    if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });
    if (await negarPlanoDeOutroSetor(req, res, plan)) return;

    const { motivo } = req.body;
    const dadosAtuais = (() => { try { return JSON.parse(plan.Dados_JSON || '{}') } catch { return {} } })();
    const historicoEstornos = dadosAtuais._historicoEstornos || [];
    historicoEstornos.push({
      data: new Date().toISOString(),
      usuario: req.user?.nome || req.user?.email || 'Sistema',
      motivo: motivo || 'Sem motivo informado',
    });

    await db.updateRowById('Planejamentos', 'ID', plan.ID, {
      ...plan,
      Travado: false,
      Travado_Em: '',
      Travado_Por: '',
      Dados_JSON: JSON.stringify({ ...dadosAtuais, _historicoEstornos: historicoEstornos }),
    });

    res.json({ ok: true, message: 'Planejamento estornado com sucesso.' });
  } catch (err) { next(err); }
});

// (rota migrar-baselines registrada no topo do arquivo, antes dos wildcards /:id)
router.post('/migrar-baselines-dup', authMiddleware, authorize(...PERFIS.ESCRITA_PLANEJAMENTO), async (req, res, next) => {
  try {
    if (!['Admin', 'Diretoria'].includes(req.user?.perfil)) {
      return res.status(403).json({ error: 'Sem permissão.' });
    }
    // Mesmo parser dual-formato do parseBR() acima — lê BR e EN corretamente.
    const parseBRLocal = (v) => {
      return parseDinheiro(v);
    };
    const aprovados = await db.findRows('Planejamentos', (p) => p.Status === 'Aprovado');
    let travados = 0, jaExistia = 0, erros = 0;
    for (const plan of aprovados) {
      try {
        let dados = {};
        try { dados = JSON.parse(plan.Dados_JSON || '{}'); } catch {}
        if (dados._baseline?.travado) { jaExistia++; continue; }
        const equipe = dados.equipe || [];
        const medicoes = dados.medicoes || [];
        const versaoNova = (dados._baseline?.versao || 0) + 1;
        const baseline = {
          travado: true, travadoEm: new Date().toISOString(),
          travadoPor: 'Sistema (migração)', travadoPorId: 'system',
          versao: versaoNova, versaoLabel: `Versão ${versaoNova}`,
          dataInicioOS: dados.dataInicioOS || plan.Data_Inicio_OS || '',
          dataEntregaContrato: dados.dataEntregaContrato || plan.Data_Entrega_Contrato || '',
          dataEntregaPlanejada: dados.dataEntregaPlanejada || plan.Data_Entrega_Planejada || '',
          horasPorColaborador: equipe.map((e) => ({ colaborador: e.colaborador || e.nome || '', horasEstimadas: parseNumero(e.horas || 0), mediaHora: parseNumero(e.mediaHora || 0), custoEstimado: parseNumero(e.mediaHora || 0) * parseNumero(e.horas || 0) })),
          totalHorasEstimadas: equipe.reduce((s, e) => s + parseNumero(e.horas || 0), 0),
          totalCustoEquipe: equipe.reduce((s, e) => s + (parseNumero(e.mediaHora || 0) * parseNumero(e.horas || 0)), 0),
          medicoes: medicoes.map((m) => ({ etapa: m.etapa || m.nome || '', percentual: parseBRLocal(m.percentual || 0), valor: parseBRLocal(m.valor || 0), dataPrevisao: m.dataPrevisao || m.data_previsao || '' })),
          terceirizados: (dados.terceirizados || []).map((t) => ({ descricao: t.descricao || t.servico || t.nome || '', custo: parseBRLocal(t.custo), fornecedor: t.fornecedor || '' })),
          despesas: (dados.despesas || []).map((d) => ({ descricao: d.descricao || '', valor: parseBRLocal(d.valor || 0) })),
          valorContrato: parseBRLocal(dados.valorContrato || plan.Valor_Contrato || 0),
          impostosPerc: parseBRLocal(dados.impostosPerc || plan.Impostos_Perc || 16.33),
          taxaAdmPerc: parseBRLocal(dados.taxaAdmPerc || plan.Taxa_Adm_Perc || 12),
          comissaoPerc: COMISSAO_FIXA_PERC,
        };
        const historicoBaselines = dados._historicoBaselines || [];
        if (dados._baseline) historicoBaselines.push({ ...dados._baseline, arquivadoEm: new Date().toISOString() });
        const dadosAtualizados = { ...dados, _baseline: baseline, _historicoBaselines: historicoBaselines };
        await db.updateRowById('Planejamentos', 'ID', plan.ID, { ...plan, Dados_JSON: JSON.stringify(dadosAtualizados) });
        console.log(`[Migração Baseline] Travado para ${plan.Nome_Projeto}`);
        travados++;
      } catch (e) { console.error(`[Migração Baseline] Erro em ${plan.Nome_Projeto}:`, e.message); erros++; }
    }
    res.json({ ok: true, total: aprovados.length, travados, jaExistia, erros });
  } catch (err) { next(err); }
});

// ── Arquivar e restaurar planejamento (Beto, 08/12/2026) ─────────────────────
// Só a Diretoria. Arquivar NÃO apaga: o status vira "Arquivado" (todo filtro "Aprovado" do Par deixa de contar o plano: a receber, atraso,
// conferência, medições), e o status anterior, o motivo, quem e quando ficam em Dados_JSON._arquivamento para restaurar. Excluir não existe aqui.
router.post('/:id/arquivar', authMiddleware, async (req, res, next) => {
  try {
    if (negarSeNaoDiretoria(req, res, { mensagem: 'Só a Diretoria arquiva planejamento.', codigo: 'SO_DIRETORIA_ARQUIVA' })) return;
    const motivo = String((req.body || {}).motivo || '').trim();
    if (motivo.length < 10) return res.status(400).json({ error: 'Explique o motivo do arquivamento (mínimo 10 caracteres).' });
    const plan = await db.findOne('Planejamentos', (p) => p.ID_Projeto === req.params.id);
    if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });
    if (plan.Status === 'Arquivado') return res.status(409).json({ error: 'Este planejamento já está arquivado.', codigo: 'JA_ARQUIVADO' });
    const dadosAtuais = (() => { try { return JSON.parse(plan.Dados_JSON || '{}'); } catch { return {}; } })();
    const arquivamento = { statusAnterior: plan.Status, motivo, por: req.user?.nome || req.user?.email || '', em: new Date().toISOString() };
    await db.updateRowById('Planejamentos', 'ID', plan.ID, { ...plan, Status: 'Arquivado', Dados_JSON: JSON.stringify({ ...dadosAtuais, _arquivamento: arquivamento }) });
    await registrarAuditoria({ tabela: 'Planejamentos', acao: 'ARQUIVAR', idRegistro: plan.ID, nomeRegistro: plan.Nome_Projeto, dadosAntes: { status: plan.Status }, dadosDepois: { status: 'Arquivado', motivo }, usuario: req.user });
    res.json({ ok: true, statusAnterior: plan.Status });
  } catch (err) { next(err); }
});

router.post('/:id/restaurar', authMiddleware, async (req, res, next) => {
  try {
    if (negarSeNaoDiretoria(req, res, { mensagem: 'Só a Diretoria restaura planejamento.', codigo: 'SO_DIRETORIA_ARQUIVA' })) return;
    const plan = await db.findOne('Planejamentos', (p) => p.ID_Projeto === req.params.id);
    if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });
    if (plan.Status !== 'Arquivado') return res.status(409).json({ error: 'Este planejamento não está arquivado.', codigo: 'NAO_ARQUIVADO' });
    const dadosAtuais = (() => { try { return JSON.parse(plan.Dados_JSON || '{}'); } catch { return {}; } })();
    const anterior = dadosAtuais._arquivamento && dadosAtuais._arquivamento.statusAnterior;
    if (!anterior || anterior === 'Arquivado') return res.status(409).json({ error: 'Não achei o status de antes do arquivamento. Nada foi alterado; avise o desenvolvimento.', codigo: 'SEM_STATUS_ANTERIOR' });
    const { _arquivamento, ...resto } = dadosAtuais;
    const historico = [...(resto._historicoArquivamentos || []), { ..._arquivamento, restauradoEm: new Date().toISOString(), restauradoPor: req.user?.nome || req.user?.email || '' }];
    await db.updateRowById('Planejamentos', 'ID', plan.ID, { ...plan, Status: anterior, Dados_JSON: JSON.stringify({ ...resto, _historicoArquivamentos: historico }) });
    await registrarAuditoria({ tabela: 'Planejamentos', acao: 'RESTAURAR', idRegistro: plan.ID, nomeRegistro: plan.Nome_Projeto, dadosAntes: { status: 'Arquivado' }, dadosDepois: { status: anterior }, usuario: req.user });
    res.json({ ok: true, status: anterior });
  } catch (err) { next(err); }
});

module.exports = router;
module.exports.calcularTotais = calcularTotais; // exportado para teste
