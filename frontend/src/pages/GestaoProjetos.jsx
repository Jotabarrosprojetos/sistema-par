import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { MagnifyingGlassIcon, PlusIcon, FunnelIcon, ArrowTopRightOnSquareIcon, SparklesIcon, FolderIcon, ChevronDownIcon, ChevronRightIcon, ArrowPathIcon } from '@heroicons/react/24/outline'
import { toast } from 'react-hot-toast'
import { useForm } from 'react-hook-form'
import api from '../utils/api'
import { statusBadgeClass, statusAccentColor, formatDate, formatBRL } from '../utils/formatters'
import LoadingSpinner from '../components/common/LoadingSpinner'
import Modal from '../components/common/Modal'
import Input from '../components/common/Input'
import { useAuth } from '../contexts/AuthContext'
import { useTheme } from '../contexts/ThemeContext'
import { parseDinheiro } from '../utils/dinheiro'
import TabelaPar, { ColunasPar } from '../components/tabelaPar/TabelaPar'
import ExportarPar from '../components/tabelaPar/ExportarPar'
import { useTabelaPar } from '../components/tabelaPar/useTabelaPar'
import { BotaoPar, ChipPar, CardsResumo, COR } from '../components/tabelaPar/ui'

const SETORES = ['ARQ', 'INF', 'SAN']
// "Concluído" e "Arquivado" ficam fora de propósito: Planejamento Físico é
// só pra trabalho ativo — projetos concluídos/arquivados não têm por que
// aparecer aqui (pedido do chefe).
const STATUS_LIST = [
  'Backlog', 'Em Andamento', 'Em Andamento (Atrasado)', 'Paralisado',
  'Em Análise', 'Aguardando Faturamento', 'Pendência'
]

// Filtro de status de TAREFA dentro da lista expandida de um projeto
const TAREFA_FILTROS = [
  { key: 'backlog', label: 'Backlog' },
  { key: 'andamento', label: 'Andamento' },
  { key: 'paralisado', label: 'Paralisado' },
  { key: 'concluido', label: 'Concluído' },
  { key: 'arquivado', label: 'Arquivado' },
]
const TAREFA_FILTRO_PADRAO = ['backlog', 'andamento']
const TAREFA_STATUS_MAP = {
  backlog: 'BACKLOG',
  andamento: 'EM ANDAMENTO',
  paralisado: 'PARALISADO',
  concluido: 'CONCLUÍDO',
  arquivado: 'ARQUIVADO',
}

