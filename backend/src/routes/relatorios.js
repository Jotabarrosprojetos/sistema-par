const express = require('express');
const { parseDinheiro } = require('../utils/dinheiro');
const { COMISSAO_FIXA_PERC } = require('../utils/regrasAprovacao');
const ExcelJS = require('exceljs');
// Data e hora de Brasília no nome do arquivo baixado (um relatório não salva por cima do outro): 2026-12-03_00h45
// Nome de projeto em nome de arquivo: sem acento e sem caractere fora do ASCII (travessão derrubava o cabeçalho Content-Disposition)
const nomeSeguro = (x) => String(x || 'projeto').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '').replace(/["\\/:*?<>|]/g, '').replace(/\s+/g, '_');
const carimboArquivo = () => { const [d, h] = new Date().toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).split(' '); return `${d}_${h.slice(0, 2)}h${h.slice(3, 5)}`; };
const PDFDocument = require('pdfkit');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');
const { authMiddleware, authorize, PERFIS } = require('../middleware/auth');
const { negarSeOutroSetor, idsProjetosVisiveis } = require('../utils/setorDoPO');
const PDF = require('../utils/pdfIdentidade');

const router = express.Router();
router.use(authMiddleware);
router.use(authorize(PERFIS.LEITURA_FINANCEIRA)); // PO ainda precisa: baseline e exportação do plano dentro do planejamento; filtro por setor na fatia 3

// OrdensCompra_OPP.Valor_Total tem registro antigo em formato EN ("47370.88")
// e novo em formato BR ("47.370,88") desde a correção de 21/10/2026 no sync
// de oppService.js. parseFloat cru só lê o formato EN certo — esse parser lê
// os dois, mesma lógica já usada em medicoesService.js pro mesmo tipo de campo.
function pBROpp(v) {
  return parseDinheiro(v);
}

// Middleware de timeout para rotas pesadas
function withTimeout(ms) {
  return (req, res, next) => {
    res.setTimeout(ms, () => {
      if (!res.headersSent) {
        res.status(503).json({ error: 'Tempo limite excedido. Tente novamente.' });
      }
    });
    next();
  };
}

// ── Helpers ──────────────────────────────────────────────────────────────────

// Parser numérico BR: "43.000,00" (milhar+decimal BR) e "43000.00" (decimal US).
// formatBRL/formatPerc recebem valores vindos de campos de texto (Sheets/Postgres),
// então precisam passar por aqui antes de formatar — parseFloat()/Number() puro
// corta no separador errado (ou vira NaN) e o relatório sai com valor errado.
function pBR(v) {
  return parseDinheiro(v);
}

function formatBRL(value) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(pBR(value));
}

function formatPerc(value) {
  return `${pBR(value).toFixed(2)}%`;
}

