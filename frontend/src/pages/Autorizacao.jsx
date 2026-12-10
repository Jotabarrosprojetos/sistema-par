import { useState, useEffect, useCallback } from 'react'
import { useParams, Link } from 'react-router-dom'
import { toast } from 'react-hot-toast'
import api from '../utils/api'
import { useTheme } from '../contexts/ThemeContext'
import { reais, dataBR } from '../utils/reuniaoFormat'

// Uma autorização excepcional de pagamento (Beto, 02/12/2026): um pagamento só, mesmo caminho da lista.
// Roberta ou Paulo solicita -> Paulo dá a ciência -> Beto OU Cláudio aprova ou reprova -> Paulo encaminha ao Financeiro, devolve
// com justificativa (pedido de reavaliação) ou encerra. Depois de encaminhada, o Financeiro baixa o PDF com o código de autenticidade.

const COR = { 'Aguardando ciência': '#B45309', 'Aguardando aprovação': '#B45309', 'Aguardando validação': '#1D4ED8', 'Encaminhada ao Financeiro': '#15803D', 'Encerrada (reprovada)': '#64748B', Cancelada: '#64748B' }
const dh = (iso) => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('pt-BR') }

export function AutorizacaoView({ a, c, ocupado, aoCiencia, aoDecidir, aoEncaminhar, aoDevolver, aoEncerrar, aoCancelar, aoBaixar }) {
  const p = a.permissoes || {}
  const validador = p.daCiencia && String(a.cientePorId) === String(a.meuId)
  const podeCancelar = !['Encaminhada ao Financeiro', 'Encerrada (reprovada)', 'Cancelada'].includes(a.status) && (String(a.solicitadaPorId) === String(a.meuId) || p.daCiencia)
  const botao = (cor) => ({ padding: '8px 14px', borderRadius: 8, border: 'none', background: cor, color: '#fff', fontWeight: 600, cursor: ocupado ? 'wait' : 'pointer', opacity: ocupado ? 0.6 : 1 })
  const linha = (rotulo, valor) => valor ? <div style={{ marginBottom: 8 }}><div style={{ fontSize: 11, fontWeight: 700, color: c.suave, textTransform: 'uppercase' }}>{rotulo}</div><div style={{ fontSize: 14, color: c.texto }}>{valor}</div></div> : null
  return (
    <div className="par-espaco">
      <div style={{ background: c.card, border: `1px solid ${c.borda}`, borderRadius: 12, padding: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <h2 style={{ margin: 0, fontSize: 18, color: c.texto }}>Autorização de pagamento {a.numero}</h2>
          <span style={{ fontWeight: 700, color: COR[a.status] || c.suave }}>{a.status}</span>
        </div>
        <div style={{ marginTop: 12 }}>
          {linha('Fornecedor', a.fornecedor)}
          {linha('Descrição', a.descricao)}
          {linha('Vencimento', dataBR(a.vencimento))}
          {linha('Valor', reais(a.valorCentavos))}
          {a.motivoCategoria ? linha('Categoria do motivo', a.motivoCategoria) : null}
          {linha('Motivo da autorização excepcional', a.motivoPedido)}
          {a.aviso && <div style={{ padding: 10, borderRadius: 8, border: `1px solid ${c.ruim}`, color: c.ruim, fontSize: 13, marginBottom: 8 }}>{a.aviso}</div>}
          {linha('Solicitada por', `${a.solicitadaPor} em ${dh(a.solicitadaEm)}`)}
          {linha('Ciência', a.cientePor ? `Diretor Administrativo (${a.cientePor}) em ${dh(a.cienteEm)}` : '')}
          {linha('Decisão', a.decisao ? `${a.decisao} por Diretor (${a.decididaPor}) em ${dh(a.decididaEm)}${a.decisaoMotivo ? ' — ' + a.decisaoMotivo : ''}` : '')}
          {(a.devolucoes || []).map((d, i) => <div key={i}>{linha('Pedido de reavaliação', `Diretor Administrativo (${d.por}) em ${dh(d.em)}: ${d.justificativa} (decisão anterior: ${d.decisaoAnterior} por Diretor (${d.decididaPor})${d.motivoAnterior ? ' — ' + d.motivoAnterior : ''})`)}</div>)}
          {linha('Encaminhada ao Financeiro', a.encaminhadaPor ? `Diretor Administrativo (${a.encaminhadaPor}) em ${dh(a.encaminhadaEm)}` : '')}
          {linha('Encerrada', a.encerradaPor ? `${a.encerradaPor} em ${dh(a.encerradaEm)}` : '')}
          {linha('Cancelada', a.canceladaPor ? `${a.canceladaPor} em ${dh(a.canceladaEm)} — ${a.canceladaMotivo}` : '')}
          {a.status === 'Encaminhada ao Financeiro' && a.opp && <div style={{ fontSize: 13, color: a.opp === 'EM_ABERTO' ? c.ruim : c.suave, marginBottom: 8 }}>{a.opp === 'EM_ABERTO' ? 'Ainda em aberto no OPP: dê a baixa depois de pagar.' : 'Não localizado na leitura do OPP (já baixado ou fora da janela de datas): confira.'}</div>}
          {a.codigo && <div style={{ fontFamily: 'monospace', fontSize: 14, color: c.texto }}>Código de autenticidade: {a.codigo}</div>}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
          {a.status === 'Aguardando ciência' && p.daCiencia && <button disabled={ocupado} onClick={aoCiencia} style={botao('#1D4ED8')}>Dar ciência</button>}
          {a.status === 'Aguardando aprovação' && a.podeDecidir && <>
            <button disabled={ocupado} onClick={() => aoDecidir('Aprovado')} style={botao('#15803D')}>Aprovar</button>
            <button disabled={ocupado} onClick={() => aoDecidir('Reprovado')} style={botao('#B91C1C')}>Reprovar</button>
          </>}
          {a.status === 'Aguardando aprovação' && !a.podeDecidir && <span style={{ fontSize: 13, color: c.suave }}>Aguardando a aprovação de um dos diretores.</span>}
          {a.status === 'Aguardando validação' && validador && a.decisao === 'Aprovado' && <button disabled={ocupado} onClick={aoEncaminhar} style={botao('#15803D')}>Encaminhar ao Financeiro</button>}
          {a.status === 'Aguardando validação' && validador && a.decisao === 'Reprovado' && <button disabled={ocupado} onClick={aoEncerrar} style={botao('#64748B')}>Encerrar (aceitar a reprovação)</button>}
          {a.status === 'Aguardando validação' && validador && <button disabled={ocupado} onClick={aoDevolver} style={botao('#B45309')}>Devolver à diretoria (pedir reavaliação)</button>}
          {a.status === 'Aguardando validação' && !validador && <span style={{ fontSize: 13, color: c.suave }}>Aguardando a validação do Diretor Administrativo.</span>}
          {a.status === 'Encaminhada ao Financeiro' && <button disabled={ocupado} onClick={aoBaixar} style={botao('#1E3A8A')}>Baixar o documento (PDF)</button>}
          {podeCancelar && <button disabled={ocupado} onClick={aoCancelar} style={{ ...botao('#fff'), color: c.ruim, border: `1px solid ${c.ruim}` }}>Cancelar a autorização</button>}
        </div>
      </div>
    </div>
  )
}

export default function Autorizacao() {
  const { id } = useParams()
  const { isDark } = useTheme()
  const c = { card: isDark ? '#1E293B' : '#ffffff', borda: isDark ? '#334155' : '#E2E8F0', texto: isDark ? '#F1F5F9' : '#0F172A', suave: isDark ? '#94A3B8' : '#475569', ruim: '#B91C1C' }
  const [a, setA] = useState(null)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const carregar = useCallback(() => api.get(`/autorizacoes/${id}`).then((r) => { setA(r.data); setErro('') }).catch((e) => setErro(e.response?.data?.error || 'Autorização não encontrada.')), [id])
  useEffect(() => { carregar() }, [carregar])

  async function acao(fn, ok) {
    setOcupado(true)
    try { await fn(); toast.success(ok); await carregar() } catch (e) { toast.error(e.response?.data?.error || 'Erro'); await carregar() } finally { setOcupado(false) }
  }
  async function baixar() {
    setOcupado(true)
    try {
      const r = await api.get(`/autorizacoes/${id}/pdf`, { responseType: 'blob' })
      const url = URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }))
      const l = document.createElement('a'); l.href = url; l.download = `${a.numero}.pdf`; l.click(); URL.revokeObjectURL(url)
    } catch (e) { toast.error('Não foi possível baixar o documento.') } finally { setOcupado(false) }
  }

  if (erro) return <div style={{ padding: 24, color: c.ruim }}>{erro} <Link to="/autorizacoes">Voltar</Link></div>
  if (!a) return <div style={{ padding: 24, color: c.suave }}>Carregando…</div>
  return (
    <>
      <div style={{ marginBottom: 8 }}><Link to="/autorizacoes" style={{ fontSize: 13 }}>Autorizações de pagamento</Link></div>
      <AutorizacaoView a={a} c={c} ocupado={ocupado}
        aoCiencia={() => acao(() => api.post(`/autorizacoes/${id}/ciencia`), 'Ciência registrada.')}
        aoDecidir={(decisao) => {
          let motivo = ''
          if (decisao === 'Reprovado') { motivo = window.prompt('Motivo da reprovação (mínimo 10 caracteres):'); if (!motivo) return }
          else if (!window.confirm(`Aprovar o pagamento a ${a.fornecedor} (${reais(a.valorCentavos)})?`)) return
          acao(() => api.post(`/autorizacoes/${id}/decisao`, { decisao, motivo }), decisao === 'Aprovado' ? 'Aprovada.' : 'Reprovada.')
        }}
        aoEncaminhar={() => { if (window.confirm(`Encaminhar ao Financeiro o pagamento a ${a.fornecedor} (${reais(a.valorCentavos)})? O documento com o código de autenticidade será gerado.`)) acao(() => api.post(`/autorizacoes/${id}/encaminhar`), 'Encaminhada ao Financeiro.') }}
        aoDevolver={() => { const j = window.prompt('Justificativa do pedido de reavaliação (mínimo 20 caracteres):'); if (j) acao(() => api.post(`/autorizacoes/${id}/devolver`, { justificativa: j }), 'Devolvida à diretoria.') }}
        aoEncerrar={() => { if (window.confirm('Encerrar esta autorização reprovada?')) acao(() => api.post(`/autorizacoes/${id}/encerrar`), 'Encerrada.') }}
        aoCancelar={() => { const m = window.prompt('Motivo do cancelamento (mínimo 10 caracteres):'); if (m) acao(() => api.post(`/autorizacoes/${id}/cancelar`, { motivo: m }), 'Cancelada.') }}
        aoBaixar={baixar} />
    </>
  )
}
