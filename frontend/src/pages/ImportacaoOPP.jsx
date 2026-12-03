import { useState, useEffect } from 'react'
import { 
  CloudArrowUpIcon, 
  ArrowPathIcon, 
  CheckCircleIcon, 
  ExclamationCircleIcon,
  ShieldCheckIcon,
} from '@heroicons/react/24/outline'
import api from '../utils/api'
import { toast } from 'react-hot-toast'
import { useTokens, COR, BotaoPar } from '../components/tabelaPar/ui'

export default function PainelIntegracaoOPP() {
  const t = useTokens()
  const [status, setStatus] = useState(null)
  const [loading, setLoading] = useState(true)
  const [syncLoading, setSyncLoading] = useState(false)
  const [stats, setStats] = useState({ receitas: 0, despesas: 0, ultimaSync: null })

  const checkStatus = async () => {
    setLoading(true)
    try {
      const res = await api.get('/opp/status')
      setStatus(res.data)
    } catch (err) {
      setStatus({ ok: false, message: 'Não foi possível conectar com a API do OPP.' })
    }
    setLoading(false)
  }

  const handleSync = async () => {
    setSyncLoading(true)
    try {
      const res = await api.post('/opp/sync')
      setStats({
        receitas: res.data.totalReceitas,
        despesas: res.data.totalDespesas,
        ultimaSync: new Date().toLocaleString('pt-BR')
      })
      toast.success(`Sincronização concluída! ${res.data.medicoesReconciliadas} medições foram atualizadas automaticamente.`)
    } catch (err) {
      toast.error('Erro ao sincronizar dados do OPP.')
    }
    setSyncLoading(false)
  }

  useEffect(() => {
    checkStatus()
  }, [])

  const card = { background: t.card, border: `1px solid ${t.borda}`, borderRadius: 14, padding: 22 }
  const rotulo = { fontSize: 11, fontWeight: 700, color: t.cinza, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 12 }
  const info = [
    ['Sync automático', 'Status de faturamento atualizado via Nr_NF.'],
    ['Segurança de dados', 'Conexão via token seguro HTTPS/TLS.'],
    ['O.S. automática', 'Criação de O.S. no OPP ao aprovar PAR.'],
  ]
  return (
    <div style={{ maxWidth: 900, margin: '0 auto', padding: '28px 32px', display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div style={card}>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: t.texto }}>Importar Opportune (integração com o OPP)</h1>
        <p style={{ margin: '8px 0 0', fontSize: 13, color: t.cinza, maxWidth: 560 }}>
          Gerencie a conexão entre o Sistema PAR e o OPP. O sistema sincroniza receitas e despesas para a reconciliação financeira.
        </p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 18 }}>
        <div style={card}>
          <div style={rotulo}>Status da API</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div style={{ width: 44, height: 44, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', background: status?.ok ? COR.verdeFundo : COR.vermelhoFundo }}>
              {status?.ok ? <ShieldCheckIcon style={{ width: 26, height: 26, color: COR.verde }} /> : <ExclamationCircleIcon style={{ width: 26, height: 26, color: COR.vermelho }} />}
            </div>
            <div>
              <div style={{ fontWeight: 800, fontSize: 17, color: status?.ok ? COR.verde : COR.vermelho }}>{status?.ok ? 'Conectado' : 'Desconectado'}</div>
              <div style={{ fontSize: 12, color: t.cinza }}>{status?.message || 'Verificando conexão...'}</div>
            </div>
          </div>
          <BotaoPar onClick={checkStatus} disabled={loading} style={{ marginTop: 18, width: '100%', justifyContent: 'center' }}
            icone={<ArrowPathIcon style={{ width: 16, height: 16 }} className={loading ? 'animate-spin' : ''} />}>Testar conexão</BotaoPar>
        </div>

        <div style={card}>
          <div style={rotulo}>Sincronização manual</div>
          <p style={{ margin: '0 0 18px', fontSize: 13, color: t.cinza, lineHeight: 1.5 }}>
            Força a atualização dos últimos 12 meses e reconcilia as faturas.
          </p>
          <BotaoPar variante="primario" onClick={handleSync} disabled={syncLoading || !status?.ok} style={{ width: '100%', justifyContent: 'center' }}
            icone={syncLoading ? <ArrowPathIcon style={{ width: 16, height: 16 }} className="animate-spin" /> : <CloudArrowUpIcon style={{ width: 16, height: 16 }} />}>
            {syncLoading ? 'Sincronizando...' : 'Sincronizar OPP agora'}
          </BotaoPar>
        </div>
      </div>

      {stats.ultimaSync && (
        <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
          <div style={{ background: t.cabecalho, padding: '10px 22px', ...rotulo, marginBottom: 0 }}>Resultado da última operação</div>
          <div style={{ padding: 22, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 20 }}>
            {[['Data/hora', stats.ultimaSync, t.texto], ['Receitas importadas', stats.receitas, COR.verde], ['Despesas importadas', stats.despesas, COR.vermelho]].map(([r, v, cor]) => (
              <div key={r}><div style={{ fontSize: 12, color: t.cinza }}>{r}</div><div style={{ fontWeight: 800, color: cor }}>{v}</div></div>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        {info.map(([titulo, texto]) => (
          <div key={titulo} style={{ ...card, padding: 16, display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <CheckCircleIcon style={{ width: 20, height: 20, color: COR.acao, flexShrink: 0 }} />
            <div><div style={{ fontSize: 13, fontWeight: 700, color: t.texto }}>{titulo}</div><div style={{ fontSize: 12, color: t.cinza, marginTop: 3 }}>{texto}</div></div>
          </div>
        ))}
      </div>
    </div>
  )
}