// ── GET /api/relatorios/planejamento/:idProjeto/excel ─────────────────────────
router.get('/planejamento/:idProjeto/excel', async (req, res, next) => {
  try {
    const plan = await db.findOne('Planejamentos', (p) => p.ID_Projeto === req.params.idProjeto);
    if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });

    const project = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === req.params.idProjeto);
    if (negarSeOutroSetor(req, res, project && project.Setor)) return;
    let dados = {};
    try { dados = JSON.parse(plan.Dados_JSON || '{}'); } catch {}

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Sistema PAR — Jota Barros Projetos';
    wb.created = new Date();

    // ── Aba: Resumo Geral ──
    const wsResumo = wb.addWorksheet('Resumo Geral');
    wsResumo.mergeCells('A1:F1');
    wsResumo.getCell('A1').value = 'PLANEJAMENTO FINANCEIRO — JOTA BARROS PROJETOS';
    wsResumo.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF4338CA' } };
    wsResumo.getCell('A1').alignment = { horizontal: 'center' };

    const resumoData = [
      ['Projeto', plan.Nome_Projeto],
      ['Cliente', plan.Cliente],
      ['Nº Contrato / O.S.', plan.Nr_Contrato_OS],
      ['Empresa', plan.Empresa],
      ['Setor', plan.Setor],
      ['Responsável Planejamento', plan.Resp_Planejamento],
      ['Responsável Aprovação', plan.Resp_Aprovacao],
      ['Valor Total do Contrato', formatBRL(plan.Valor_Contrato)],
      ['Impostos %', formatPerc(plan.Impostos_Perc)],
      ['Taxa Adm %', formatPerc(plan.Taxa_Adm_Perc)],
      ['Comissão %', formatPerc(COMISSAO_FIXA_PERC)],
      ['Nº O.S. Externa (campo Início O.S.)', plan.Data_Inicio_OS],
      ['Data Entrega Contrato', plan.Data_Entrega_Contrato],
      ['Data Entrega Planejada', plan.Data_Entrega_Planejada],
      ['Status', plan.Status],
    ];

    resumoData.forEach((row, i) => {
      const r = wsResumo.addRow(row);
      r.getCell(1).font = { bold: true };
      r.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    });

    wsResumo.getColumn(1).width = 35;
    wsResumo.getColumn(2).width = 45;

    // ── Aba: Planejamento Financeiro ──
    const wsPlan = wb.addWorksheet('Planejamento Financeiro');

    const V = pBR(plan.Valor_Contrato || 0);
    const ip = Math.max(pBR(plan.Impostos_Perc || 16.33), 16.33);
    const ta = pBR(plan.Taxa_Adm_Perc || 12);
    const co = COMISSAO_FIXA_PERC;
    const impostos = V * ip / 100;
    const taxaAdm = V * ta / 100;
    const comissao = V * co / 100;

    const terceirizados = dados.terceirizados || [];
    const equipe = dados.equipe || [];
    const despesas = dados.despesas || [];
    const totalTerceiros = terceirizados.reduce((s, t) => s + parseFloat(t.custo || 0), 0);
    const totalEquipe = equipe.reduce((s, e) => s + (pBR(e.mediaHora || 0) * pBR(e.horas || 0)), 0);
    const totalDespesas = despesas.reduce((s, d) => s + pBR(d.valor || 0), 0);
    const receitaLiquida = V - impostos - taxaAdm - comissao;
    const lucro = receitaLiquida - totalTerceiros - totalEquipe - totalDespesas;

    const planRows = [
      ['RECEITA', '', ''],
      ['Valor Total do Contrato', '', formatBRL(V)],
      ['(-) Impostos', formatPerc(ip), formatBRL(impostos)],
      ['(-) Taxa Administrativa', formatPerc(ta), formatBRL(taxaAdm)],
      ['(-) Comissão', formatPerc(co), formatBRL(comissao)],
      ['= Receita Líquida', '', formatBRL(receitaLiquida)],
      ['', '', ''],
      ['CUSTOS', '', ''],
      ['(-) Terceirizados', '', formatBRL(totalTerceiros)],
      ['(-) Equipe Interna', '', formatBRL(totalEquipe)],
      ['(-) Despesas Gerais', '', formatBRL(totalDespesas)],
      ['', '', ''],
      ['= LUCRO ESTIMADO', '', formatBRL(lucro)],
      ['% Lucro', '', formatPerc(V > 0 ? (lucro / V) * 100 : 0)],
    ];

    planRows.forEach((row) => {
      const r = wsPlan.addRow(row);
      if (row[0].startsWith('=') || row[0] === 'RECEITA' || row[0] === 'CUSTOS') {
        r.font = { bold: true };
        r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDDE1FA' } };
      }
    });

    wsPlan.getColumn(1).width = 40;
    wsPlan.getColumn(2).width = 15;
    wsPlan.getColumn(3).width = 20;

    // ── Aba: Cronograma de Medições ──
    const wsMed = wb.addWorksheet('Cronograma Medições');
    wsMed.addRow(['Etapa / Medição', 'Previsão', 'Valor (R$)', '% do Contrato']).font = { bold: true };

    const medicoesPlan = dados.medicoes || [];
    for (const m of medicoesPlan) {
      wsMed.addRow([m.etapa, m.dataPrevisao, formatBRL(m.valor), formatPerc(m.percentual)]);
    }

    const totalMed = medicoesPlan.reduce((s, m) => s + pBR(m.valor || 0), 0);
    const totalPercMed = medicoesPlan.reduce((s, m) => s + pBR(m.percentual || 0), 0);
    const totalRow = wsMed.addRow(['TOTAL', '', formatBRL(totalMed), formatPerc(totalPercMed)]);
    totalRow.font = { bold: true };

    wsMed.getColumn(1).width = 40;
    wsMed.getColumn(2).width = 15;
    wsMed.getColumn(3).width = 20;
    wsMed.getColumn(4).width = 15;

    // ── Aba: Serviços Terceirizados ──
    const wsTerc = wb.addWorksheet('Serviços Terceirizados');
    wsTerc.addRow(['Task ID', 'Serviço', 'Vínculo', 'Ref. Contrato (R$)', 'Custo (R$)', '% Geral']).font = { bold: true };

    for (const t of terceirizados) {
      const percGeral = V > 0 ? (parseFloat(t.custo || 0) / V) * 100 : 0;
      wsTerc.addRow([t.taskId, t.servico, t.vinculo, formatBRL(t.valorRef), formatBRL(t.custo), formatPerc(percGeral)]);
    }

    const tRow = wsTerc.addRow(['TOTAL TERCEIROS', '', '', '', formatBRL(totalTerceiros), formatPerc(V > 0 ? (totalTerceiros / V) * 100 : 0)]);
    tRow.font = { bold: true };

    ['A', 'B', 'C', 'D', 'E', 'F'].forEach((col, i) => {
      wsTerc.getColumn(i + 1).width = [15, 35, 25, 20, 20, 12][i];
    });

    // ── Envia resposta ──
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Planejamento_${nomeSeguro(plan.Nome_Projeto)}_${carimboArquivo()}.xlsx"`);

    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    next(err);
  }
});

