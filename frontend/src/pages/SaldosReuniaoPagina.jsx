import { useState, useEffect, useCallback } from 'react'
import api from '../utils/api'
import { useTheme } from '../contexts/ThemeContext'
import SaldosReuniao from '../components/SaldosReuniao'

// Tela só dos saldos (Beto, 01/12/2026): a Roberta (Financeiro) lança os saldos das contas e do investimento sem abrir a reunião da diretoria.
export default function SaldosReuniaoPagina() {
  const { isDark } = useTheme()
  const c = { card: isDark ? '#1E293B' : '#ffffff', borda: isDark ? '#334155' : '#E2E8F0', texto: isDark ? '#F1F5F9' : '#0F172A', suave: isDark ? '#94A3B8' : '#475569', fraco: isDark ? '#64748B' : '#94A3B8', ruim: '#B91C1C', destaque: '#7C3AED' }
  const [saldos, setSaldos] = useState([])
  const carregar = useCallback(() => { api.get('/diretoria/saldos').then((r) => setSaldos(r.data.saldos || [])).catch(() => setSaldos([])) }, [])
  useEffect(() => { carregar() }, [carregar])
  return (
    <div style={{ maxWidth: 900, margin: '0 auto' }}>
      <h1 style={{ fontSize: 24, fontWeight: 900, color: c.texto, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Saldos para a reunião</h1>
      <p style={{ fontSize: 13, color: c.suave, marginBottom: 16 }}>Lance o saldo de cada conta e o do investimento (no fim do mês, a Roberta). A Diretoria vê estes valores na reunião.</p>
      <div style={{ background: c.card, border: `1px solid ${c.borda}`, borderRadius: 14, padding: 20 }}>
        <SaldosReuniao c={c} saldos={saldos} aoSalvar={carregar} />
      </div>
    </div>
  )
}
