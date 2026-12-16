import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { ClipboardDocumentCheckIcon, BanknotesIcon, XMarkIcon, CheckIcon } from '@heroicons/react/24/outline'
import api from '../../utils/api'
import { formatDateTime } from '../../utils/formatters'
import { contagemDoBotao, avisoDeEncaminhada } from '../../utils/pendencias'
import { useAuth } from '../../contexts/AuthContext'

// Botões "Aprovações" e "Financeiro" do topo (Beto, 16/12/2026). O número conta pelo estado de cada plano, lista e
// autorização (GET /api/pendencias), não pelos avisos. Clicar abre a lista; clicar num item leva à página que precisa de atenção.
export default function BotoesPendencias({ btnStyle }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const location = useLocation()
  const [dados, setDados] = useState(null)
  const [avisos, setAvisos] = useState([])
  const [aberto, setAberto] = useState('') // '', 'aprovacoes' ou 'financeiro'
  const ref = useRef(null)

  const carregar = useCallback(async () => {
    try {
      const r = await api.get('/pendencias')
      setDados(r.data)
      if (r.data?.financeiro?.mostrar) {
        const a = await api.get('/alertas?grupo=financeiro&limit=20')
        setAvisos(a.data || [])
      } else setAvisos([])
    } catch { /* silencioso: o botão some até a próxima leitura */ }
  }, [])

  useEffect(() => { carregar() }, [carregar, location.pathname])
  useEffect(() => {
    const t = setInterval(carregar, 2 * 60 * 1000)
    // O motor de alertas manda um evento por alerta criado: junta os eventos de 5 s numa releitura só.
    let espera = null
    const aoEvento = () => { clearTimeout(espera); espera = setTimeout(carregar, 5000) }
    window.addEventListener('par:pendencias', aoEvento)
    return () => { clearInterval(t); clearTimeout(espera); window.removeEventListener('par:pendencias', aoEvento) }
  }, [carregar])
  useEffect(() => {
    function fora(e) { if (ref.current && !ref.current.contains(e.target)) setAberto('') }
    document.addEventListener('mousedown', fora)
    return () => document.removeEventListener('mousedown', fora)
  }, [])

  async function limparAviso(id) {
    try { await api.put(`/alertas/${id}/limpar`) } catch { /* segue */ }
    setAvisos((v) => v.filter((a) => a.ID !== id))
  }

  if (!dados) return null
  const botoes = [
    { chave: 'aprovacoes', rotulo: 'Aprovações', Icone: ClipboardDocumentCheckIcon, bloco: dados.aprovacoes, vazio: 'Nenhum planejamento aguardando aprovação' },
    { chave: 'financeiro', rotulo: 'Financeiro', Icone: BanknotesIcon, bloco: dados.financeiro, vazio: 'Nenhuma lista ou excepcional em andamento' },
  ].filter((b) => b.bloco?.mostrar)
  if (!botoes.length) return null

  function ir(link) { setAberto(''); navigate(link) }
  const ehFinanceiro = user?.perfil === 'Financeiro' || user?.perfilCadastro === 'Financeiro'

  return (
    <div ref={ref} style={{ display: 'flex', alignItems: 'center', gap: 4, position: 'relative' }}>
      {botoes.map(({ chave, rotulo, Icone, bloco, vazio }) => {
        const daVez = chave === 'financeiro' && ehFinanceiro ? avisos.filter(avisoDeEncaminhada).length : 0
        const { numero, urgente, titulo } = contagemDoBotao(bloco.itens, chave === 'financeiro' ? avisos.length - daVez : 0, daVez)
        return (
          <div key={chave} style={{ position: 'relative' }}>
            <button className="press-feedback" onClick={() => setAberto(aberto === chave ? '' : chave)} title={titulo}
              style={{ ...btnStyle, width: 'auto', padding: '0 10px', gap: 6, fontSize: 12, fontWeight: 700, color: urgente ? '#B91C1C' : btnStyle.color }}>
              <Icone style={{ width: 17, height: 17 }} />
              <span className="hidden md:inline">{rotulo}</span>
              {numero > 0 && (
                <span style={{ minWidth: 18, height: 18, padding: '0 5px', borderRadius: 99, fontSize: 11, fontWeight: 700, lineHeight: '18px', textAlign: 'center',
                  background: urgente ? '#DC2626' : '#E2E8F0', color: urgente ? '#fff' : '#475569' }}>{numero}</span>
              )}
            </button>
            {aberto === chave && (
              <div className="slide-in-right" style={{ position: 'absolute', right: 0, top: 52, width: 'min(420px, calc(100vw - 24px))', background: '#fff', borderRadius: 16, border: '1px solid #E2E8F0',
                boxShadow: '0 8px 30px rgba(0,0,0,0.08)', zIndex: 100, overflow: 'hidden' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 20px', borderBottom: '1px solid #F1F5F9' }}>
                  <span style={{ fontWeight: 700, fontSize: 14, color: '#0F172A' }}>{rotulo}</span>
                  <button className="press-feedback" onClick={() => setAberto('')} style={{ ...btnStyle, width: 28, height: 28 }}><XMarkIcon style={{ width: 16, height: 16 }} /></button>
                </div>
                <div style={{ maxHeight: 420, overflowY: 'auto' }}>
                  {bloco.itens.length === 0 ? (
                    <div style={{ padding: '28px 20px', textAlign: 'center' }}>
                      <CheckIcon style={{ width: 24, height: 24, color: '#16A34A', margin: '0 auto 6px', display: 'block', opacity: 0.4 }} />
                      <p style={{ fontSize: 13, color: '#94A3B8', margin: 0 }}>{vazio}</p>
                    </div>
                  ) : bloco.itens.map((i) => (
                    <div key={i.tipo + i.id} onClick={() => ir(i.link)} style={{ padding: '11px 20px', borderBottom: '1px solid #F8FAFC', cursor: 'pointer',
                      borderLeft: i.suaVez ? '3px solid #DC2626' : '3px solid transparent' }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = '#F8FAFC' }} onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}>
                      <p style={{ fontSize: 12, color: '#0F172A', fontWeight: 600, margin: '0 0 3px' }}>{i.titulo}</p>
                      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                        {i.suaVez && <span style={{ fontSize: 10, fontWeight: 700, color: '#fff', background: '#DC2626', borderRadius: 99, padding: '1px 7px' }}>Sua vez</span>}
                        <span style={{ fontSize: 11, color: '#475569' }}>{i.etapa}</span>
                        {i.desde && <span style={{ fontSize: 11, color: '#94A3B8' }}>desde {formatDateTime(i.desde)}</span>}
                      </div>
                    </div>
                  ))}
                  {chave === 'financeiro' && avisos.length > 0 && (
                    <>
                      <div style={{ padding: '10px 20px 6px', fontSize: 11, fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: 0.4, background: '#F8FAFC' }}>Avisos</div>
                      {avisos.map((a) => (
                        <div key={a.ID} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '10px 20px', borderBottom: '1px solid #F8FAFC',
                          borderLeft: ehFinanceiro && avisoDeEncaminhada(a) ? '3px solid #DC2626' : '3px solid transparent' }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <p style={{ fontSize: 12, color: '#374151', margin: '0 0 3px', lineHeight: 1.5 }}>{a.Mensagem}</p>
                            <span style={{ fontSize: 11, color: '#94A3B8' }}>{formatDateTime(a.Data_Geracao)}</span>
                          </div>
                          <button className="press-feedback" onClick={() => limparAviso(a.ID)} title="Limpar" style={{ ...btnStyle, width: 26, height: 26 }}><XMarkIcon style={{ width: 13, height: 13 }} /></button>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
