import { useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import Sidebar from './Sidebar'
import Header from './Header'
import SemAcesso from './SemAcesso'
import { useTheme } from '../../contexts/ThemeContext'
import { useAuth } from '../../contexts/AuthContext'
import { perfilPodeAbrir, perfilReal } from '../../utils/acessoTelas'

export default function MainLayout() {
  const { isDark } = useTheme()
  const { user } = useAuth()
  const { pathname } = useLocation()
  const podeAbrir = perfilPodeAbrir(perfilReal(user), pathname)
  const [modo, setModo] = useState(() => {
    try { const v = localStorage.getItem('par.menu.modo'); return ['auto', 'aberta', 'recolhida'].includes(v) ? v : 'auto' } catch { return 'auto' }
  })
  function trocarModo() {
    const prox = modo === 'auto' ? 'aberta' : modo === 'aberta' ? 'recolhida' : 'auto'
    setModo(prox)
    try { localStorage.setItem('par.menu.modo', prox) } catch { /* sem armazenamento: vale só nesta sessão */ }
  }
  const bg = isDark ? '#0F172A' : '#f4f7f9'

  return (
    <div className="par-layout" style={{ display: 'flex', height: '100vh', overflow: 'hidden', background: bg, transition: 'background 0.3s' }}>
      {/* Impressão (relatório da reunião, documento de pagamentos): sem menu nem cabeçalho e sem o corte da altura da tela */}
      <style>{'@media print { .par-layout { display: block !important; height: auto !important; overflow: visible !important } .par-layout aside, .par-layout header, .par-espaco { display: none !important } .par-colunas { display: block !important; overflow: visible !important } .par-main { overflow: visible !important; padding: 0 !important; height: auto !important } }'}</style>
      <Sidebar modo={modo} onTrocarModo={trocarModo} />
      <div className="par-espaco" style={{ width: modo === 'aberta' ? 248 : 72, flexShrink: 0, transition: 'width .26s' }} />
      <div className="par-colunas" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <Header />
        <main style={{ flex: 1, overflowY: 'auto', padding: '24px', background: bg, transition: 'background 0.3s' }} className="fade-in par-main">
          {podeAbrir ? <Outlet /> : <SemAcesso />}
        </main>
      </div>
    </div>
  )
}