function StatusMultiSelect({ value, onChange, options = STATUS_LIST }) {
  // Grupo "Em Andamento" cobre os dois subtipos
  const activeKey = value.includes('Em Andamento') && value.includes('Em Andamento (Atrasado)')
    ? 'Em Andamento'
    : value[0] || ''

  function handleClick(s) {
    if (s === 'Em Andamento') {
      onChange(['Em Andamento', 'Em Andamento (Atrasado)'])
    } else {
      onChange([s])
    }
  }


  // ── Kit de tabela do Par: cards, filtros, colunas, exportação (padrão pedido pelo Beto em 02/12/2026) ──
  const ehPO = (user?.perfilCadastro || user?.perfil) === 'PO'
  const STATUS_CHIPS = ['Backlog', 'Em Andamento', 'Em Análise', 'Paralisado', 'Aguardando Faturamento', 'Pendência']
  const [filtroCard, setFiltroCard] = useState('')
  const alternarCard = (k) => setFiltroCard((atual) => (atual === k ? '' : k))
  const semPendencia = (p) => !(p.totalAlertas > 0) && p.statusAuditoria !== 'ERRO' && p.statusAuditoria !== 'AVISO' && !p.temAtrasada && !p.temSemResponsavel
  const baseCards = projects
  const contaCard = useMemo(() => ({
    ok: baseCards.filter(semPendencia).length,
    alerta: baseCards.filter((p) => p.totalAlertas > 0).length,
    erro: baseCards.filter((p) => p.statusAuditoria === 'ERRO').length,
    atrasado: baseCards.filter((p) => p.temAtrasada).length,
    semResp: baseCards.filter((p) => p.temSemResponsavel).length,
  }), [baseCards])
  const aplicaCard = (p) => (
    !filtroCard ? true
      : filtroCard === 'ok' ? semPendencia(p)
      : filtroCard === 'alerta' ? p.totalAlertas > 0
      : filtroCard === 'erro' ? p.statusAuditoria === 'ERRO'
      : filtroCard === 'atrasado' ? !!p.temAtrasada
      : filtroCard === 'semResp' ? !!p.temSemResponsavel : true)
  const clientes = useMemo(() => [...new Set(allProjects.map((p) => (p.Cliente || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')), [allProjects])
  const pesoAud = { ERRO: 2, AVISO: 1 }
  const colunas = [
    { chave: 'nome', titulo: 'Projeto', largura: 340, fixa: true, valor: (p) => p.Nome || '',
      render: (p) => (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {expandedId === p.ID_Projeto
            ? <ChevronDownIcon style={{ width: 13, height: 13, color: COR.acao, flexShrink: 0 }} />
            : <ChevronRightIcon style={{ width: 13, height: 13, color: T.text3, flexShrink: 0 }} />}
          <div style={{ minWidth: 0 }}>
            <p style={{ fontWeight: 700, fontSize: 12.5, color: T.text1, margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={p.Nome}>{p.Nome}</p>
            {p.Nr_Contrato && <p style={{ fontSize: 10.5, color: T.text3, margin: '2px 0 0' }}>{`#${String(p.Nr_Contrato).padStart(4, '0')}`}</p>}
          </div>
        </div>
      ),
      exportar: (p) => p.Nome || '' },
    { chave: 'cliente', titulo: 'Cliente', largura: 210, valor: (p) => p.Cliente || '', render: (p) => <span title={p.Cliente}>{p.Cliente || '—'}</span> },
    { chave: 'setor', titulo: 'Setor', largura: 120, valor: (p) => p.Setor || '' },
    { chave: 'status', titulo: 'Status', largura: 170, valor: (p) => p.Status || '' },
    { chave: 'valor', titulo: 'Valor', largura: 130, alinhar: 'right', valor: (p) => parseDinheiro(p.Valor_Global), render: (p) => <b>{formatBRL(p.Valor_Global)}</b>, exportar: (p) => formatBRL(p.Valor_Global) },
    { chave: 'entrega', titulo: 'Entrega', largura: 110, valor: (p) => p.Data_Entrega_Contrato || '', render: (p) => formatDate(p.Data_Entrega_Contrato) || '—', exportar: (p) => formatDate(p.Data_Entrega_Contrato) || '' },
    { chave: 'progresso', titulo: 'Progresso', largura: 140, valor: (p) => Math.min(parseFloat(p.Progresso_Perc || 0), 100),
      render: (p) => {
        const perc = Math.min(parseFloat(p.Progresso_Perc || 0), 100)
        const cor = perc >= 100 ? '#2F7D4F' : perc >= 60 ? COR.acao : perc >= 30 ? '#8A5A00' : '#66667A'
        return (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <div style={{ flex: 1, height: 5, background: T.border, borderRadius: 4, overflow: 'hidden' }}><div style={{ width: `${perc}%`, height: '100%', background: cor }} /></div>
            <span style={{ fontSize: 11, fontWeight: 700, color: cor, minWidth: 30 }}>{perc}%</span>
          </div>
        )
      }, exportar: (p) => `${Math.min(parseFloat(p.Progresso_Perc || 0), 100)}%` },
    { chave: 'alertas', titulo: 'Alertas', largura: 90, alinhar: 'center', valor: (p) => p.totalAlertas || 0,
      render: (p) => p.totalAlertas > 0
        ? <span onClick={(e) => abrirPopup(e, 'alertas', p)} style={{ display: 'inline-block', background: COR.ambarFundo, color: COR.ambar, fontWeight: 800, fontSize: 11.5, padding: '2px 9px', borderRadius: 20, cursor: 'pointer' }}>{p.totalAlertas}</span>
        : <span style={{ color: T.text3 }}>—</span> },
    { chave: 'auditoria', titulo: 'Auditoria', largura: 100, alinhar: 'center', valor: (p) => p.statusAuditoria || 'OK', valorOrdem: (p) => pesoAud[p.statusAuditoria] || 0,
      render: (p) => p.statusAuditoria === 'ERRO'
        ? <span onClick={(e) => abrirPopup(e, 'auditoria', p)} style={{ display: 'inline-block', background: COR.vermelhoFundo, color: COR.vermelho, fontWeight: 800, fontSize: 11, padding: '2px 9px', borderRadius: 20, cursor: 'pointer' }}>ERRO</span>
        : p.statusAuditoria === 'AVISO'
        ? <span onClick={(e) => abrirPopup(e, 'auditoria', p)} style={{ display: 'inline-block', background: COR.ambarFundo, color: COR.ambar, fontWeight: 800, fontSize: 11, padding: '2px 9px', borderRadius: 20, cursor: 'pointer' }}>AVISO</span>
        : <span style={{ display: 'inline-block', background: COR.verdeFundo, color: COR.verde, fontWeight: 800, fontSize: 11, padding: '2px 9px', borderRadius: 20 }}>OK</span> },
    { chave: 'abrir', titulo: 'Abrir', largura: 120, alinhar: 'center', ordenavel: false, semExportar: true,
      render: (p) => (
        <div style={{ display: 'flex', gap: 4, justifyContent: 'center' }} onClick={(e) => e.stopPropagation()}>
          {p.Link_ClickUp && (
            <a href={p.Link_ClickUp} target="_blank" rel="noreferrer" title="Abrir no ClickUp"
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 28, height: 28, borderRadius: 7, background: COR.nevoa, color: COR.acao, border: `1px solid ${COR.destaque}` }}>
              <ArrowTopRightOnSquareIcon style={{ width: 13, height: 13 }} />
            </a>
          )}
          <button type="button" onClick={(e) => { e.stopPropagation(); navigate(`/planejamento/${p.ID_Projeto}`) }} title="Ir para o planejamento financeiro"
            style={{ background: COR.nevoa, border: `1px solid ${COR.destaque}`, color: COR.acao, padding: '4px 10px', borderRadius: 7, fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>Planej.</button>
        </div>
      ) },
  ]
  const tabela = useTabelaPar('planejamento-fisico', colunas, { ocultas: ['status'] })
  const linhasTabela = tabela.ordenar(projects.filter(aplicaCard))
  const descricaoFiltro = [
    filters.cliente && `Cliente: ${filters.cliente}`,
    filters.setor && `Setor: ${filters.setor}`,
    filters.status.length > 0 && `Status: ${filters.status.filter((x) => x !== 'Em Andamento (Atrasado)').join(', ')}`,
    filtroCard && `Cartão: ${{ ok: 'sem pendência', alerta: 'com alerta', erro: 'erro de auditoria', atrasado: 'tarefa atrasada', semResp: 'sem responsável' }[filtroCard]}`,
    filters.busca && `Busca: ${filters.busca}`,
  ].filter(Boolean).join(' · ') || 'Todos os projetos'

  // Conteúdo que abre embaixo da linha: tarefas do projeto no ClickUp
  const renderTarefas = (p) => {
    const tarefasAll = tarefasMap[p.ID_Projeto] || []
    const tarefas = tarefasAll.filter(t => filtroTarefas.some(f => t.status === TAREFA_STATUS_MAP[f]))
    const loadingT = loadingTarefas[p.ID_Projeto]
    return (
      <div onClick={(e) => e.stopPropagation()}>
                            {loadingT ? (
                              <div style={{ padding: '16px 20px', color: T.text2, fontSize: 12 }}>Carregando tarefas...</div>
                            ) : tarefasAll.length === 0 ? (
                              <div style={{ padding: '16px 20px', color: T.text3, fontSize: 12 }}>Nenhuma tarefa encontrada no ClickUp.</div>
                            ) : (
                              <div style={{ overflowX: 'auto' }}>
                                <div style={{ display: 'flex', gap: 6, padding: '10px 14px', alignItems: 'center' }} onClick={e => e.stopPropagation()}>
                                  {TAREFA_FILTROS.map(f => {
                                    const active = filtroTarefas.includes(f.key)
                                    return (
                                    <button key={f.key} type="button" onClick={() => {
                                      setFiltroTarefas(prev => {
                                        const novo = prev.includes(f.key) ? prev.filter(k => k !== f.key) : [...prev, f.key]
                                        return novo.length === 0 ? [f.key] : novo
                                      })
                                    }}
                                      style={{
                                        padding: '4px 12px', borderRadius: 20, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                                        border: active ? '1.5px solid #7C3AED' : `1.5px solid ${T.border}`,
                                        background: active ? '#7C3AED' : 'transparent',
                                        color: active ? '#fff' : T.text2,
                                      }}>
                                      {f.label}
                                    </button>
                                    )
                                  })}
                                </div>
                                {tarefas.length === 0 ? (
                                  <div style={{ padding: '4px 20px 16px', color: T.text3, fontSize: 12 }}>
                                    Nenhuma tarefa em "{TAREFA_FILTROS.filter(f => filtroTarefas.includes(f.key)).map(f => f.label).join(', ')}".
                                  </div>
                                ) : (
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                                  <thead>
                                    <tr style={{ background: isDark ? '#1E293B' : '#EEF2FF' }}>
                                      {['Tarefa', 'Resp.', 'Status', 'Etiquetas', 'Vencimento', 'Link'].map(h => (
                                        <th key={h} style={{ padding: '7px 14px', textAlign: 'left', fontSize: 10, fontWeight: 700, color: '#7C3AED', textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap' }}>{h}</th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {tarefas.map((t, i) => {
                                      const stColor = t.status === 'EM ANDAMENTO' ? { bg: '#FEF3C7', color: '#92400E' }
                                        : t.status === 'CONCLUÍDO' ? { bg: '#DCFCE7', color: '#15803D' }
                                        : t.status === 'ARQUIVADO' ? { bg: '#E2E8F0', color: '#475569' }
                                        : { bg: '#EDE9FE', color: '#7C3AED' }
                                      return (
                                        <tr key={t.id} style={{ borderTop: `1px solid ${T.border}`, background: i % 2 === 0 ? 'transparent' : (isDark ? '#0F172A22' : '#F1F5F933') }}>
                                          <td style={{ padding: '8px 14px', fontWeight: 600, color: T.text1, maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.nome}</td>
                                          <td style={{ padding: '8px 14px', color: T.text2, whiteSpace: 'nowrap' }}>{t.responsaveis.join(', ') || '—'}</td>
                                          <td style={{ padding: '8px 14px', whiteSpace: 'nowrap' }}>
                                            <span style={{ background: stColor.bg, color: stColor.color, fontWeight: 700, fontSize: 10, padding: '2px 8px', borderRadius: 12 }}>{t.status || '—'}</span>
                                          </td>
                                          <td style={{ padding: '8px 14px', maxWidth: 200 }}>
                                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                                              {t.etiquetas.length > 0 ? t.etiquetas.map(e => (
                                                <span key={e} style={{ background: '#CFFAFE', color: '#0E7490', fontSize: 10, fontWeight: 600, padding: '1px 7px', borderRadius: 10 }}>{e}</span>
                                              )) : <span style={{ color: T.text3 }}>—</span>}
                                            </div>
                                          </td>
                                          <td style={{ padding: '8px 14px', whiteSpace: 'nowrap', color: t.vencido ? '#DC2626' : T.text2, fontWeight: t.vencido ? 700 : 400 }}>{fmtData(t.vencimento)}</td>
                                          <td style={{ padding: '8px 14px' }}>
                                            {t.url ? <a href={t.url} target="_blank" rel="noreferrer" style={{ color: '#7C3AED', fontWeight: 600, fontSize: 11 }}>Abrir</a> : '—'}
                                          </td>
                                        </tr>
                                      )
                                    })}
                                  </tbody>
                                </table>
                                )}
                                <div style={{ padding: '8px 14px', display: 'flex', justifyContent: 'flex-end' }}>
                                  <button
                                    onClick={(e) => { e.stopPropagation(); navigate(`/planejamento/${p.ID_Projeto}`) }}
                                    style={{ background: '#7C3AED', color: '#fff', border: 'none', padding: '6px 16px', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}
                                  >
                                    Ir para Planejamento Financeiro →
                                  </button>
                                </div>
                              </div>
                            )}
      </div>
    )
  }


  return (
    <div className="flex flex-wrap gap-2">
      {options.filter(s => s !== 'Em Andamento (Atrasado)').map((s) => {
        const active = s === 'Em Andamento' ? activeKey === 'Em Andamento' : value.includes(s)
        return (
          <button
            key={s}
            type="button"
            onClick={() => handleClick(s)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all duration-200 ${
              active
                ? 'bg-par-500 text-white border-par-500 ring-1 ring-par-500/30'
                : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            {s}
          </button>
        )
      })}
    </div>
  )
}

export default function GestaoProjetos() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const { isDark } = useTheme()
  const T = {
    card:    isDark ? '#1E293B' : '#ffffff',
    cardAlt: isDark ? '#162032' : '#F8FAFC',
    border:  isDark ? '#334155' : '#E2E8F0',
    text1:   isDark ? '#F1F5F9' : '#0F172A',
    text2:   isDark ? '#94A3B8' : '#64748B',
    text3:   isDark ? '#64748B' : '#94A3B8',
    inputBg: isDark ? '#0F172A' : '#F8FAFC',
    hover:   isDark ? '#243048' : '#F8FAFC',
  }

  const [searchParams] = useSearchParams()
  const [allProjects, setAllProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [showFilters, setShowFilters] = useState(false)
  const topScrollRef  = useRef(null)
  const bodyScrollRef = useRef(null)
  const [showNewModal, setShowNewModal] = useState(false)
  const [expandedId, setExpandedId] = useState(null)
  const [filtroTarefas, setFiltroTarefas] = useState(TAREFA_FILTRO_PADRAO) // array de keys de TAREFA_FILTROS, multi-select
  const [tarefasMap, setTarefasMap] = useState({})
  const [loadingTarefas, setLoadingTarefas] = useState({})
  const [popup, setPopup] = useState(null) // { tipo: 'alertas'|'auditoria', projeto: p, rect: DOMRect }
  const DEFAULT_STATUS = ['Em Andamento', 'Em Andamento (Atrasado)']
  const [filters, setFilters] = useState({
    busca: searchParams.get('busca') || '',
    setor: '',
    cliente: '',
    status: DEFAULT_STATUS,
    margemDias: '',
    verTarefas: false,
  })

  useEffect(() => {
    const idProjeto = searchParams.get('id')
    if (idProjeto) setFilters(prev => ({ ...prev, busca: idProjeto }))
    if (searchParams.get('novo') === '1') setShowNewModal(true)
  }, [searchParams])

  const loadProjects = useCallback(async (statusSelecionado) => {
    setLoading(true)
    try {
      const incluirTodos = statusSelecionado?.some(s => s === 'Concluído' || s === 'Arquivado')
      const res = await api.get(incluirTodos ? '/projetos?incluirTodos=true' : '/projetos')
      setAllProjects(res.data.projetos || [])
    } catch {
      toast.error('Erro ao carregar projetos')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadProjects() }, [loadProjects])

  // Status extraído dos dados reais; agrupa "Em Andamento (Atrasado)" dentro de "Em Andamento"
  const statusReais = useMemo(() => {
    const todos = [...new Set(allProjects.map(p => (p.Status || '').trim()).filter(Boolean))]
    return todos
      .filter(s => s !== 'Em Andamento (Atrasado)')
      .sort()
  }, [allProjects])

  // Filtragem 100% no frontend
  const projects = useMemo(() => {
    return allProjects.filter(p => {
      if (filters.setor && !(p.Nome || '').toUpperCase().startsWith(filters.setor)) return false
      if (filters.status.length > 0 && !filters.busca.trim()) {
        const ps = (p.Status || '').trim()
        const match = filters.status.some(s => {
          if (s === 'Em Andamento') return ps === 'Em Andamento' || ps === 'Em Andamento (Atrasado)'
          return ps.toLowerCase() === s.toLowerCase()
        })
        if (!match) return false
      }
      if (filters.cliente) {
        const q = filters.cliente.toLowerCase()
        if (!(p.Cliente || '').toLowerCase().includes(q)) return false
      }
      if (filters.busca) {
        const q = filters.busca.toLowerCase().trim()
        if (!((p.Nome || '').toLowerCase().includes(q) ||
              (p.Cliente || '').toLowerCase().includes(q) ||
              (p.Centro_Custo_OPP || '').toLowerCase().includes(q) ||
              String(p.Nr_Contrato || '').includes(q))) return false
      }
      if (filters.margemDias) {
        const dias = parseInt(filters.margemDias)
        const entrega = p.Data_Entrega_Contrato ? new Date(p.Data_Entrega_Contrato + 'T00:00:00') : null
        if (!entrega) return false
        const diff = Math.floor((new Date() - entrega) / 86400000)
        if (diff < dias) return false
      }
      return true
    })
  }, [allProjects, filters])

  async function syncClickUp() {
    setSyncing(true)
    try {
      await api.post('/sync-clickup')
      toast.success('Sync iniciado! Aguarde ~1 minuto e recarregue a página.')
    } catch {
      toast.error('Erro ao iniciar sync.')
    } finally {
      setSyncing(false)
    }
  }

  async function toggleExpand(p) {
    const id = p.ID_Projeto
    if (expandedId === id) { setExpandedId(null); return }
    setExpandedId(id)
    setFiltroTarefas(TAREFA_FILTRO_PADRAO)
    if (tarefasMap[id]) return
    setLoadingTarefas(prev => ({ ...prev, [id]: true }))
    try {
      const r = await api.get(`/projetos/${id}/tarefas`)
      setTarefasMap(prev => ({ ...prev, [id]: r.data }))
    } catch {
      setTarefasMap(prev => ({ ...prev, [id]: [] }))
    } finally {
      setLoadingTarefas(prev => ({ ...prev, [id]: false }))
    }
  }

  const fmtData = (s) => {
    if (!s) return '—'
    const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/)
    return m ? `${m[3]}/${m[2]}/${m[1]}` : s
  }

  function abrirPopup(e, tipo, projeto) {
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    setPopup(prev => prev?.tipo === tipo && prev?.projeto?.ID_Projeto === projeto.ID_Projeto ? null : { tipo, projeto, rect })
  }

  return (
    <div className="space-y-5 fade-in" onClick={() => setPopup(null)}>
      {/* ── Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <FolderIcon className="w-5 h-5" style={{ color: COR.acao }} />
            <h1 className="page-title">Planejamento Físico</h1>
          </div>
          <p className="text-sm text-slate-500">
            {loading ? 'Carregando' : linhasTabela.length} projetos encontrados{ehPO ? ' no seu setor' : ' no sistema'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <BotaoPar onClick={syncClickUp} disabled={syncing} title="Sincronizar projetos do ClickUp" icone={<ArrowPathIcon className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />}>
            {syncing ? 'Sincronizando...' : 'Sync ClickUp'}
          </BotaoPar>
          <ColunasPar colunas={colunas} tabela={tabela} />
          <ExportarPar titulo="Planejamento Físico" nomeArquivo="Planejamento_fisico" linhas={linhasTabela} colunas={tabela.colunasVisiveis}
            opcoesAgrupar={[{ rotulo: 'Cliente', get: (p) => p.Cliente }, { rotulo: 'Setor', get: (p) => p.Setor }]}
            descricaoFiltro={descricaoFiltro} desabilitado={loading} />
        </div>
      </div>


      {/* ── Cards de resumo (clicar filtra) ── */}
      <CardsResumo itens={[
        { rotulo: 'Projetos no filtro', valor: loading ? '...' : baseCards.length, sub: `de ${allProjects.length} ativos`, onClick: () => setFiltroCard(''), ativo: !filtroCard },
        { rotulo: 'Sem pendência', valor: contaCard.ok, tom: 'ok', dica: 'Sem alerta, sem erro de auditoria, sem tarefa atrasada e com responsável', onClick: () => alternarCard('ok'), ativo: filtroCard === 'ok' },
        { rotulo: 'Com alerta', valor: contaCard.alerta, tom: contaCard.alerta ? 'atencao' : undefined, onClick: () => alternarCard('alerta'), ativo: filtroCard === 'alerta' },
        { rotulo: 'Erro de auditoria', valor: contaCard.erro, tom: contaCard.erro ? 'critico' : undefined, onClick: () => alternarCard('erro'), ativo: filtroCard === 'erro' },
        { rotulo: 'Tarefa atrasada', valor: contaCard.atrasado, tom: contaCard.atrasado ? 'critico' : undefined, onClick: () => alternarCard('atrasado'), ativo: filtroCard === 'atrasado' },
        { rotulo: 'Sem responsável', valor: contaCard.semResp, tom: contaCard.semResp ? 'atencao' : undefined, onClick: () => alternarCard('semResp'), ativo: filtroCard === 'semResp' },
      ]} />

      {/* ── Filtros (ênfase), busca menor ── */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={filters.cliente} onChange={(e) => setFilters({ ...filters, cliente: e.target.value })} aria-label="Cliente"
          style={{ padding: '8px 12px', borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text1, fontSize: 13, fontFamily: 'inherit', maxWidth: 240 }}>
          <option value="">Cliente: todos</option>
          {clientes.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        {!ehPO && ['', ...SETORES].map((st) => (
          <ChipPar key={st || 'todos'} ativo={filters.setor === st} onClick={() => setFilters({ ...filters, setor: st })}>{st || 'Todos os setores'}</ChipPar>
        ))}
        <input value={filters.busca} onChange={(e) => setFilters({ ...filters, busca: e.target.value })} placeholder="Buscar projeto ou número" aria-label="Buscar"
          style={{ padding: '8px 12px', borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text1, fontSize: 13, fontFamily: 'inherit', width: 200 }} />
        {(filters.setor || filters.busca || filters.cliente || filtroCard || filters.status.join() !== DEFAULT_STATUS.join()) && (
          <BotaoPar variante="perigo" onClick={() => { setFilters({ busca: '', setor: '', cliente: '', status: DEFAULT_STATUS, margemDias: '', verTarefas: false }); setFiltroCard(''); loadProjects(DEFAULT_STATUS) }}>Limpar</BotaoPar>
        )}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ fontSize: 11, fontWeight: 800, color: T.text3, textTransform: 'uppercase', letterSpacing: '0.06em', marginRight: 2 }}>Status</span>
        {STATUS_CHIPS.map((label) => {
          const isEmAndamento = label === 'Em Andamento'
          const emAndamentoAtivo = filters.status.includes('Em Andamento') && filters.status.includes('Em Andamento (Atrasado)')
          const active = isEmAndamento ? emAndamentoAtivo : filters.status.includes(label)
          return (
            <ChipPar key={label} ativo={active} onClick={() => {
              let novoStatus
              if (isEmAndamento) {
                novoStatus = active
                  ? filters.status.filter(x => x !== 'Em Andamento' && x !== 'Em Andamento (Atrasado)')
                  : [...filters.status, 'Em Andamento', 'Em Andamento (Atrasado)']
              } else {
                novoStatus = active ? filters.status.filter(x => x !== label) : [...filters.status, label]
              }
              setFilters(f => ({ ...f, status: novoStatus }))
              loadProjects(novoStatus)
            }}>{label}</ChipPar>
          )
        })}
      </div>

      {/* ── Tabela ── */}
      {loading ? (
        <div className="card py-20">
          <LoadingSpinner text="Buscando projetos..." />
        </div>
      ) : (
        <TabelaPar
          colunas={colunas} linhas={linhasTabela} tabela={tabela}
          chaveLinha={(p) => p.ID_Projeto} onLinhaClick={toggleExpand}
          extraAberta={expandedId} linhaExtra={renderTarefas}
          estiloLinha={(p) => ({ boxShadow: `inset 3px 0 0 ${statusAccentColor(p.Status)}` })}
          vazio="Nenhum projeto encontrado com os filtros aplicados"
        />
      )}


      {/* ── Popup Alertas / Auditoria ── */}
      {popup && (() => {
        const { tipo, projeto, rect } = popup
        const itens = tipo === 'auditoria'
          ? (projeto.errosAuditoriaLista || []).map(msg => ({ mensagem: msg, nivel: 'error', link: '' }))
          : (projeto.alertasDetalhes || [])
        const top = rect.bottom + window.scrollY + 6
        const left = Math.min(rect.left + window.scrollX, window.innerWidth - 320)
        return (
          <div onClick={e => e.stopPropagation()} style={{
            position: 'absolute', top, left, zIndex: 9999, width: 300,
            background: isDark ? '#1E293B' : '#fff',
            border: `1.5px solid ${isDark ? '#334155' : '#E2E8F0'}`,
            borderRadius: 10, boxShadow: '0 8px 32px rgba(0,0,0,0.18)', overflow: 'hidden'
          }}>
            <div style={{ padding: '10px 14px', borderBottom: `1px solid ${isDark ? '#334155' : '#E2E8F0'}`, fontWeight: 700, fontSize: 12, color: tipo === 'auditoria' ? '#DC2626' : '#92400E', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>{tipo === 'auditoria' ? 'Erros de Auditoria' : 'Alertas Ativos'}</span>
              <button onClick={() => setPopup(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: isDark ? '#94A3B8' : '#64748B', fontSize: 16, lineHeight: 1 }}>×</button>
            </div>
            {itens.length === 0 ? (
              <div style={{ padding: '12px 14px', fontSize: 12, color: isDark ? '#94A3B8' : '#64748B' }}>Nenhum item encontrado.</div>
            ) : (
              <ul style={{ margin: 0, padding: '8px 0', listStyle: 'none' }}>
                {itens.map((it, i) => (
                  <li key={i} style={{ padding: '7px 14px', display: 'flex', gap: 8, alignItems: 'flex-start', borderTop: i > 0 ? `1px solid ${isDark ? '#1E293B' : '#F1F5F9'}` : 'none' }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', marginTop: 5, flexShrink: 0, background: it.nivel === 'error' ? '#A4262C' : '#C98A12' }} />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 12, color: isDark ? '#E2E8F0' : '#1E293B', fontWeight: 500 }}>{it.mensagem}</div>
                      {it.link && <a href={it.link} target="_blank" rel="noreferrer" style={{ fontSize: 11, color: '#7C3AED', textDecoration: 'underline' }}>Ver no ClickUp</a>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )
      })()}

      {/* ── Modal novo projeto ── */}
      {showNewModal && (
        <NewProjectModal onClose={() => setShowNewModal(false)} onSaved={loadProjects} />
      )}
    </div>
  )
}

function NewProjectModal({ onClose, onSaved }) {
  const [loading, setLoading] = useState(false)
  const { register, handleSubmit, formState: { errors } } = useForm()

  async function onSubmit(data) {
    setLoading(true)
    try {
      const payload = {
        nome: data.Nome,
        cliente: data.Cliente,
        setor: data.Setor,
        valorGlobal: data.Valor_Global,
        dataEntregaContrato: data.Data_Entrega_Contrato,
        nrContrato: data.Nr_Contrato,
        linkClickUp: data.Link_ClickUp
      }
      await api.post('/projetos', payload)
      toast.success('Projeto criado com sucesso!')
      onSaved()
      onClose()
    } catch (err) {
      toast.error(err.response?.data?.error || 'Erro ao criar projeto')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal open title="Novo Projeto" onClose={onClose} maxWidth="max-w-2xl">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5 p-1">
        <div className="grid grid-cols-2 gap-5">
          <Input
            label="Nome do Projeto"
            required
            placeholder="Ex: Edifício Comercial Centro"
            error={errors.Nome?.message}
            className="col-span-2"
            {...register('Nome', { required: 'Obrigatório' })}
          />
          <Input
            label="Cliente"
            required
            placeholder="Nome do cliente"
            error={errors.Cliente?.message}
            {...register('Cliente', { required: 'Obrigatório' })}
          />
          <div>
            <label className="form-label">Setor <span className="text-red-500">*</span></label>
            <select className="form-select" {...register('Setor', { required: true })}>
              <option value="">Selecione...</option>
              <option value="ARQ">ARQ — Arquitetura</option>
              <option value="INF">INF — Infraestrutura</option>
              <option value="SAN">SAN — Saneamento</option>
            </select>
          </div>
          <Input
            label="Valor do Contrato (R$)"
            required
            type="text"
            placeholder="0,00"
            error={errors.Valor_Global?.message}
            {...register('Valor_Global', { required: 'Obrigatório' })}
          />
          <Input
            label="Data de Entrega (Previsão)"
            type="date"
            {...register('Data_Entrega_Contrato')}
          />
          <Input
            label="Número do Contrato"
            placeholder="Ex: JBP-2026-001"
            {...register('Nr_Contrato')}
          />
          <Input
            label="Link ClickUp"
            placeholder="https://app.clickup.com/..."
            {...register('Link_ClickUp')}
          />
        </div>

        <div className="flex justify-end gap-3 pt-4 border-t border-white/5 mt-6">
          <button type="button" onClick={onClose} className="btn-secondary">Cancelar</button>
          <button type="submit" disabled={loading} className="btn-primary flex items-center gap-2">
            {loading ? <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <SparklesIcon className="w-4 h-4" />}
            {loading ? 'Salvando...' : 'Criar Projeto'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
