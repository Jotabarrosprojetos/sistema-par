// Conciliação da carteira (Beto, 06/12/2026): contrato x recebido x lançado no OPP, projeto a projeto, com o motivo de cada divergência.
// Regra: contrato = recebido + em aberto no OPP + a lançar no OPP. Se não fecha, a linha diz por quê. Função pura; só lê.
// Fonte do recebido e do aberto: títulos do OPP pelo centro de custo CONFIRMADO do plano (mesma regra do Dashboard Financeiro).
// Projeto sem centro de custo confirmado não é conferido: o contrato dele aparece à parte, nunca misturado ao recebido.
const { parseDinheiro } = require('./dinheiro');
const { titulosPorCentroCusto, resumoDosTitulos } = require('./recebidoOPP');

const TOLERANCIA = 1; // R$ 1,00, igual ao concluído do Par
const r2 = (n) => Math.round(n * 100) / 100;
const SITUACAO = {
  CONCILIADO: 'Conciliado',
  FALTA_LANCAR: 'Falta lançar no OPP',
  ACIMA: 'Lançado acima do contrato',
  SEM_CC: 'Sem centro de custo confirmado',
  SEM_VALOR: 'Sem valor de contrato',
};
const reais = (n) => 'R$ ' + Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * @param planos carteira aprovada (planosDaCarteira), um plano por projeto
 * @param projetos Projetos_Contratos
 * @param receitas títulos de contas a receber do OPP (lixeira fora)
 * @param hoje 'AAAA-MM-DD'
 */
function conciliarCarteira({ planos, projetos, receitas, hoje }) {
  const porId = new Map((projetos || []).map((p) => [p.ID_Projeto, p]));
  const porCC = titulosPorCentroCusto(receitas || []);
  const usosDoCC = {}; // centro de custo usado por mais de um plano da carteira conta o recebido em dobro
  for (const pl of planos || []) if (pl.ID_Centro_Custo_OPP) usosDoCC[String(pl.ID_Centro_Custo_OPP)] = (usosDoCC[String(pl.ID_Centro_Custo_OPP)] || 0) + 1;
  const linhas = (planos || []).map((pl) => {
    const proj = porId.get(pl.ID_Projeto) || {};
    const valor = parseDinheiro(pl.Valor_Contrato) > 0 ? parseDinheiro(pl.Valor_Contrato) : parseDinheiro(proj.Valor_Global);
    const cc = pl.ID_Centro_Custo_OPP ? String(pl.ID_Centro_Custo_OPP) : '';
    const base = { idProjeto: pl.ID_Projeto, nome: proj.Nome || pl.Nome_Projeto || '', setor: pl.Setor || proj.Setor || '', statusProjeto: proj.Status || '', valorContrato: r2(valor), centroCusto: cc, recebido: null, emAberto: null, vencido: null, aLancar: null, qtdTitulos: 0, alertas: [] };
    if (!(valor > 0)) return { ...base, situacao: SITUACAO.SEM_VALOR, motivo: 'O plano e o projeto estão sem valor de contrato; não há o que conferir.' };
    if (!cc) return { ...base, situacao: SITUACAO.SEM_CC, motivo: 'O plano não tem centro de custo do OPP confirmado; o Par não consegue dizer o que foi recebido nem o que está lançado. O Financeiro confirma o centro de custo.' };
    const titulos = porCC[cc] || [];
    const res = resumoDosTitulos(titulos, hoje);
    const recebido = res.totalPago; const emAberto = res.totalAberto; const vencido = res.totalVencido;
    const aLancar = r2(valor - recebido - emAberto);
    const alertas = [];
    if (vencido > 0) alertas.push('Título vencido em aberto: ' + reais(vencido));
    if (titulos.length === 0) alertas.push('Nenhum título deste centro de custo no OPP');
    if (usosDoCC[cc] > 1) alertas.push('Este centro de custo está em mais de um plano da carteira: recebido e em aberto podem estar contados em dobro');
    const pagoDiferente = res.titulos.filter((x) => x.situacao === 'Pago' && Math.abs((x.valorPago || 0) - (x.valorTitulo || 0)) > TOLERANCIA);
    if (pagoDiferente.length) alertas.push(`${pagoDiferente.length} título(s) pago(s) com valor diferente do lançado (retenção, desconto ou juros): a diferença pode aparecer como "a lançar" ou "acima do contrato"`);
    let situacao; let motivo;
    if (Math.abs(aLancar) <= TOLERANCIA) { situacao = SITUACAO.CONCILIADO; motivo = 'Contrato = recebido + em aberto no OPP.'; }
    else if (aLancar > 0) { situacao = SITUACAO.FALTA_LANCAR; motivo = `Contrato ${reais(valor)}, recebido ${reais(recebido)}, em aberto no OPP ${reais(emAberto)}: faltam ${reais(aLancar)} sem título lançado no OPP. O Financeiro lança o que está em execução e a receber.`; }
    else { situacao = SITUACAO.ACIMA; motivo = `Recebido ${reais(recebido)} mais em aberto ${reais(emAberto)} passam do contrato ${reais(valor)} em ${reais(-aLancar)}. Conferir valor do contrato (aditivo?), título duplicado ou centro de custo trocado.`; }
    return { ...base, recebido: r2(recebido), emAberto: r2(emAberto), vencido: r2(vencido), aLancar, qtdTitulos: titulos.length, alertas, situacao, motivo };
  });

  const conferidas = linhas.filter((l) => l.recebido !== null);
  const soma = (arr, k) => r2(arr.reduce((s, l) => s + (l[k] || 0), 0));
  const faltaLancar = r2(conferidas.filter((l) => l.aLancar > TOLERANCIA).reduce((s, l) => s + l.aLancar, 0));
  const excesso = r2(conferidas.filter((l) => l.aLancar < -TOLERANCIA).reduce((s, l) => s + -l.aLancar, 0));
  const pequenas = r2(conferidas.filter((l) => Math.abs(l.aLancar) <= TOLERANCIA).reduce((s, l) => s + l.aLancar, 0)); // dentro da tolerância
  const naoConferidas = linhas.filter((l) => l.recebido === null);
  const totais = {
    projetos: linhas.length,
    contrato: soma(linhas, 'valorContrato'),
    contratoConferido: soma(conferidas, 'valorContrato'),
    recebido: soma(conferidas, 'recebido'),
    emAberto: soma(conferidas, 'emAberto'),
    vencido: soma(conferidas, 'vencido'),
    faltaLancar, excesso, diferencaMinima: pequenas,
    semConferencia: { projetos: naoConferidas.length, valor: soma(naoConferidas, 'valorContrato') },
  };
  // a conta tem de fechar: contrato conferido = recebido + em aberto + a lançar - excesso + diferença mínima
  totais.fecha = Math.abs(totais.contratoConferido - (totais.recebido + totais.emAberto + faltaLancar - excesso + pequenas)) < 0.05;
  const contagem = {};
  for (const l of linhas) contagem[l.situacao] = (contagem[l.situacao] || 0) + 1;
  const comAlerta = linhas.filter((l) => l.alertas.length).length;
  return { linhas, totais, contagem, naoBatem: linhas.filter((l) => l.situacao !== SITUACAO.CONCILIADO).length, comAlerta };
}

module.exports = { conciliarCarteira, SITUACAO, TOLERANCIA };