// ── GET /api/relatorios/planejamento/:idProjeto/pdf ───────────────────────────
router.get('/planejamento/:idProjeto/pdf', async (req, res, next) => {
  try {
    const plan = await db.findOne('Planejamentos', (p) => p.ID_Projeto === req.params.idProjeto);
    if (!plan) return res.status(404).json({ error: 'Planejamento não encontrado.' });
    const projetoDoPdf = await db.findOne('Projetos_Contratos', (p) => p.ID_Projeto === req.params.idProjeto);
    if (negarSeOutroSetor(req, res, projetoDoPdf && projetoDoPdf.Setor)) return;

    const doc = new PDFDocument({ margin: 50, size: 'A4', bufferPages: true });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Planejamento_${nomeSeguro(plan.Nome_Projeto)}_${carimboArquivo()}.pdf"`);
    doc.pipe(res);

    // Cabeçalho na identidade da Jota Barros
    PDF.cabecalho(doc, { titulo: 'Planejamento financeiro', subtitulo: `${plan.Nome_Projeto || ''} · Metodologia PAR` });

    // Informações Gerais
    PDF.secao(doc, 'Informações gerais');
    doc.font('Helvetica').fontSize(10).fillColor(PDF.COR.texto);

    const info = [
      ['Projeto', plan.Nome_Projeto],
      ['Cliente', plan.Cliente],
      ['Nº Contrato / O.S.', plan.Nr_Contrato_OS],
      ['Empresa', plan.Empresa],
      ['Setor', plan.Setor],
      ['Tipologia', plan.Tipologia],
      ['Resp. Planejamento', plan.Resp_Planejamento],
      ['Resp. Aprovação', plan.Resp_Aprovacao],
    ];

    info.forEach(([label, value]) => {
      doc.text(`${label}: `, { continued: true }).text(value || '—', { fillColor: '#374151' });
    });

    doc.moveDown(1);
    // Parâmetros Financeiros
    PDF.secao(doc, 'Parâmetros financeiros');
    doc.font('Helvetica').fontSize(10).fillColor(PDF.COR.texto);

    const V = pBR(plan.Valor_Contrato || 0);
    const ip = Math.max(pBR(plan.Impostos_Perc || 16.33), 16.33);
    const ta = pBR(plan.Taxa_Adm_Perc || 12);
    const co = COMISSAO_FIXA_PERC;
    const impostos = V * ip / 100;
    const taxaAdm = V * ta / 100;
    const comissao = V * co / 100;

    let dados = {};
    try { dados = JSON.parse(plan.Dados_JSON || '{}'); } catch {}

    const terceirizados = dados.terceirizados || [];
    const equipe = dados.equipe || [];
    const despesas = dados.despesas || [];
    const totalTerceiros = terceirizados.reduce((s, t) => s + parseFloat(t.custo || 0), 0);
    const totalEquipe = equipe.reduce((s, e) => s + (pBR(e.mediaHora || 0) * pBR(e.horas || 0)), 0);
    const totalDespesas = despesas.reduce((s, d) => s + pBR(d.valor || 0), 0);
    const receitaLiquida = V - impostos - taxaAdm - comissao;
    const lucro = receitaLiquida - totalTerceiros - totalEquipe - totalDespesas;

    [
      ['Valor Total do Contrato', formatBRL(V)],
      ['Impostos (' + ip + '%)', formatBRL(impostos)],
      ['Taxa Administrativa (' + ta + '%)', formatBRL(taxaAdm)],
      ['Comissão (' + co + '%)', formatBRL(comissao)],
      ['Receita Líquida', formatBRL(receitaLiquida)],
      ['Total Terceirizados', formatBRL(totalTerceiros)],
      ['Total Equipe Interna', formatBRL(totalEquipe)],
      ['Total Despesas Gerais', formatBRL(totalDespesas)],
      ['Lucro Estimado', formatBRL(lucro) + ` (${V > 0 ? ((lucro / V) * 100).toFixed(1) : 0}%)`],
    ].forEach(([label, value]) => {
      doc.text(`${label}: `, { continued: true }).text(value);
    });

    doc.moveDown(2);

    // Assinaturas
    const ySign = doc.y;
    doc.fontSize(10).fillColor(PDF.COR.texto);
    doc.text('_______________________________', 80, ySign);
    doc.text('Elaborado por', 80, ySign + 15, { align: 'left', width: 200 });
    doc.text(plan.Resp_Planejamento || '', 80, ySign + 30);

    doc.text('_______________________________', 320, ySign);
    doc.text('Aprovado por', 320, ySign + 15, { align: 'left', width: 200 });
    doc.text(plan.Resp_Aprovacao || '', 320, ySign + 30);

    PDF.rodape(doc, { documento: `Planejamento financeiro - ${plan.Nome_Projeto || ''}` });
    doc.end();
  } catch (err) {
    next(err);
  }
});

