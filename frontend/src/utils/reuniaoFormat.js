// Formatação do painel da reunião da diretoria (Beto, 01/12/2026). Valores vêm em CENTAVOS inteiros.

/** Centavos inteiros em reais, formato brasileiro. */
export function reais(centavos) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format((Number(centavos) || 0) / 100)
}

/** "2026-12-04" em "04/12/2026" (sem passar por Date, para não deslocar o dia pelo fuso). */
export function dataBR(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : ''
}

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

/** "2026-12" em "dezembro de 2026". */
export function mesBR(aaaamm) {
  const m = String(aaaamm || '').match(/^(\d{4})-(\d{2})/)
  return m ? `${MESES[Number(m[2]) - 1]} de ${m[1]}` : ''
}

/** Soma de centavos inteiros. */
export function somaCentavos(lista) {
  return (lista || []).reduce((s, v) => s + (Number(v) || 0), 0)
}

/**
 * Lê "257.863,50", "257863,50", "257863.50" ou 257863.5 e devolve o texto no formato BR que a rota aceita; vazio se não for número.
 * A conversão de verdade é do servidor (parseDinheiro); aqui só se evita enviar lixo evidente.
 */
export function saldoLegivel(texto) {
  const t = String(texto == null ? '' : texto).trim()
  return /^-?[\d.]+(,\d{1,2})?$|^-?\d+(\.\d{1,2})?$/.test(t)
}
