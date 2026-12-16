import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import api from '../utils/api'
import { useAuth } from './AuthContext'

const AlertContext = createContext(null)

export function AlertProvider({ children }) {
  const { user } = useAuth()
  const [alerts, setAlerts] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [ws, setWs] = useState(null)

  // Conta com senha provisória só pode trocar a senha: sem alertas nem WebSocket até a troca
  const ativo = !!user && !user.deveTrocarSenha

  const fetchAlerts = useCallback(async () => {
    if (!ativo) return
    try {
      const res = await api.get('/alertas?limit=30')
      setAlerts(res.data)
      const countRes = await api.get('/alertas/count')
      setUnreadCount(countRes.data.naoVistos || 0)
    } catch {
      // silencioso
    }
  }, [ativo])

  // Conecta WebSocket
  useEffect(() => {
    if (!ativo) return
    const tokenWs = localStorage.getItem('par_token') || sessionStorage.getItem('par_token') || ''
    const wsUrl = `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.hostname}:3001/ws?token=${encodeURIComponent(tokenWs)}`
    const socket = new WebSocket(wsUrl)

    socket.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data)
        if (msg.type === 'alert') {
          // Recarrega alertas do servidor em vez de adicionar o payload raw
          fetchAlerts()
          // Botões Aprovações e Financeiro do topo releem as pendências (16/12/2026)
          window.dispatchEvent(new Event('par:pendencias'))
        }
      } catch {}
    }

    socket.onopen = () => console.log('[WS] Conectado ao Sistema PAR')
    socket.onerror = () => {} // silencioso em dev

    // Keepalive
    const pingInterval = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'ping' }))
      }
    }, 30000)

    setWs(socket)

    return () => {
      clearInterval(pingInterval)
      socket.close()
    }
  }, [ativo])

  useEffect(() => {
    fetchAlerts()
    const interval = setInterval(fetchAlerts, 5 * 60 * 1000) // atualiza a cada 5 min
    return () => clearInterval(interval)
  }, [fetchAlerts])

  async function markAsSeen(id) {
    await api.put(`/alertas/${id}/limpar`)
    setAlerts((prev) => prev.filter((a) => a.ID !== id))
    setUnreadCount((c) => Math.max(0, c - 1))
  }

  async function resolveAlert(id) {
    await api.put(`/alertas/${id}/limpar`)
    setAlerts((prev) => prev.filter((a) => a.ID !== id))
    setUnreadCount((c) => Math.max(0, c - 1))
  }

  return (
    <AlertContext.Provider value={{ alerts, unreadCount, fetchAlerts, refreshAlerts: fetchAlerts, markAsSeen, resolveAlert }}>
      {children}
    </AlertContext.Provider>
  )
}

export function useAlerts() {
  return useContext(AlertContext)
}
