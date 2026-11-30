// Dashboard de terceirizados (decisões do Beto em 30/11/2026). Testado em frontend/test/terceirizados-painel.test.mjs
//  - "atrasado" é só do fornecedor: prazo vencido e o fornecedor ainda não entregou (negociação, andamento, análise técnica, paralisado);
//  - "análise externa" é o cliente analisando uma entrega já feita: não é atraso do fornecedor; vira o número "aguardando análise do cliente";
//  - "pago e ainda em análise externa" é candidato a tarefa esquecida (se foi pago, o cliente provavelmente aprovou);
//  - o setor vem do projeto; limite de terceirizados por projeto: 20% do contrato, faixa amarela a 80% do limite (16%).
import { parseDinheiro } from './dinheiro.js'

export const LIMITE_CONTRATO_PERC = 20
export const FAIXA_AMARELA_PERC = LIMITE_CONTRATO_PERC * 0.8
export const SETORES_PAINEL = ['Arquitetura', 'Infraestrutura', 'Saneamento', 'Sem setor']

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
const dia = (v) => String(v || '').slice(0, 10)
const hojeIso = (hoje) => dia(new Date(hoje.getTime() - hoje.getTimezoneOffset() * 60000).toISOString())

export function setorNormalizado(t) {
  const s = norm(t.Setor)
  if (s.startsWith('arq')) return 'Arquitetura'
  if (s.startsWith('inf')) return 'Infraestrutura'
  if (s.startsWith('san')) return 'Saneamento'
  if (s.startsWith('adm')) return 'Administrativo'
  const p = norm(t.nomeProjeto)
  if (p.startsWith('arq')) return 'Arquitetura'
  if (p.startsWith('inf')) return 'Infraestrutura'
  if (p.startsWith('san')) return 'Saneamento'
  return 'Sem setor'
}

export function valoresDoTerceirizado(t) {
  const contratado = parseDinheiro(t.Valor_Contratado || 0)
  const pago = parseDinheiro(t.Valor_Liquidado || 0)
  const saldo = t.Saldo !== undefined && t.Saldo !== '' ? parseDinheiro(t.Saldo) : Math.max(0, contratado - pago)
  return { contratado, pago, saldo }
}

export function prazoDoTerceirizado(t) {
  return dia(t.Data_Vencimento || t.Data_Entrega_Prevista)
}

/** arquivada | cancelada | concluida | aguardando_cliente | atrasada_fornecedor | no_prazo */
export function situacaoNoPainel(t, hoje = new Date()) {
  const st = norm(t.Status_ClickUp)
  if (st.includes('arquiv')) return 'arquivada'
  if (t.Status === 'Cancelado' || st.includes('cancel')) return 'cancelada'
  if (st.includes('conclu')) return 'concluida'
  if (st.includes('analise externa')) return 'aguardando_cliente'
  const prazo = prazoDoTerceirizado(t)
  return prazo && prazo < hojeIso(hoje) ? 'atrasada_fornecedor' : 'no_prazo'
}

export function pagoEmAnaliseExterna(t, hoje = new Date()) {
  if (situacaoNoPainel(t, hoje) !== 'aguardando_cliente') return false
  const v = valoresDoTerceirizado(t)
  return v.contratado > 0 && v.saldo <= 0
}

/** Filtros que a tela de Terceirizados entende pelo endereço (?filtro=...). */
export const FILTROS_PAINEL = {
  atrasados: { rotulo: 'Atrasados (fornecedor ainda não entregou)', vale: (t, h) => situacaoNoPainel(t, h) === 'atrasada_fornecedor' },
  aguardando_cliente: { rotulo: 'Aguardando análise do cliente', vale: (t, h) => situacaoNoPainel(t, h) === 'aguardando_cliente' },
  pago_em_analise: { rotulo: 'Pagos e ainda em análise externa (verificar se a tarefa deve ser concluída)', vale: (t, h) => pagoEmAnaliseExterna(t, h) },
}

export function resumoPorSetor(rows, hoje = new Date()) {
  const vazio = () => ({ atrasados: 0, aguardandoCliente: 0, saldoCondicionado: 0, pagoEmAnalise: 0 })
  const porSetor = Object.fromEntries(SETORES_PAINEL.map((s) => [s, vazio()]))
  const total = vazio()
  for (const t of rows) {
    const sit = situacaoNoPainel(t, hoje)
    const setor = setorNormalizado(t)
    const alvo = porSetor[setor] || porSetor['Sem setor'] // setor fora da lista do painel (ex.: Administrativo) soma em "Sem setor"
    if (sit === 'atrasada_fornecedor') { alvo.atrasados++; total.atrasados++ }
    if (sit === 'aguardando_cliente') {
      const v = valoresDoTerceirizado(t)
      alvo.aguardandoCliente++; total.aguardandoCliente++
      alvo.saldoCondicionado += v.saldo; total.saldoCondicionado += v.saldo
      if (pagoEmAnaliseExterna(t, hoje)) { alvo.pagoEmAnalise++; total.pagoEmAnalise++ }
    }
  }
  return { porSetor, total }
}

/** Soma dos terceirizados (sem cancelados e arquivados) por projeto contra o contrato; Percentual_Contrato já vem por linha. */
export function limitesPorProjeto(rows) {
  const mapa = new Map()
  for (const t of rows) {
    const sit = situacaoNoPainel(t)
    if (sit === 'arquivada' || sit === 'cancelada' || !t.ID_Projeto) continue
    const p = mapa.get(t.ID_Projeto) || { idProjeto: t.ID_Projeto, nome: t.nomeProjeto || t.ID_Projeto, setor: setorNormalizado(t), contratado: 0, perc: 0, itens: 0 }
    p.contratado += valoresDoTerceirizado(t).contratado
    p.perc += parseFloat(String(t.Percentual_Contrato ?? '0').replace(',', '.')) || 0
    p.itens++
    mapa.set(t.ID_Projeto, p)
  }
  return [...mapa.values()]
    .map((p) => ({ ...p, perc: Math.round(p.perc * 100) / 100, faixa: p.perc >= LIMITE_CONTRATO_PERC ? 'acima' : p.perc >= FAIXA_AMARELA_PERC ? 'amarela' : 'ok' }))
    .sort((a, b) => b.perc - a.perc)
}
