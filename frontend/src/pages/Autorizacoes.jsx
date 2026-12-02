import { useState, useEffect, useCallback, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'react-hot-toast'
import api from '../utils/api'
import { useTheme } from '../contexts/ThemeContext'
import { reais, dataBR } from '../utils/reuniaoFormat'

// Autorizações de pagamento (excepcionais), Beto 02/12/2026: lista do que o usuário pode ver, pedido novo (quem tem a marca de
// encaminhar, só sem lista aberta) e a verificação do documento (número e código, exige login).

export default function Autorizacoes() {
  const { isDark } = useTheme()
  const navigate = useNavigate()
  const c = { card: isDark ? '#1E293B' : '#ffffff', borda: isDark ? '#334155' : '#E2E8F0', texto: isDark ? '#F1F5F9' : '#0F172A', suave: isDark ? '#94A3B8' : '#475569', ruim: '#B91C1C' }
  const [dados, setDados] = useState(null)
  const [cand, setCand] = useState(null)
  const [escolhido, setEscolhido] = useState('')
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const enviando = useRef(false)
  const [num, setNum] = useState('')
  const [cod, setCod] = useState('')
  const [verif, setVerif] = useState(null)

  const carregar = useCallback(() => api.get('/autorizacoes').then((r) => setDados(r.data)).catch(() => setDados({ autorizacoes: [], permissoes: {} })), [])
  useEffect(() => { carregar() }, [carregar])
  async function abrirPedido() {
    try { const r = await api.get('/autorizacoes/candidatos', { timeout: 120000 }); setCand(r.data) } catch (e) { toast.error(e.response?.data?.error || 'Erro ao ler os pagamentos do OPP') }
  }
  async function pedir() {
    if (enviando.current) return
    if (!escolhido) return toast.error('Escolha o pagamento.')
    enviando.current = true; setOcupado(true)
    try {
      let confirma = false
      for (let tentativa = 0; tentativa < 2; tentativa++) {
        try {
          const r = await api.post('/autorizacoes', { idTitulo: escolhido, motivo, confirmaReaparecido: confirma })
          toast.success('Autorização solicitada.'); navigate(`/autorizacoes/${r.data.id}`); return
        } catch (e) {
          const d = e.response?.data
          // a trava só solta no fim: o segundo envio, depois da confirmação, roda com o botão ainda travado
          if (d?.codigo === 'REAPARECE' && !confirma && window.confirm(`ATENÇÃO: ${d.aviso}

Solicitar mesmo assim?`)) { confirma = true; continue }
          if (d?.codigo !== 'REAPARECE') toast.error(d?.error || 'Erro ao solicitar')
          return
        }
      }
    } finally { enviando.current = false; setOcupado(false) }
  }
  async function verificar() {
    try { const r = await api.get('/autorizacoes/verificar', { params: { numero: num, codigo: cod } }); setVerif(r.data) } catch (e) { setVerif({ confere: false, motivo: e.response?.data?.error || 'Erro ao verificar' }) }
  }

  if (!dados) return <div style={{ padding: 24, color: c.suave }}>Carregando…</div>
  const caixa = { background: c.card, border: `1px solid ${c.borda}`, borderRadius: 12, padding: 16, marginBottom: 12 }
  const campo = { padding: 8, borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto }
  return (
    <div className="par-espaco">
      <h2 style={{ margin: '0 0 4px', color: c.texto }}>Autorizações de pagamento</h2>
      <p style={{ marginTop: 0, fontSize: 13, color: c.suave }}>Pagamento excepcional, um por vez, só quando não há lista aberta. O Financeiro baixa o documento em PDF depois de encaminhado.</p>

      {dados.permissoes?.encaminha && (
        <div style={caixa}>
          <b style={{ color: c.texto }}>Solicitar uma autorização</b>
          {!cand && <div style={{ marginTop: 8 }}><button onClick={abrirPedido} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: '#1D4ED8', color: '#fff', cursor: 'pointer' }}>Escolher o pagamento</button></div>}
          {cand?.listaAberta && <div style={{ marginTop: 8, color: c.ruim, fontSize: 13 }}>Há uma lista aberta (criada por {cand.listaAberta.criadaPor}, {cand.listaAberta.status}). Conclua ou cancele a lista antes: <Link to={`/pagamentos/${cand.listaAberta.id}`}>abrir a lista</Link>.</div>}
          {cand && !cand.listaAberta && (
            <div style={{ marginTop: 8, display: 'grid', gap: 8 }}>
              {cand.truncado && <div style={{ color: c.ruim, fontSize: 13 }}>A leitura do OPP pode estar incompleta. Avise o desenvolvimento.</div>}
              <select value={escolhido} onChange={(e) => setEscolhido(e.target.value)} style={campo}>
                <option value="">— escolha o pagamento em aberto —</option>
                {cand.titulos.map((t) => <option key={t.id} value={t.id} disabled={t.emAutorizacao}>{dataBR(t.vencimento)} · {t.fornecedor} · {reais(t.valorCentavos)}{t.emAutorizacao ? ' (já em autorização)' : ''}</option>)}
              </select>
              <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={3} placeholder="Por que este pagamento não pode esperar a lista? (mínimo 10 caracteres)" style={campo} />
              <div><button disabled={ocupado} onClick={() => pedir()} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: '#15803D', color: '#fff', cursor: ocupado ? 'wait' : 'pointer' }}>{ocupado ? 'Enviando...' : 'Solicitar autorização'}</button></div>
            </div>
          )}
        </div>
      )}

      <div style={caixa}>
        <b style={{ color: c.texto }}>Autorizações</b>
        {dados.autorizacoes.length === 0 && <div style={{ marginTop: 8, color: c.suave, fontSize: 13 }}>Nenhuma autorização para você ver.</div>}
        {dados.autorizacoes.map((a) => (
          <Link key={a.id} to={`/autorizacoes/${a.id}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '8px 0', borderTop: `1px solid ${c.borda}`, textDecoration: 'none', color: c.texto, fontSize: 14, flexWrap: 'wrap' }}>
            <span>{a.numero} · {a.fornecedor} · {reais(a.valorCentavos)} · vence {dataBR(a.vencimento)}</span>
            <span style={{ color: c.suave }}>{a.status}</span>
          </Link>
        ))}
      </div>

      <div style={caixa}>
        <b style={{ color: c.texto }}>Verificar documento</b>
        <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input value={num} onChange={(e) => setNum(e.target.value)} placeholder="Número (AUT-XXXXXXXX)" style={campo} />
          <input value={cod} onChange={(e) => setCod(e.target.value)} placeholder="Código de autenticidade" style={{ ...campo, minWidth: 280 }} />
          <button onClick={verificar} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: '#1E3A8A', color: '#fff', cursor: 'pointer' }}>Verificar</button>
        </div>
        {verif && <div style={{ marginTop: 8, fontWeight: 600, color: verif.confere ? '#15803D' : c.ruim }}>{verif.confere ? 'O documento CONFERE com o que está gravado.' : `NÃO confere. ${verif.motivo || ''}`}</div>}
      </div>
    </div>
  )
}