// GET /api/relatorios/terceirizados — relatório de todos os terceirizados
router.get('/terceirizados', async (req, res, next) => {
  try {
    const [tercs, projects, ocs] = await Promise.all([
      db.readSheet('Terceirizados'),
      db.readSheet('Projetos_Contratos'),
      db.readSheet('OrdensCompra_OPP'),
    ]);
    const map = {};
    for (const p of projects) { map[p.ID_Projeto] = { nome: p.Nome, valor: pBR(p.Valor_Global || 0) }; }

    // Valor_Contratado não vem preenchido na tabela crua de Terceirizados — o
    // valor de verdade mora na Ordem de Compra vinculada (igual já é feito em
    // backend/src/routes/terceirizados.js). Sem esse cruzamento, essa tela
    // mostrava R$ 0,00 pra praticamente todo mundo.
    const porOC = {};
    for (const oc of ocs) {
      const id = String(oc.ID_OC || '').trim();
      if (id) porOC[id] = pBROpp(oc.Valor_Total || 0);
    }

    const idsVisiveis = idsProjetosVisiveis(req.user, projects);
    const tercsVisiveis = idsVisiveis ? tercs.filter((t) => idsVisiveis.has(t.ID_Projeto)) : tercs;
    const enriched = tercsVisiveis.map((t) => {
      const proj = map[t.ID_Projeto] || {};
      const valorOC = t.OC ? porOC[String(t.OC).trim()] : undefined;
      const valorContratado = valorOC !== undefined && valorOC > 0 ? valorOC : pBR(t.Valor_Contratado || 0);
      return {
        ...t,
        Valor_Contratado: String(valorContratado),
        nomeProjeto: proj.nome || '',
        percContrato: proj.valor > 0 ? ((valorContratado / proj.valor) * 100).toFixed(2) : '0',
      };
    });

    res.json(enriched);
  } catch (err) {
    next(err);
  }
});

