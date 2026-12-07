// Vínculo por parcela (bloco 1.2, desenho aprovado pelo Beto em 06/12/2026): liga a parcela (medição) ao título do OPP pelo CÓDIGO do título
// (id_conta_rec). Centro de custo, documento e valor só SUGEREM; uma pessoa confirma. Valor sozinho nunca grava. Funções puras.
const { titulosPorCentroCusto } = require('./recebidoOPP');
const { parseDinheiro } = require('./dinheiro');

const SITUACAO_ATIVO = 'ativo';
const SITUACAO_DESFEITO = 'desfeito';
const TOLERANCIA = 1; // R$ 1 (desenho, seção 5)
const num = (v) => { const n = parseDinheiro(v); return Number.isFinite(n) ? n : 0; };
const r2 = (n) => Math.round(n * 100) / 100;

const ativos = (vinculos) => (vinculos || []).filter((v) => String(v.Situacao) === SITUACAO_ATIVO);

/** Documento no formato "<O.S.> - <parcela>" (ex.: "113 - 4"). Devolve { os, parcela } ou null. O formato real no OPP é [PENDENTE DE VALIDAÇÃO com a Roberta]. */
function lerDocumento(doc) {
  const m = String(doc || '').trim().match(/^(\d+)\s*[-–/]\s*(\d+)$/);
  return m ? { os: m[1], parcela: Number(m[2]) } : null;
}

/**
 * Sugere título para cada parcela sem vínculo ativo, dentro de UM projeto.
 * parcelas: [{ id, idx (0..), valor, nf, nrOS }]; titulos: lista de titulosPorCentroCusto do centro de custo do projeto;
 * idsJaLigados: Set de id_conta_rec com vínculo ativo em qualquer parcela do Par. Cada título é sugerido a no máximo uma parcela.
 * Confiança: alta (documento = O.S. – parcela e a parcela bate com a ordem), média (mesma NF e valor ±R$ 1), baixa (só valor ±R$ 1; nunca confirma sozinha).
 */
function sugerir({ parcelas, titulos, idsJaLigados = new Set() }) {
  const livres = (titulos || []).filter((t) => t.idConta && !idsJaLigados.has(String(t.idConta)));
  const usados = new Set();
  const out = new Map();
  const passos = [
    ['alta', (p, t) => { const d = lerDocumento(t.doc); return !!d && Number.isInteger(p.idx) && d.parcela === p.idx + 1 && (!p.nrOS || String(p.nrOS) === d.os); }, 'Documento no formato O.S. – parcela e a parcela bate com a ordem.'],
    ['media', (p, t) => !!p.nf && String(p.nf).trim() === String(t.doc).trim() && Math.abs(num(p.valor) - t.face) <= TOLERANCIA, 'Mesma NF e valor igual (±R$ 1).'],
    ['baixa', (p, t) => Math.abs(num(p.valor) - t.face) <= TOLERANCIA, 'Só o valor é igual (±R$ 1). Confira antes de confirmar.'],
  ];
  for (const [confianca, casa, motivo] of passos) {
    for (const p of parcelas || []) {
      if (out.has(p.id)) continue;
      const t = livres.find((x) => !usados.has(String(x.idConta)) && casa(p, x));
      if (!t) continue;
      usados.add(String(t.idConta));
      out.set(p.id, { idConta: String(t.idConta), doc: t.doc, valorTitulo: t.face, valorPago: t.pago, liquidado: t.liquidado, confianca, motivo });
    }
  }
  return out;
}

/** Recebido da parcela = soma do valor pago dos títulos ativos (lidos do OPP na hora; o Par não copia o valor). Diferença = pago − valor da parcela ("a conciliar"). */
function recebidoDaParcela(valorParcela, vinculosDaParcela, titulosPorId) {
  let pago = 0; let faltando = 0;
  for (const v of vinculosDaParcela) {
    const t = titulosPorId.get(String(v.ID_Conta_Rec_OPP));
    if (!t) { faltando += 1; continue; }
    pago += t.liquidado ? t.pago : 0;
  }
  return { pago: r2(pago), diferenca: r2(pago - num(valorParcela)), titulosNaoEncontrados: faltando };
}

/**
 * Valida a confirmação. parcela: { id, idProjeto }; titulo: item de titulosPorCentroCusto do centro de custo do PROJETO (ou null se não está lá);
 * vinculos: todos os vínculos (para a trava de um título só em uma parcela ativa).
 */
function avaliarConfirmacao({ parcela, titulo, vinculos }) {
  if (!parcela) return { ok: false, codigo: 'PARCELA_NAO_ENCONTRADA', erro: 'Parcela não encontrada (o plano pode ter mudado; recarregue a página).' };
  if (!titulo || !titulo.idConta) return { ok: false, codigo: 'TITULO_FORA_DO_PROJETO', erro: 'Este título não é do centro de custo do projeto.' };
  const jaLigado = ativos(vinculos).find((v) => String(v.ID_Conta_Rec_OPP) === String(titulo.idConta));
  if (jaLigado) return { ok: false, codigo: 'TITULO_JA_LIGADO', erro: 'Este título já está ligado a uma parcela. Desfaça o outro vínculo antes.' };
  return { ok: true };
}

/** Índice dos títulos de um centro de custo por id_conta_rec. */
const titulosPorId = (titulos) => new Map((titulos || []).filter((t) => t.idConta).map((t) => [String(t.idConta), t]));

module.exports = { SITUACAO_ATIVO, SITUACAO_DESFEITO, ativos, lerDocumento, sugerir, recebidoDaParcela, avaliarConfirmacao, titulosPorId, titulosPorCentroCusto };
