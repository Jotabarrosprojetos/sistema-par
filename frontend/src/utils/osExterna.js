// O campo dataInicioOS do planejamento guarda, desde o início do Par, o Nº da O.S. externa (texto, ex.: "2026/0142").
// A data real da O.S. fica em dataOsExterna. Estas funções evitam tratar o número como data ("Invalid Date", NaN).
export function ehDataISO(v) {
  const m = String(v == null ? '' : v).match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return false
  const [a, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const t = new Date(Date.UTC(a, mes - 1, d))
  return t.getUTCFullYear() === a && t.getUTCMonth() === mes - 1 && t.getUTCDate() === d
}

/** AAAA-MM-DD vira DD/MM/AAAA; texto que não é data volta como está; vazio vira "—". */
export function dataOuTexto(v) {
  if (v == null || String(v).trim() === '') return '—'
  if (!ehDataISO(v)) return String(v)
  const [a, m, d] = String(v).slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}

/** Rótulo certo para o valor de dataInicioOS: data de verdade ou número da O.S. */
export function rotuloInicioOS(v) {
  return ehDataISO(v) ? 'Início O.S.' : 'Nº O.S. Externa'
}

/** Dias entre duas datas AAAA-MM-DD; null se alguma não for data. */
export function diasEntre(de, ate) {
  if (!ehDataISO(de) || !ehDataISO(ate)) return null
  const t = (v) => { const [a, m, d] = String(v).slice(0, 10).split('-').map(Number); return Date.UTC(a, m - 1, d) }
  return Math.round((t(ate) - t(de)) / 86400000)
}