// PO só enxerga projetos do seu setor nos relatórios de auditoria (os demais perfis veem tudo).
function restringirAuditoria(req, projetos, terceirizados, alertas) {
  const ids = idsProjetosVisiveis(req.user, projetos);
  if (!ids) return [projetos, terceirizados, alertas];
  return [projetos.filter((p) => ids.has(p.ID_Projeto)), terceirizados.filter((t) => ids.has(t.ID_Projeto)), alertas.filter((a) => ids.has(a.ID_Projeto))];
}

// ── Helpers de auditoria ──────────────────────────────────────────────────────

async function buildAuditData(projetos, terceirizados, alertas) {
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);

  // Excluir listas genéricas de fase (sub-listas dentro de pastas)
  const NOMES_IGNORAR = /^(projetos internos|projetos externos|planejamento|execução|finalização|overview|backlog|painel de projetos|execução de projetos|0_padronizações)$/i;

  const projetosReais = projetos.filter((p) => {
    const nome = (p.Nome || '').trim();
    if (NOMES_IGNORAR.test(nome)) return false;
    if (p.Setor && p.Setor.trim() !== '' && nome !== p.Setor.trim()) return false;
    return p.ID_ClickUp || p.Cliente || p.Setor;
  });

  // Usa dados já sincronizados do Google Sheets (sem chamada à API do ClickUp)
  const results = [];
  for (const p of projetosReais) {
    const clienteDisplay = (p.Cliente || p.Setor || '—').trim();
    const venc = p.Data_Entrega_Contrato ? new Date(p.Data_Entrega_Contrato) : null;
    const vencido = venc && venc < hoje && p.Status !== 'Concluído';

    // Progresso já sincronizado do ClickUp (atualiza a cada 15 min via cron)
    const progresso = parseInt(p.Progresso_Perc || 0);

    const tercsProj = terceirizados.filter((t) => t.ID_Projeto === p.ID_Projeto && t.Status !== 'Cancelado');
    const tercPendentes = tercsProj.filter((t) => !['Pago', 'Concluído'].includes(t.Status)).length;

    const statusAtrasado = p.Status?.toLowerCase().includes('atrasado');

    // Alertas ativos para este projeto
    const alertasProj = (alertas || []).filter((a) => a.ID_Projeto === p.ID_Projeto && a.Status?.toLowerCase() === 'ativo');
    const temSemResponsavel = alertasProj.some(a => a.Tipo_Alerta === 'SEM_RESPONSAVEL');
    const temAtrasada = alertasProj.some(a => a.Tipo_Alerta === 'TAREFA_ATRASADA');
    const temSemPrazo = alertasProj.some(a => a.Tipo_Alerta === 'PRAZO_NAO_DEFINIDO');

    const erros = [];
    if (vencido) erros.push('Projeto vencido (data de entrega ultrapassada).');
    if (statusAtrasado && !vencido) erros.push('Projeto com status Atrasado.');
    if (tercPendentes > 0 && tercPendentes > tercsProj.length / 2) erros.push(`${tercPendentes} terceirizado(s) com pagamento pendente.`);
    if (temSemResponsavel) erros.push('Há tarefas sem responsável atribuído.');
    if (temAtrasada) erros.push('Há tarefas atrasadas no ClickUp.');
    if (temSemPrazo) erros.push('Projeto sem data de entrega definida.');

    results.push({
      ID_Projeto: p.ID_Projeto,
      Cliente: clienteDisplay,
      Nome: p.Nome,
      Setor: p.Setor || '',
      Status: p.Status,
      Vencimento: p.Data_Entrega_Contrato || '',
      Progresso: progresso,
      TercPendentes: tercPendentes,
      TercTotal: tercsProj.length,
      AlertasAtivos: alertasProj.length,
      Link_ClickUp: p.Link_ClickUp || '',
      Auditoria: erros.length > 0 ? 'ERRO' : 'OK',
      Erros: erros,
    });
  }

  // Ordena: projetos com ERRO primeiro
  results.sort((a, b) => {
    if (a.Auditoria === 'ERRO' && b.Auditoria !== 'ERRO') return -1;
    if (a.Auditoria !== 'ERRO' && b.Auditoria === 'ERRO') return 1;
    return 0;
  });

  return results;
}

