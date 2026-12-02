import { useState, useEffect, useCallback, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'react-hot-toast'
import api from '../utils/api'
import { useTheme } from '../contexts/ThemeContext'
import { reais, dataBR, somaCentavos } from '../utils/reuniaoFormat'

// Pagamentos da semana (Beto, 01/12/2026): quem tem a permissão de encaminhar marca o que vai para a aprovação; todos os envolvidos
// veem as listas a que têm direito. A decisão e o documento final estão em ListaPagamento.jsx.

export default function Pagamentos() {
  const { isDark } = useTheme()
  const navigate = useNavigate()
  const c = { card: isDark ? '#1E293B' : '#ffffff', borda: isDark ? '#334155' : '#E2E8F0', texto: isDark ? '#F1F5F9' : '#0F172A', suave: isDark ? '#94A3B8' : '#475569', fraco: isDark ? '#64748B' : '#94A3B8', ruim: '#B91C1C' }
  const [dados, setDados] = useState(null)
  const [cand, setCand] = useState(null)
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [marcados, setMarcados] = useState({})
  const [obs, setObs] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const enviando = useRef(false) // trava imediata contra duplo clique (o estado só muda no próximo desenho)

  const carregarListas = useCallback(() => api.get('/pagamentos/listas').then((r) => setDados(r.data)).catch(() => setDados({ listas: [], permissoes: {} })), [])
  const carregarCand = useCallback(async (o = {}) => {
    try {
      const p = new URLSearchParams(); if (o.de ?? de) p.set('de', o.de ?? de); if (o.ate ?? ate) p.set('ate', o.ate ?? ate); if (o.atualizar) p.set('atualizar', '1')
      const r = await api.get(`/pagamentos/candidatos?${p}`, { timeout: 120000 })
      setCand(r.data); if (!de && !ate) { setDe(r.data.periodo.de); setAte(r.data.periodo.ate) }
    } catch (e) { toast.error(e.response?.data?.error || 'Erro ao ler os pagamentos do OPP') }
  }, [de, ate])
  useEffect(() => { carregarListas() }, [carregarListas])
  useEffect(() => { if (dados?.permissoes?.encaminha) carregarCand() }, [dados?.permissoes?.encaminha]) // eslint-disable-line react-hooks/exhaustive-deps

  const todos = cand ? [...cand.pagar.noPeriodo, ...cand.pagar.atrasadas] : []
  const ids = Object.keys(marcados).filter((k) => marcados[k])
  const totalMarcado = somaCentavos(todos.filter((t) => marcados[t.id]).map((t) => t.aberto))

  async function encaminhar() {
    if (!ids.length) return toast.error('Marque ao menos um pagamento.')
    if (!window.confirm(`Encaminhar ${ids.length} pagamento(s), ${reais(totalMarcado)}, para a aprovação da diretoria?`)) return
    if (enviando.current) return
    enviando.current = true
    setOcupado(true)
    try {
      let confirma = false
      for (let tentativa = 0; tentativa < 2; tentativa++) {
        try {
          const r = await api.post('/pagamentos/listas', { de: cand.periodo.de, ate: cand.periodo.ate, ids, observacao: obs, confirmaReaparecidos: confirma })
          toast.success('Lista encaminhada.'); navigate(`/pagamentos/${r.data.id}`); return
        } catch (e) {
          const d = e.response?.data
          if (d?.codigo === 'REAPARECE' && !confirma) {
            const linhas = d.itens.map((i) => `• ${i.fornecedor} (${reais(i.valorCentavos)})`).join(', ')
            const texto = `ATENÇÃO: estes pagamentos já foram autorizados numa lista anterior e continuam em aberto no OPP:

${linhas}

Confirme com a Roberta ou a Gabriela se a baixa ficou pendente. Encaminhar mesmo assim?`
            if (!window.confirm(texto)) return
            confirma = true
          } else { toast.error(d?.error || 'Erro ao encaminhar'); return }
        }
      }
    } finally { enviando.current = false; setOcupado(false) }
  }

  const botao = (ativo) => ({ padding: '7px 14px', borderRadius: 8, border: `1.5px solid ${ativo ? '#7C3AED' : c.borda}`, background: ativo ? '#EDE9FE' : c.card, color: ativo ? '#7C3AED' : c.texto, fontWeight: 700, fontSize: 12, cursor: 'pointer' })
  const perm = dados?.permissoes || {}

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto', paddingBottom: 40 }}>
      <h1 style={{ fontSize: 24, fontWeight: 900, color: c.texto, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Pagamentos da semana</h1>
      <p style={{ fontSize: 13, color: c.suave, marginBottom: 16 }}>Quem tem a permissão de encaminhar marca os pagamentos; a diretoria decide item a item. O Paulo dá a ciência quando a lista vem da Roberta.</p>

      {perm.encaminha && (
        <section style={{ background: c.card, border: `1px solid ${c.borda}`, borderRadius: 14, padding: 18, marginBottom: 20 }}>
          <div style={{ fontWeight: 800, color: c.texto, marginBottom: 10 }}>Encaminhar pagamentos para aprovação</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 12 }}>
            <label style={{ fontSize: 12, color: c.suave }}>De <input type="date" value={de} onChange={(e) => setDe(e.target.value)} style={{ marginLeft: 4, padding: '6px 8px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto }} /></label>
            <label style={{ fontSize: 12, color: c.suave }}>até <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} style={{ marginLeft: 4, padding: '6px 8px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto }} /></label>
            <button onClick={() => { setMarcados({}); carregarCand({ de, ate }) }} style={botao(true)}>Aplicar período</button>
            <button onClick={() => { setMarcados({}); carregarCand({ de, ate, atualizar: true }) }} style={botao()}>Atualizar do OPP</button>
          </div>
          {cand?.listaAberta && (
            <div style={{ background: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', borderRadius: 10, padding: '10px 14px', fontSize: 13, fontWeight: 600, marginBottom: 12 }}>
              Já existe uma lista aberta, criada por {cand.listaAberta.criadaPor} ({cand.listaAberta.status}). Só uma lista fica aberta por vez: <Link to={`/pagamentos/${cand.listaAberta.id}`} style={{ color: '#7C3AED' }}>abra essa lista</Link> e conclua ou cancele antes de montar outra.
            </div>
          )}
          {!cand ? <div style={{ color: c.suave, fontSize: 13 }}>Lendo o OPP...</div> : (
            <>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <button onClick={() => setMarcados(Object.fromEntries(cand.pagar.noPeriodo.map((t) => [t.id, true])))} style={botao()}>Marcar tudo do período</button>
                <button onClick={() => setMarcados({})} style={botao()}>Limpar marcas</button>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead><tr style={{ textAlign: 'left', color: c.fraco }}><th /><th style={{ padding: '6px 8px' }}>Vencimento</th><th style={{ padding: '6px 8px' }}>Fornecedor</th><th style={{ padding: '6px 8px' }}>Descrição</th><th style={{ padding: '6px 8px', textAlign: 'right' }}>Em aberto</th></tr></thead>
                  <tbody>
                    {todos.map((t) => (
                      <tr key={t.id} style={{ borderTop: `1px solid ${c.borda}`, color: c.texto }}>
                        <td style={{ padding: '6px 8px' }}><input type="checkbox" checked={!!marcados[t.id]} onChange={(e) => setMarcados((m) => ({ ...m, [t.id]: e.target.checked }))} /></td>
                        <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{dataBR(t.vencimento)}{t.diasAtraso ? <span style={{ color: c.ruim, fontSize: 11 }}> ({t.diasAtraso}d atraso)</span> : null}</td>
                        <td style={{ padding: '6px 8px', fontWeight: 700 }}>{t.parte}</td>
                        <td style={{ padding: '6px 8px', color: c.suave }}>
                          {[t.descricao, t.observacao].filter(Boolean).join(' · ')}
                          {cand.avisos?.[t.id] && <div style={{ fontSize: 11, fontWeight: 700, marginTop: 2, color: cand.avisos[t.id].tipo === 'REAPARECE_APROVADO' ? '#B91C1C' : '#B45309' }}>{cand.avisos[t.id].tipo === 'REAPARECE_APROVADO' ? '⚠ ' : '↺ '}{cand.avisos[t.id].texto}</div>}
                        </td>
                        <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 800 }}>{reais(t.aberto)}</td>
                      </tr>
                    ))}
                    {todos.length === 0 && <tr><td colSpan={5} style={{ padding: 12, color: c.suave }}>Nada em aberto neste período.</td></tr>}
                  </tbody>
                </table>
              </div>
              <input value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Observação para a diretoria (opcional)" style={{ width: '100%', boxSizing: 'border-box', marginTop: 10, padding: '8px 10px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto }} />
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}>
                <button disabled={ocupado || !ids.length || !!cand.listaAberta} onClick={encaminhar} style={botao(true)}>{ocupado ? 'Enviando...' : `Encaminhar ${ids.length} pagamento(s)`}</button>
                <span style={{ fontSize: 13, color: c.suave }}>Marcado: <b style={{ color: c.texto }}>{reais(totalMarcado)}</b>. O que você não marcar aparece para a diretoria, à parte.</span>
              </div>
            </>
          )}
        </section>
      )}

      <section style={{ background: c.card, border: `1px solid ${c.borda}`, borderRadius: 14, padding: 18 }}>
        <div style={{ fontWeight: 800, color: c.texto, marginBottom: 10 }}>Listas</div>
        {!dados ? <div style={{ color: c.suave, fontSize: 13 }}>Carregando...</div> : dados.listas.length === 0 ? <div style={{ color: c.suave, fontSize: 13 }}>Nenhuma lista para você ainda.</div> : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr style={{ textAlign: 'left', color: c.fraco }}><th style={{ padding: '6px 8px' }}>Período</th><th style={{ padding: '6px 8px' }}>Criada por</th><th style={{ padding: '6px 8px' }}>Situação</th><th style={{ padding: '6px 8px', textAlign: 'right' }}>Itens</th><th style={{ padding: '6px 8px', textAlign: 'right' }}>Aprovado</th><th /></tr></thead>
            <tbody>
              {dados.listas.map((l) => (
                <tr key={l.id} style={{ borderTop: `1px solid ${c.borda}`, color: c.texto }}>
                  <td style={{ padding: '6px 8px' }}>{dataBR(l.periodo.de)} a {dataBR(l.periodo.ate)}</td>
                  <td style={{ padding: '6px 8px' }}>{l.criadaPor}</td>
                  <td style={{ padding: '6px 8px', fontWeight: 700 }}>{l.status}</td>
                  <td style={{ padding: '6px 8px', textAlign: 'right' }}>{l.qtdItens}</td>
                  <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 800 }}>{reais(l.totais.aprovadoCentavos)}</td>
                  <td style={{ padding: '6px 8px' }}><Link to={`/pagamentos/${l.id}`} style={{ color: '#7C3AED', fontWeight: 700 }}>Abrir</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}
