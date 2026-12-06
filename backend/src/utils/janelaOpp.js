// Janela de datas da sincronização do OPP e conta a pagar a vencer (decisão do Beto, 06/12/2026).
// Antes a cópia local (Financeiro_OPP) ia de 12 meses atrás até hoje: conta a pagar com vencimento depois de hoje ficava de fora
// (476 das 512 em aberto no OPP). As despesas passam a ir também até N meses à frente; as receitas seguem até hoje.

const MESES_A_FRENTE_PADRAO = 12;
const MESES_A_FRENTE_MAXIMO = 36;

/** Meses à frente das despesas: inteiro de 0 a 36; vazio ou fora disso volta ao padrão (12). 0 desliga (volta a ser até hoje). */
function mesesAFrente(valor) {
  const t = String(valor === undefined || valor === null ? '' : valor).trim();
  if (!/^\d+$/.test(t)) return MESES_A_FRENTE_PADRAO;
  const n = Number(t);
  return n <= MESES_A_FRENTE_MAXIMO ? n : MESES_A_FRENTE_PADRAO;
}

const iso = (d) => d.toISOString().split('T')[0];

/** { inicio, fimReceitas, fimDespesas } em AAAA-MM-DD. Início: 12 meses atrás; receitas até hoje; despesas até hoje + meses. */
function janelaDeSync(agora, meses) {
  const inicio = new Date(agora); inicio.setMonth(inicio.getMonth() - 12);
  const fim = new Date(agora); fim.setMonth(fim.getMonth() + (Number.isInteger(meses) ? meses : MESES_A_FRENTE_PADRAO));
  return { inicio: iso(inicio), fimReceitas: iso(agora), fimDespesas: iso(fim) };
}

/** Data em AAAA-MM-DD, aceitando DD/MM/AAAA; vazia ou ilegível vira ''. */
function dataIso(v) {
  const s = String(v || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

/**
 * Despesa em aberto com vencimento depois de hoje (hojeIso = AAAA-MM-DD). Fica fora do "executado" do extrato: é compromisso,
 * não custo realizado. Sem data legível não é "a vencer" (não muda o que o extrato já mostrava).
 */
function contaAPagarAVencer(lancamento, hojeIso) {
  if (!lancamento || String(lancamento.Tipo || '').toLowerCase() !== 'despesa') return false;
  if (String(lancamento.Situacao || '').toLowerCase() === 'liquidado') return false;
  const v = dataIso(lancamento.Data_Vencimento);
  return v !== '' && v > hojeIso;
}

module.exports = { MESES_A_FRENTE_PADRAO, mesesAFrente, janelaDeSync, dataIso, contaAPagarAVencer };
