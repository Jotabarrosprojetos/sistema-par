import { useEffect, useState, useCallback, useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'react-hot-toast'
import { ArrowPathIcon, UsersIcon } from '@heroicons/react/24/outline'
import api from '../utils/api'
import { formatBRL } from '../utils/formatters'
import LoadingSpinner from '../components/common/LoadingSpinner'
import { useTheme } from '../contexts/ThemeContext'
import {
  SETORES_PAINEL, LIMITE_CONTRATO_PERC, FAIXA_AMARELA_PERC, resumoPorSetor, limitesPorProjeto,
} from '../utils/terceirizadosPainel'

// Dashboard de terceirizados: o que está atrasado por setor (o fornecedor ainda não entregou), o que aguarda a análise do
// cliente, o que foi pago e continua em análise externa (talvez tarefa esquecida) e quanto cada projeto já contratou de
// terceirizados contra o limite de 20% do contrato. Cada número abre a lista de Terceirizados já filtrada.

export default function TerceirizadosDashboard() {
  const { isDark } = useTheme()
  const navigate = useNavigate()
  const T = {
    card: isDark ? '#1E293B' : '#ffffff', cardAlt: isDark ? '#0F172A' : '#F8FAFC', border: isDark ? '#334155' : '#E2E8F0',
    text1: isDark ? '#F1F5F9' : '#0F172A', text2: isDark ? '#94A3B8' : '#64748B',
  }
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [setorSel, setSetorSel] = useState('')

  const carregar = useCallback(async () => {
    setLoading(true)
    try {
      const r = await api.get('/terceirizados')
      setRows(Array.isArray(r.data) ? r.data : (r.data.terceirizados || []))
    } catch { toast.error('Erro ao carregar terceirizados') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { carregar() }, [carregar])

  const resumo = useMemo(() => resumoPorSetor(rows), [rows])
  const limites = useMemo(() => limitesPorProjeto(rows), [rows])
  const limitesVisiveis = useMemo(() => limites.filter(p => (!setorSel || p.setor === setorSel) && p.faixa !== 'ok'), [limites, setorSel])
  const contagemFaixa = useMemo(() => ({
    acima: limites.filter(p => p.faixa === 'acima').length, amarela: limites.filter(p => p.faixa === 'amarela').length,
  }), [limites])

  // Abre a lista de Terceirizados já filtrada (o filtro viaja no endereço)
  const abrir = (filtro, setor) => {
    const p = new URLSearchParams({ filtro })
    if (setor) p.set('setor', setor)
    navigate(`/terceirizados?${p.toString()}`)
  }

  const Numero = ({ valor, cor, onClick, titulo }) => (
    <button onClick={valor ? onClick : undefined} title={valor ? titulo : undefined} disabled={!valor}
      style={{ background: 'none', border: 'none', padding: 0, fontSize: 26, fontWeight: 900, color: valor ? cor : T.text2, cursor: valor ? 'pointer' : 'default', textDecoration: valor ? 'underline' : 'none', textUnderlineOffset: 4 }}>
      {valor}
    </button>
  )

  return (
    <div style={{ padding: '28px 32px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20, flexWrap: 'wrap', gap: 8 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
            <UsersIcon style={{ width: 22, height: 22, color: '#00B5CC' }} />
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: T.text1 }}>Dashboard de terceirizados</h1>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: T.text2 }}>Clique em um número para abrir a lista de terceirizados já filtrada. Fonte: ClickUp (status e prazo) e OPP (valor pago).</p>
        </div>
        <button onClick={carregar} style={{ padding: '9px 16px', borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 700, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
          <ArrowPathIcon style={{ width: 15, height: 15 }} /> Atualizar
        </button>
      </div>

      {loading ? (
        <div style={{ background: T.card, borderRadius: 12, border: `1px solid ${T.border}`, padding: 60, textAlign: 'center' }}><LoadingSpinner text="Buscando terceirizados..." /></div>
      ) : (
        <>
          {/* Por setor */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12, marginBottom: 20 }}>
            {SETORES_PAINEL.map(setor => {
              const r = resumo.porSetor[setor]
              const ativo = setorSel === setor
              return (
                <div key={setor} style={{ background: T.card, border: `1.5px solid ${ativo ? '#00B5CC' : T.border}`, borderRadius: 14, padding: '16px 18px' }}>
                  <div onClick={() => setSetorSel(ativo ? '' : setor)} title="Mostra só os projetos deste setor na tabela de limites" style={{ cursor: 'pointer', fontSize: 12, fontWeight: 800, color: '#00788A', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 12 }}>{setor}</div>
                  <div style={{ marginBottom: 10 }}>
                    <div style={{ fontSize: 11, color: T.text2, fontWeight: 700 }}>ATRASADOS (fornecedor não entregou)</div>
                    <Numero valor={r.atrasados} cor="#DC2626" onClick={() => abrir('atrasados', setor)} titulo="Abrir a lista dos atrasados deste setor" />
                  </div>
                  <div style={{ marginBottom: 6 }}>
                    <div style={{ fontSize: 11, color: T.text2, fontWeight: 700 }}>AGUARDANDO ANÁLISE DO CLIENTE</div>
                    <Numero valor={r.aguardandoCliente} cor="#B45309" onClick={() => abrir('aguardando_cliente', setor)} titulo="Abrir a lista dos que aguardam o cliente" />
                    {r.aguardandoCliente > 0 && <div style={{ fontSize: 11, color: T.text2 }}>saldo condicionado à aprovação: {formatBRL(r.saldoCondicionado)}</div>}
                  </div>
                  {r.pagoEmAnalise > 0 && (
                    <button onClick={() => abrir('pago_em_analise', setor)} style={{ marginTop: 6, fontSize: 11, fontWeight: 700, color: '#92400E', background: '#FEF3C7', border: '1px solid #F59E0B', borderRadius: 8, padding: '4px 8px', cursor: 'pointer', textAlign: 'left' }}>
                      {r.pagoEmAnalise} pagos e ainda em análise externa: verificar se a tarefa deve ser concluída
                    </button>
                  )}
                </div>
              )
            })}
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 20 }}>
            {[
              ['Atrasados (todos os setores)', resumo.total.atrasados, '#DC2626', 'atrasados'],
              ['Aguardando análise do cliente', resumo.total.aguardandoCliente, '#B45309', 'aguardando_cliente'],
              ['Pagos e ainda em análise externa', resumo.total.pagoEmAnalise, '#92400E', 'pago_em_analise'],
            ].map(([rot, v, cor, f]) => (
              <div key={f} style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 12, padding: '10px 16px', minWidth: 210 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: T.text2, textTransform: 'uppercase' }}>{rot}</div>
                <Numero valor={v} cor={cor} onClick={() => abrir(f)} titulo="Abrir a lista" />
              </div>
            ))}
            <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 12, padding: '10px 16px', minWidth: 210 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: T.text2, textTransform: 'uppercase' }}>Saldo condicionado à aprovação</div>
              <div style={{ fontSize: 26, fontWeight: 900, color: T.text1 }}>{formatBRL(resumo.total.saldoCondicionado)}</div>
              <div style={{ fontSize: 11, color: T.text2 }}>a pagar quando o cliente aprovar</div>
            </div>
          </div>

          {/* Limites */}
          <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 14, overflow: 'hidden' }}>
            <div style={{ padding: '14px 18px', borderBottom: `1px solid ${T.border}` }}>
              <div style={{ fontSize: 15, fontWeight: 800, color: T.text1 }}>Terceirizados contratados contra o contrato do projeto</div>
              <div style={{ fontSize: 12, color: T.text2, marginTop: 2 }}>
                Limite de {LIMITE_CONTRATO_PERC}% do valor do contrato (acima disso só com autorização da Diretoria). Faixa amarela a partir de {FAIXA_AMARELA_PERC}%.
                {' '}{contagemFaixa.acima} projetos acima do limite, {contagemFaixa.amarela} na faixa amarela{setorSel ? ` · mostrando só ${setorSel}` : ''}.
              </div>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: T.cardAlt }}>
                    {['Projeto', 'Setor', 'Itens', 'Contratado', '% do contrato', 'Faixa'].map(h => (
                      <th key={h} style={{ padding: '10px 14px', fontSize: 11, fontWeight: 700, color: T.text2, textAlign: ['Contratado', '% do contrato'].includes(h) ? 'right' : 'left', textTransform: 'uppercase', borderBottom: `1px solid ${T.border}` }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {limitesVisiveis.length === 0 && <tr><td colSpan={6} style={{ padding: 28, textAlign: 'center', color: T.text2, fontSize: 13 }}>Nenhum projeto acima de {FAIXA_AMARELA_PERC}% do contrato.</td></tr>}
                  {limitesVisiveis.map(p => (
                    <tr key={p.idProjeto} style={{ borderTop: `1px solid ${T.border}` }}>
                      <td style={{ padding: '10px 14px', fontSize: 13, fontWeight: 700, color: T.text1 }}>
                        <Link to={`/terceirizados?projeto=${encodeURIComponent(p.idProjeto)}`} style={{ color: 'inherit', textDecoration: 'none' }} title="Abrir os terceirizados deste projeto">{p.nome}</Link>
                      </td>
                      <td style={{ padding: '10px 14px', fontSize: 12, color: T.text2 }}>{p.setor}</td>
                      <td style={{ padding: '10px 14px', fontSize: 12, color: T.text2 }}>{p.itens}</td>
                      <td style={{ padding: '10px 14px', textAlign: 'right', fontSize: 13, fontWeight: 700 }}>{formatBRL(p.contratado)}</td>
                      <td style={{ padding: '10px 14px', textAlign: 'right', fontSize: 13, fontWeight: 800, color: p.faixa === 'acima' ? '#DC2626' : '#B45309' }}>{p.perc.toFixed(1)}%</td>
                      <td style={{ padding: '10px 14px' }}>
                        <span style={{ padding: '3px 10px', borderRadius: 20, fontSize: 11, fontWeight: 700, background: p.faixa === 'acima' ? '#FEE2E2' : '#FEF3C7', color: p.faixa === 'acima' ? '#DC2626' : '#92400E' }}>
                          {p.faixa === 'acima' ? 'Acima do limite' : 'Faixa amarela'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