// ── GET /api/relatorios/auditoria ─────────────────────────────────────────────
router.get('/auditoria', withTimeout(20000), async (req, res, next) => {
  try {
    const [projetos, terceirizados, alertas] = await Promise.all([
      db.readSheet('Projetos_Contratos'),
      db.readSheet('Terceirizados'),
      db.readSheet('Alertas'),
    ]);
    const [projetosVis, tercVis, alertasVis] = restringirAuditoria(req, projetos, terceirizados, alertas);
    const data = await buildAuditData(projetosVis, tercVis, alertasVis);
    res.json({ projetos: data, geradoEm: new Date().toISOString() });
  } catch (err) {
    next(err);
  }
});

// ── GET /api/relatorios/auditoria/pdf ─────────────────────────────────────────
router.get('/auditoria/pdf', withTimeout(25000), async (req, res, next) => {
  try {
    const [projetos, terceirizados, alertas] = await Promise.all([
      db.readSheet('Projetos_Contratos'),
      db.readSheet('Terceirizados'),
      db.readSheet('Alertas'),
    ]);
    const [projetosVis, tercVis, alertasVis] = restringirAuditoria(req, projetos, terceirizados, alertas);
    const data = await buildAuditData(projetosVis, tercVis, alertasVis);
    const erros = data.filter((p) => p.Auditoria === 'ERRO');

    const doc = new PDFDocument({ margin: 45, size: 'A4', layout: 'landscape', bufferPages: true });
    res.setHeader('Content-Type', 'application/pdf');
    const dataStr = new Date().toLocaleDateString('pt-BR');
    res.setHeader('Content-Disposition', `attachment; filename="Auditoria_${carimboArquivo()}.pdf"`);
    doc.pipe(res);

    // ── Cabeçalho na identidade da Jota Barros ──
    PDF.cabecalho(doc, { titulo: 'Relatório de auditoria', subtitulo: `Gerado em ${dataStr}` });

    // ── Tabela ──
    const cols = [
      { label: 'CLIENTE', width: 100 },
      { label: 'PROJETO', width: 200 },
      { label: 'STATUS', width: 100 },
      { label: 'VENCIMENTO', width: 80 },
      { label: 'PROGRESSO', width: 70 },
      { label: 'PEND/TERC', width: 65 },
      { label: 'AUDITORIA', width: 65 },
    ];

    const tableTop = doc.y;
    let x = 45;

    // Header row
    doc.rect(45, tableTop, cols.reduce((s, c) => s + c.width, 0), 18).fill(PDF.COR.indigo);
    doc.fontSize(8).fillColor('#FFFFFF');
    cols.forEach((col) => {
      doc.text(col.label, x + 3, tableTop + 5, { width: col.width - 6, align: 'left' });
      x += col.width;
    });

    let y = tableTop + 18;
    doc.fontSize(8);

    data.forEach((row, i) => {
      const rowH = 20;

      // Nova página ANTES de desenhar a linha
      if (y > doc.page.height - 80) {
        doc.addPage({ layout: 'landscape' });
        y = 45;
      }

      const bg = i % 2 === 0 ? PDF.COR.nevoa : '#FFFFFF';
      doc.rect(45, y, cols.reduce((s, c) => s + c.width, 0), rowH).fill(bg);

      const cells = [
        row.Cliente,
        row.Nome,
        row.Status,
        row.Vencimento ? new Date(row.Vencimento).toLocaleDateString('pt-BR') : '—',
        `${row.Progresso}%`,
        `${row.TercPendentes} / ${row.TercTotal}`,
        row.Auditoria,
      ];

      x = 45;
      cells.forEach((val, ci) => {
        const isErro = ci === 6 && val === 'ERRO';
        const isVenc = ci === 3 && row.Auditoria === 'ERRO';
        doc.fillColor(isErro ? PDF.COR.vermelho : isVenc ? PDF.COR.vermelho : PDF.COR.texto);
        doc.text(String(val), x + 3, y + 6, { width: cols[ci].width - 6, align: 'left', lineBreak: false });
        x += cols[ci].width;
      });

      y += rowH;
    });

    doc.moveDown(1);
    y += 10;

    // ── Inconformidades ──
    if (erros.length > 0) {
      doc.rect(45, y, cols.reduce((s, c) => s + c.width, 0), 20).fill(PDF.COR.vermelhoFundo);
      doc.fontSize(10).fillColor(PDF.COR.vermelho).text('Inconformidades encontradas (checklist de ajustes)', 48, y + 5);
      y += 24;

      erros.forEach((p) => {
        doc.fontSize(8).fillColor(PDF.COR.vermelho).text(`ERRO: ${p.Cliente} > ${p.Nome}`, 55, y);
        y += 12;
        p.Erros.forEach((e) => {
          doc.fillColor(PDF.COR.texto).text(`- ${e}`, 65, y);
          y += 11;
        });
        y += 2;
        if (y > doc.page.height - 60) { doc.addPage({ layout: 'landscape' }); y = 45; }
      });
    }

    PDF.rodape(doc, { documento: 'Relatório de auditoria' });
    doc.end();
  } catch (err) {
    next(err);
  }
});

