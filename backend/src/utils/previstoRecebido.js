/**
 * Previsto x recebido por projeto (decisão do Beto em 30/11/2026): para cada medição prevista no plano, o que de fato
 * foi recebido no OPP e quando (a data da baixa), e quanto tempo levou entre o previsto e o recebido.
 *
 * Fonte do "recebido": contas a receber do OPP do centro de custo do projeto (vencimento_rec, data_pagamento = data da
 * baixa, valor_pago, liquidado_rec). A ligação medição -> título usa a mesma regra da tela Mudanças de data
 * (datasRecebimento.casar): mesmo centro de custo e mesmo valor (tolerância de R$ 1). Não escreve em lugar nenhum.
 *
 * [PENDENTE DE VALIDAÇÃO com o Beto e a Roberta: a "data prevista" do plano ora é a data da medição, ora já é o
 * vencimento (ver datasRecebimento.js). Por isso a tela mostra os dois prazos: dias após a data prevista do plano e
 * dias após o vencimento do título no OPP.]
 */
const { casar, lerData } = require('./datasRecebimento');

const DIA = 86400000;

function iso(d) {
  return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null;
}
// Número da medição no texto: "MEDIÇÃO 04", "4ª MEDIÇÃO", "Medição nº 4". null se não houver.
function numeroDaMedicao(texto) {
  const t = String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // "Medição 3" primeiro (vence "Lote 12 Medição 3"); depois "4ª medição", sem pegar o fim de um número maior ("2026 medição").
  let m = t.match(/medicao\s*(?:n[oªº°.]*\s*)?0*(\d{1,2})(?!\d)/);
  if (m) return Number(m[1]);
  m = t.match(/(?<!\d)(\d{1,2})\s*[aoªº°]?\s*medicao/);
  return m ? Number(m[1]) : null;
}

// Segunda passada (30/11/2026): o valor do título muda um pouco depois do plano (ajuste, glosa, arredondamento).
// Casa por número da medição no nome + valor até 5% de diferença, só quando há um único candidato.
const TOLERANCIA_PERCENTUAL = 5;
function casarPorDescricao(medicoesLivres, titulosLivres) {
  const pares = [];
  const usados = new Set();
  for (const m of medicoesLivres) {
    const n = m.semNome ? null : numeroDaMedicao(m.etapa); // sem nome no plano, a posição não vale como número
    if (n === null || !m.valor) continue;
    const cand = titulosLivres.filter((t) => !usados.has(t.id) && numeroDaMedicao(t.descricao) === n
      && Math.abs(t.valor - m.valor) / m.valor * 100 <= TOLERANCIA_PERCENTUAL);
    if (cand.length === 1) { usados.add(cand[0].id); pares.push({ medicao: m, titulo: cand[0], via: 'descricao' }); }
  }
  return { pares, usados };
}

function dias(a, b) { return a && b ? Math.round((a - b) / DIA) : null; }
const arred2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * medsPlan: [{ etapa, percentual, valor, dataPrevisao }]  (já com números)
 * titulos:  [{ id, valor, vencimento, descricao, liquidado, dataPagamento, valorPago }] do centro de custo do projeto
 */
function montarRecebimentos({ medsPlan = [], titulos = [], chave = null, nomeProjeto = '', hoje = new Date() }) {
  const hojeD = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const vinculado = chave !== null && chave !== undefined && chave !== '';

  const medicoes = medsPlan.map((m, i) => ({
    id: i, projeto: nomeProjeto, chave: vinculado ? chave : undefined,
    etapa: m.etapa || `Medição ${i + 1}`, semNome: !m.etapa, valor: Number(m.valor) || 0, dataPrevisao: m.dataPrevisao || '',
  }));
  const tits = titulos.map((t) => ({ ...t, chave: vinculado ? chave : undefined }));
  const primeira = vinculado ? casar(medicoes, tits) : { pares: [], semMedicao: [], semTitulo: [] };
  const segunda = vinculado ? casarPorDescricao(primeira.semTitulo, primeira.semMedicao) : { pares: [], usados: new Set() };
  const pares = [...primeira.pares, ...segunda.pares];
  const semMedicao = primeira.semMedicao.filter((t) => !segunda.usados.has(t.id));
  const parDaMedicao = new Map(pares.map((p) => [p.medicao.id, p]));

  const linhas = medsPlan.map((m, i) => {
    const par = parDaMedicao.get(i);
    const prevista = lerData(m.dataPrevisao);
    const base = {
      ordem: i + 1, etapa: medicoes[i].etapa, percentualPrevisto: m.percentual ?? null,
      valorPrevisto: arred2(m.valor), dataPrevista: iso(prevista),
      situacao: null, diferencaValor: null, valorRecebido: null, dataRecebimento: null, vencimentoOPP: null,
      diasAposPrevisao: null, diasAposVencimento: null, diasEmAtraso: null, ligacao: null, tituloId: null,
    };
    if (!vinculado) return { ...base, situacao: 'sem_vinculo' };
    if (!par) {
      const atrasada = prevista && prevista < hojeD;
      return { ...base, situacao: atrasada ? 'sem_titulo_vencida' : 'sem_titulo', diasEmAtraso: atrasada ? dias(hojeD, prevista) : null };
    }
    const t = par.titulo;
    const venc = lerData(t.vencimento);
    const diferencaValor = arred2(t.valor - base.valorPrevisto);
    const comum = { ...base, vencimentoOPP: iso(venc), ligacao: par.via, tituloId: t.id, diferencaValor: Math.abs(diferencaValor) <= 1 ? null : diferencaValor };
    if (t.liquidado) {
      const pago = lerData(t.dataPagamento);
      return {
        ...comum, situacao: 'recebida', valorRecebido: arred2(t.valorPago || t.valor), dataRecebimento: iso(pago),
        diasAposPrevisao: dias(pago, prevista), diasAposVencimento: dias(pago, venc),
      };
    }
    const vencida = venc && venc < hojeD;
    return { ...comum, situacao: vencida ? 'atrasada' : 'a_receber', diasEmAtraso: vencida ? dias(hojeD, venc) : null };
  });

  const recebidas = linhas.filter((l) => l.situacao === 'recebida');
  const media = (campo) => {
    const v = recebidas.map((l) => l[campo]).filter((x) => x !== null && x !== undefined);
    return v.length ? Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 10) / 10 : null;
  };
  const semMedicaoPrevista = semMedicao.map((t) => ({
    tituloId: t.id, descricao: t.descricao || '', valor: arred2(t.valor), vencimentoOPP: iso(lerData(t.vencimento)),
    situacao: t.liquidado ? 'recebida' : 'a_receber', valorRecebido: t.liquidado ? arred2(t.valorPago || t.valor) : null,
    dataRecebimento: t.liquidado ? iso(lerData(t.dataPagamento)) : null,
  }));
  return {
    linhas, semMedicaoPrevista,
    resumo: {
      previstas: linhas.length, recebidas: recebidas.length,
      aReceber: linhas.filter((l) => l.situacao === 'a_receber').length,
      atrasadas: linhas.filter((l) => l.situacao === 'atrasada' || l.situacao === 'sem_titulo_vencida').length,
      prazoMedioAposPrevisaoDias: media('diasAposPrevisao'),
      prazoMedioAposVencimentoDias: media('diasAposVencimento'),
    },
  };
}

module.exports = { montarRecebimentos, numeroDaMedicao };
