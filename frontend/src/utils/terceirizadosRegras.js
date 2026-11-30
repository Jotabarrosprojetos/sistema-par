// Regras de exibição e soma da tela de Terceirizados (decisões do Beto em 30/11/2026). Testado em frontend/test/terceirizados-regras.test.mjs
import { parseDinheiro as parseBRL } from './dinheiro.js'

// Valores vêm do servidor como texto BR ("10.500,00") ou número em texto; parseBRL lê os dois.
export function valoresDaLinha(t) {
  const contratado = parseBRL(t.Valor_Contratado || 0)
  const pago = parseBRL(t.Valor_Liquidado || 0)
  const saldo = parseBRL(t.Saldo ?? (contratado - pago))
  return { contratado, pago, saldo }
}

// Concluído no ClickUp e pago por inteiro: sai da lista por padrão (decisão de 30/11).
// Se ainda houver saldo, continua aparecendo; sem valor contratado, também (falta preencher, não está pago).
export function ehConcluidoEPago(t) {
  const concluido = (t.Status_ClickUp || '').toLowerCase().includes('conclu')
  const { contratado, saldo } = valoresDaLinha(t)
  return concluido && contratado > 0 && saldo <= 0
}

export function ehCancelado(t) {
  return t.Status === 'Cancelado' || (t.Status_ClickUp || '').toLowerCase().includes('cancel')
}

export function linkTarefaClickUp(t) {
  const id = String(t.ID_Tarefa_ClickUp || '').trim()
  return id ? `https://app.clickup.com/t/${encodeURIComponent(id)}` : ''
}

// Responsável pode ter vindo do ClickUp como JSON de usuários.
export function nomeResponsavel(raw) {
  if (!raw) return ''
  try {
    const j = JSON.parse(raw)
    if (Array.isArray(j)) return j.map(u => u.username || u.name || u.email || '').filter(Boolean).join(', ')
    if (j && typeof j === 'object') return j.username || j.name || j.email || ''
  } catch { /* texto simples */ }
  return String(raw)
}

// Soma só das linhas visíveis; cancelados ficam fora; saldo é a soma dos saldos de cada linha.
export function somarLinhas(linhas) {
  const validas = linhas.filter(t => !ehCancelado(t))
  let contratado = 0, pago = 0, saldo = 0
  for (const t of validas) {
    const v = valoresDaLinha(t)
    contratado += v.contratado
    pago += v.pago
    saldo += v.saldo
  }
  return { contratado, pago, saldo, linhas: validas.length, canceladosFora: linhas.length - validas.length }
}
