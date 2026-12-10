// Medições e faturamento: quatro momentos, marcas de atraso, período e somas (decisões do Beto em 30/11/2026).
// Testado em frontend/test/medicoes-momentos.test.mjs
import { parseDinheiro } from './dinheiro.js'

export const MOMENTOS = {
  medicao: 'Medição (em execução)',
  a_faturar: 'A faturar',
  faturado: 'Faturado (a receber)',
  recebido: 'Recebido',
}

const dia = (v) => String(v || '').slice(0, 10)

/**
 * O número do documento do Contas a Receber do OPP vem como "O.S. - parcela" (ex.: "78 - 1"), não como NF (dado real, 10/12/2026:
 * a base do documento é a O.S. da observação do título; a NF mesmo vem no texto, "NF_Nº 009"). Nr_NF nesse formato é o documento do OPP,
 * não nota fiscal: não conta como faturado e aparece na tela com o nome certo.
 */
// Regra estreita (revisão de 10/12/2026): só é documento do OPP quando a base antes do hífen é a O.S. (ou OC) da própria linha e a parcela tem 1 a 2
// dígitos. "503 - 1" numa linha sem O.S. 503 continua valendo como NF, porque o OPP também pode gravar "NF - parcela".
export const ehDocumentoOPP = (m) => {
  const mt = /^(\d+)\s*-\s*(\d{1,2})$/.exec(String((m && m.Nr_NF) || '').trim())
  if (!mt) return false
  const so = (v) => String(v == null ? '' : v).replace(/\D/g, '').replace(/^0+/, '')
  const base = so(mt[1])
  return !!base && (base === so(m.Nr_OS_OPP) || base === so(m.OC))
}
// O backend já separa (Doc_OPP e Nota_Fiscal, utils/documentoOPP.js); a regra local só vale para resposta antiga sem esses campos.
export const nfDaMedicao = (m) => {
  if (m && m.Nota_Fiscal !== undefined) return String(m.Nota_Fiscal || '')
  return m && m.Nr_NF && !ehDocumentoOPP(m) ? String(m.Nr_NF) : ''
}
export const documentoOPPDaMedicao = (m) => {
  if (m && m.Doc_OPP !== undefined) return String(m.Doc_OPP || '')
  return ehDocumentoOPP(m) ? String(m.Nr_NF).trim() : ''
}

/** 1 medição (sem O.S. e sem nota) · 2 a faturar (com O.S., sem nota) · 3 faturado (com nota, sem baixa) · 4 recebido (com baixa). */
export function momentoDaMedicao(m) {
  if (m.Status_Financeiro === 'Recebido') return 'recebido'
  if (nfDaMedicao(m)) return 'faturado'
  if (m.Nr_OS_OPP || m.OC) return 'a_faturar'
  return 'medicao'
}

export function dataPrevista(m) {
  return dia(m.Data_Prevista || m.Data_Previsao || '')
}

/** Duas marcas: medição vencida sem faturar (PO e comercial) e faturado vencido sem receber (financeiro). */
export function marcaDeAtraso(m, hoje = new Date()) {
  const h = dia(new Date(hoje.getTime() - hoje.getTimezoneOffset() * 60000).toISOString())
  const mo = momentoDaMedicao(m)
  if (mo === 'medicao' || mo === 'a_faturar') {
    const d = dataPrevista(m)
    return d && d < h ? 'vencida_sem_faturar' : null
  }
  if (mo === 'faturado') {
    const v = dia(m.Data_Vencimento)
    return v && v < h ? 'faturado_vencido' : null
  }
  return null
}

/** Faturadas e recebidas contam pelo vencimento da nota; as demais, pela data prevista da medição. */
export function dataParaPeriodo(m) {
  const mo = momentoDaMedicao(m)
  return mo === 'faturado' || mo === 'recebido' ? dia(m.Data_Vencimento) : dataPrevista(m)
}

export function valoresDaMedicao(m) {
  const total = parseDinheiro(m.Valor_Medicao || m.Valor || 0)
  const recebido = m.Status_Financeiro === 'Recebido' ? total : (m.valorRecebidoOPP || 0)
  return { total, recebido, saldo: Math.max(0, total - recebido) }
}

/** Soma só das linhas passadas (as visíveis); o saldo é a soma dos saldos de cada linha. */
export function somarMedicoes(linhas) {
  let total = 0, recebido = 0, saldo = 0
  for (const m of linhas) {
    const v = valoresDaMedicao(m)
    total += v.total; recebido += v.recebido; saldo += v.saldo
  }
  return { total, recebido, saldo, linhas: linhas.length }
}

/** [de, ate] em AAAA-MM-DD para o mês (mes de 1 a 12). */
export function intervaloDoMes(ano, mes) {
  const p = (n) => String(n).padStart(2, '0')
  const ultimo = new Date(ano, mes, 0).getDate()
  return [`${ano}-${p(mes)}-01`, `${ano}-${p(mes)}-${p(ultimo)}`]
}

export function mesRelativo(hoje, deslocamento) {
  const d = new Date(hoje.getFullYear(), hoje.getMonth() + deslocamento, 1)
  return intervaloDoMes(d.getFullYear(), d.getMonth() + 1)
}

/** true se a linha entra no período; sem data, fica fora quando há período. */
export function dentroDoPeriodo(m, de, ate) {
  if (!de && !ate) return true
  const d = dataParaPeriodo(m)
  if (!d) return false
  return !((de && d < de) || (ate && d > ate))
}
