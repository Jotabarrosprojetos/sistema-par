// Preparação dos dados da aba Evolução do relatório da semana (05/12/2026). Funções puras, sem tela.
const dm = (iso) => String(iso || '').slice(5, 10).split('-').reverse().join('/')

/** Variação em pontos percentuais entre o último e o penúltimo ponto; null quando falta um dos dois percentuais. */
export function variacaoPontos(pontos, chave) {
  const n = pontos.length
  if (n < 2) return null
  const a = pontos[n - 2][chave]?.pct
  const b = pontos[n - 1][chave]?.pct
  if (a === null || a === undefined || b === null || b === undefined) return null
  return Math.round((b - a) * 10) / 10
}

/** Duas séries por tipo (real e estimada), para a estimada sair pontilhada e continuar na real sem buraco. */
export function serieAtrasadas(pontos) {
  return pontos.map((p, i) => {
    const estimado = p.origem === 'reconstruido'
    const colaEstimada = estimado || (i > 0 && pontos[i - 1].origem === 'reconstruido')
    const f = (chave) => (p[chave]?.pct ?? null)
    return {
      rotulo: dm(p.data), data: p.data,
      aprovReal: !estimado ? f('aprovacao') : null, aprovEstimada: colaEstimada ? f('aprovacao') : null,
      medReal: !estimado ? f('medicao') : null, medEstimada: colaEstimada ? f('medicao') : null,
    }
  })
}

/** Barras da semana: cada intervalo entre duas fotos. adiadas null = ainda não se mede (precisa de duas fotos reais). */
export function serieFluxo(semanas) {
  return semanas.map((s) => ({ rotulo: dm(s.ate), resolvidas: s.resolvidas, novas: s.novas, adiadas: s.adiadas }))
}

export const temAdiadas = (semanas) => semanas.some((s) => s.adiadas !== null && s.adiadas !== undefined)

/** Texto do cartão de variação: sentido (melhorou/piorou/igual) e o tom. */
export function descreverVariacao(v) {
  if (v === null || v === undefined) return { texto: 'sem comparação ainda', tom: undefined }
  if (v === 0) return { texto: '= igual à segunda passada', tom: undefined }
  const pts = `${String(Math.abs(v)).replace('.', ',')} ponto${Math.abs(v) === 1 ? '' : 's'}`
  return v < 0 ? { texto: `▼ ${pts} a menos que a segunda passada`, tom: 'ok' } : { texto: `▲ ${pts} a mais que a segunda passada`, tom: 'critico' }
}