// ── GET /api/relatorios/auditoria/excel ───────────────────────────────────────
router.get('/auditoria/excel', withTimeout(25000), async (req, res, next) => {
  try {
    const [projetos, terceirizados, alertas] = await Promise.all([
      db.readSheet('Projetos_Contratos'),
      db.readSheet('Terceirizados'),
      db.readSheet('Alertas'),
    ]);
    const [projetosVis, tercVis, alertasVis] = restringirAuditoria(req, projetos, terceirizados, alertas);
    const data = await buildAuditData(projetosVis, tercVis, alertasVis);

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Sistema PAR — Jota Barros Projetos';
    const ws = wb.addWorksheet('Auditoria de Projetos');

    ws.columns = [
      { header: 'Cliente',      key: 'Cliente',      width: 28 },
      { header: 'Projeto',      key: 'Nome',         width: 40 },
      { header: 'Setor',        key: 'Setor',        width: 20 },
      { header: 'Status',       key: 'Status',       width: 22 },
      { header: 'Vencimento',   key: 'Vencimento',   width: 14 },
      { header: 'Progresso %',  key: 'Progresso',    width: 13 },
      { header: 'Terc. Pend.',  key: 'TercPendentes',width: 12 },
      { header: 'Terc. Total',  key: 'TercTotal',    width: 12 },
      { header: 'Alertas',      key: 'AlertasAtivos',width: 10 },
      { header: 'Auditoria',    key: 'Auditoria',    width: 12 },
      { header: 'Inconformidades', key: 'Erros',     width: 60 },
    ];

    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };

    for (const p of data) {
      const row = ws.addRow({
        ...p,
        Vencimento: p.Vencimento ? new Date(p.Vencimento).toLocaleDateString('pt-BR') : '—',
        Erros: (p.Erros || []).join(' | '),
      });
      if (p.Auditoria === 'ERRO') {
        row.getCell('Auditoria').font = { bold: true, color: { argb: 'FFDC2626' } };
        row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF1F2' } };
      }
    }

    const dateStr = new Date().toLocaleDateString('pt-BR').replace(/\//g, '-');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Auditoria_${carimboArquivo()}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
