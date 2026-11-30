import { useEffect, useState, useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'react-hot-toast'
import { PlusIcon, TrashIcon, ArrowPathIcon, UsersIcon, DocumentIcon, LinkIcon, XMarkIcon, ArrowDownTrayIcon, PrinterIcon } from '@heroicons/react/24/outline'
import * as XLSX from 'xlsx'
import { valoresDaLinha, ehConcluidoEPago, ehCancelado, linkTarefaClickUp, nomeResponsavel, somarLinhas } from '../utils/terceirizadosRegras'
import { FILTROS_PAINEL, setorNormalizado } from '../utils/terceirizadosPainel'
import api from '../utils/api'
import { formatDate, formatBRL, parseBRL } from '../utils/formatters'
import LoadingSpinner from '../components/common/LoadingSpinner'
import { useTheme } from '../contexts/ThemeContext'
import { parseDinheiro } from '../utils/dinheiro'

const WORKFLOW_STEPS = [
  'Backlog', 'Autorizado', 'Em Negociação', 'Ordem de Compra',
  'Em Andamento', 'Análise Técnica', 'Aguardando Aprovação Externa', 'Contas a Pagar', 'Concluído'
]

const STATUS_COLOR = {
  'Backlog': 'badge-gray',
  'Autorizado': 'badge-blue',
  'Em Negociação': 'badge-yellow',
  'Ordem de Compra': 'badge-yellow',
  'Em Andamento': 'badge-green',
  'Análise Técnica': 'badge-blue',
  'Aguardando Aprovação Externa': 'badge-orange',
  'Contas a Pagar': 'badge-red',
  'Concluído': 'badge-green',
  'Cancelado': 'badge-gray',
  'Confirmado': 'badge-green',
  'Solicitado': 'badge-gray',
}

// Mapeamento de cores para status do ClickUp
function statusStyle(s) {
  const sl = (s || '').toLowerCase()
  if (sl.includes('concluí') || sl.includes('conclu') || sl.includes('emitida') || sl.includes('autorizada')) return { bg: '#DCFCE7', color: '#15803D' }
  if (sl.includes('andamento') || sl.includes('execu')) return { bg: '#DBEAFE', color: '#1D4ED8' }
  if (sl.includes('análise') || sl.includes('analise') || sl.includes('técnica') || sl.includes('tecnica')) return { bg: '#EDE9FE', color: '#6D28D9' }
  if (sl.includes('negociação') || sl.includes('negociac') || sl.includes('assinatura') || sl.includes('elab')) return { bg: '#FEF9C3', color: '#A16207' }
  if (sl.includes('pagar') || sl.includes('pagamento') || sl.includes('compra')) return { bg: '#FEE2E2', color: '#DC2626' }
  if (sl.includes('paralisado') || sl.includes('arquivada') || sl.includes('cancelado')) return { bg: '#F1F5F9', color: '#64748B' }
  if (sl.includes('nova') || sl.includes('solicitação') || sl.includes('aguardando')) return { bg: '#F0F9FF', color: '#0369A1' }
  return { bg: '#F1F5F9', color: '#475569' }
}

// Etapas fixas na ordem certa
const ETAPAS = [
  { key: 'solicitação', label: 'Solicitação', color: '#3B82F6', bg: '#EFF6FF', border: '#BFDBFE' },
  { key: 'contratação', label: 'Contratação', color: '#F59E0B', bg: '#FFFBEB', border: '#FDE68A' },
  { key: 'execução', label: 'Execução & Pagamento', color: '#10B981', bg: '#ECFDF5', border: '#A7F3D0' },
]

function getEtapaKey(etapa) {
  const e = (etapa || '').toLowerCase()
  if (e.includes('solicit')) return 'solicitação'
  if (e.includes('contrat')) return 'contratação'
  if (e.includes('execu') || e.includes('pagamento')) return 'execução'
  return null
}

const SETORES_PAR = ['Arquitetura', 'Saneamento', 'Infraestrutura', 'Administrativo', 'Sem setor']

function linhasParaExportar(linhas) {
  return linhas.map(t => {
    const v = valoresDaLinha(t)
    return {
      'Projeto': t.nomeProjeto || '',
      'Cliente': t.Cliente || '',
      'Fornecedor': t.Fornecedor || '',
      'Responsável': nomeResponsavel(t.Responsavel),
      'Serviço': t.Descricao_Servico || t.Servico || '',
      'Vencimento': formatDate(t.Data_Vencimento) === '—' ? '' : formatDate(t.Data_Vencimento),
      'Valor contratado': v.contratado,
      'Valor pago': v.pago,
      'Saldo': v.saldo,
      'Setor': t.Setor || '',
      'Status (ClickUp)': t.Status_ClickUp || '',
      'Tarefa no ClickUp': linkTarefaClickUp(t),
    }
  })
}

function escaparHtml(x) {
  return String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export default function Terceirizados() {
  const { isDark } = useTheme()
  const T = {
    card:    isDark ? '#1E293B' : '#ffffff',
    cardAlt: isDark ? '#0F172A' : '#F8FAFC',
    border:  isDark ? '#334155' : '#E2E8F0',
    text1:   isDark ? '#F1F5F9' : '#0F172A',
    text2:   isDark ? '#94A3B8' : '#64748B',
    text3:   isDark ? '#64748B' : '#CBD5E1',
    inputBg: isDark ? '#0F172A' : '#F8FAFC',
  }
  const inp = { padding: "9px 12px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.inputBg, color: T.text1, fontSize: 13, fontFamily: "inherit", outline: "none", width: "100%", boxSizing: "border-box" }
  const lbl = { fontSize: 12, fontWeight: 700, color: T.text2, display: "block", marginBottom: 5 }
  const [terceirizados, setTerceirizados] = useState([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [editItem, setEditItem] = useState(null)
  const [projetos, setProjetos] = useState([])
  const [params, setParams] = useSearchParams()
  const filtroPainel = FILTROS_PAINEL[params.get('filtro')] ? params.get('filtro') : ''
  const filtroProjetoUrl = params.get('projeto') || ''
  const [filtroSetor, setFiltroSetor] = useState(() => params.get('setor') || '')
  const [filtroStatus, setFiltroStatus] = useState('ativos')
  const [filtroFornecedor, setFiltroFornecedor] = useState('')
  const [filtroCliente, setFiltroCliente] = useState('')
  const [filtroVencimentoDe, setFiltroVencimentoDe] = useState('')
  const [filtroVencimentoAte, setFiltroVencimentoAte] = useState('')
  const [filtroEtapa, setFiltroEtapa] = useState('')
  const [filtroStatusClickUp, setFiltroStatusClickUp] = useState('')
  const [mostrarConcluidosPagos, setMostrarConcluidosPagos] = useState(false)
  const [sincronizando, setSincronizando] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [tercRes, projRes] = await Promise.all([
        api.get('/terceirizados'),
        api.get('/projetos'),
      ])
      setTerceirizados(Array.isArray(tercRes.data) ? tercRes.data : (tercRes.data.terceirizados || []))
      setProjetos(Array.isArray(projRes.data) ? projRes.data : (projRes.data.projetos || []))
    } catch {
      toast.error('Erro ao carregar terceirizados')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  // Traz do ClickUp responsável, fornecedor e status (o botão ficava na aba interna do Comercial, que saiu).
  async function sincronizarClickUp() {
    setSincronizando(true)
    try {
      const res = await api.post('/clickup/sync-terceirizados')
      toast.success(res.data?.message || 'Sincronização concluída')
      await load()
    } catch (e) {
      toast.error(e.response?.status === 403 ? 'Seu perfil não pode sincronizar com o ClickUp.' : 'Erro ao sincronizar com o ClickUp')
    } finally { setSincronizando(false) }
  }

  // Terceirizados arquivados no ClickUp (status "Arquivada" na lista de
  // Solicitação) não representam demanda real nenhuma — são pedidos que
  // foram engavetados. Pedido do chefe: tirar eles de tudo (contagem,
  // painel de etapas, filtros e tabela), não só escondê-los atrás do filtro
  // "Contratos ativos".
  const terceirizadosVisiveis = useMemo(() =>
    terceirizados.filter(t => !(t.Status_ClickUp || '').toLowerCase().includes('arquiv')),
    [terceirizados])

  // Agrupa por etapa para o painel de resumo
  const resumoPorEtapa = useMemo(() => {
    const grupos = {}
    for (const t of terceirizadosVisiveis) {
      const ek = getEtapaKey(t.Etapa_ClickUp)
      if (!ek) continue
      if (!grupos[ek]) grupos[ek] = {}
      const s = t.Status_ClickUp || t.Status || '—'
      grupos[ek][s] = (grupos[ek][s] || 0) + 1
    }
    return grupos
  }, [terceirizadosVisiveis])

  const fornecedoresUnicos = useMemo(() =>
    [...new Set(terceirizadosVisiveis.filter(t => t.Fornecedor).map(t => t.Fornecedor))].sort(),
    [terceirizadosVisiveis])

  const clientesUnicos = useMemo(() =>
    [...new Set(terceirizadosVisiveis.filter(t => t.Cliente).map(t => t.Cliente))].sort(),
    [terceirizadosVisiveis])

  const tercFiltrados = useMemo(() => terceirizadosVisiveis.filter(t => {
    if (filtroSetor && setorNormalizado(t).toLowerCase() !== filtroSetor.toLowerCase()) return false
    if (filtroProjetoUrl && t.ID_Projeto !== filtroProjetoUrl) return false
    if (filtroPainel && !FILTROS_PAINEL[filtroPainel].vale(t, new Date())) return false
    if (filtroFornecedor && t.Fornecedor !== filtroFornecedor) return false
    if (filtroCliente && t.Cliente !== filtroCliente) return false
    // Vindo do dashboard, a lista usa as mesmas regras do painel (que não olha o status derivado do Par): sem o filtro "Contratos ativos"
    if (filtroStatus === 'ativos' && !filtroPainel && !filtroProjetoUrl && (t.Status === 'Solicitado' || t.Status === 'Cancelado')) return false
    if (filtroStatus === 'solicitado' && t.Status !== 'Solicitado') return false
    if (filtroStatus === 'cancelado' && t.Status !== 'Cancelado') return false
    if (filtroVencimentoDe && t.Data_Vencimento && t.Data_Vencimento < filtroVencimentoDe) return false
    if (filtroVencimentoAte && t.Data_Vencimento && t.Data_Vencimento > filtroVencimentoAte) return false
    if (filtroEtapa && getEtapaKey(t.Etapa_ClickUp) !== filtroEtapa) return false
    if (filtroStatusClickUp && (t.Status_ClickUp || '').toLowerCase() !== filtroStatusClickUp.toLowerCase()) return false
    if (!mostrarConcluidosPagos && ehConcluidoEPago(t)) return false
    return true
  }), [terceirizadosVisiveis, filtroPainel, filtroProjetoUrl, filtroSetor, filtroFornecedor, filtroCliente, filtroStatus, filtroVencimentoDe, filtroVencimentoAte, filtroEtapa, filtroStatusClickUp, mostrarConcluidosPagos])

  const qtdConcluidosPagosOcultos = useMemo(() =>
    mostrarConcluidosPagos ? 0 : terceirizadosVisiveis.filter(ehConcluidoEPago).length,
    [terceirizadosVisiveis, mostrarConcluidosPagos])

  const totais = useMemo(() => somarLinhas(tercFiltrados), [tercFiltrados])

  function exportarExcel() {
    const dados = linhasParaExportar(tercFiltrados)
    const total = {
      'Projeto': 'TOTAL (filtrado)', 'Cliente': '', 'Fornecedor': '', 'Responsável': '', 'Serviço': '', 'Vencimento': '',
      'Valor contratado': totais.contratado, 'Valor pago': totais.pago, 'Saldo': totais.saldo,
      'Setor': '', 'Status (ClickUp)': '', 'Tarefa no ClickUp': '',
    }
    const ws = XLSX.utils.json_to_sheet([...dados, total])
    ws['!cols'] = [30, 26, 26, 20, 40, 12, 16, 16, 16, 14, 24, 40].map(wch => ({ wch }))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Terceirizados')
    XLSX.writeFile(wb, `Terceirizados_${new Date().toLocaleDateString('pt-BR').replace(/\//g, '-')}.xlsx`)
  }

  function exportarPdf() {
    const dados = linhasParaExportar(tercFiltrados)
    const cols = Object.keys(dados[0] || { Projeto: '' })
    const fmt = (c, v) => (typeof v === 'number' ? formatBRL(v) : escaparHtml(v))
    const linhas = dados.map(d => `<tr>${cols.map(c => `<td${typeof d[c] === 'number' ? ' class="n"' : ''}>${fmt(c, d[c])}</td>`).join('')}</tr>`).join('')
    const filtros = [
      filtroSetor && `Setor: ${filtroSetor}`, filtroFornecedor && `Fornecedor: ${filtroFornecedor}`, filtroCliente && `Cliente: ${filtroCliente}`,
      filtroStatusClickUp && `Status: ${filtroStatusClickUp}`, !mostrarConcluidosPagos && 'sem concluídos e pagos',
    ].filter(Boolean).join(' · ') || 'sem filtro'
    const w = window.open('', '_blank')
    if (!w) { toast.error('O navegador bloqueou a janela. Libere pop-ups para este site.'); return }
    w.document.write(`<html><head><meta charset="utf-8"><title>Terceirizados</title><style>
      body{font-family:Arial,sans-serif;font-size:10px;margin:18px;color:#0F172A}h1{font-size:15px;margin:0 0 4px}p{margin:0 0 10px;color:#475569}
      table{border-collapse:collapse;width:100%}th,td{border:1px solid #CBD5E1;padding:3px 5px;text-align:left}th{background:#F1F5F9}td.n{text-align:right;white-space:nowrap}
      tfoot td{font-weight:700;background:#F1F5F9}@page{size:A4 landscape;margin:10mm}</style></head><body>
      <h1>Serviços terceirizados</h1><p>${escaparHtml(filtros)} · ${tercFiltrados.length} registros · ${new Date().toLocaleDateString('pt-BR')}</p>
      <table><thead><tr>${cols.map(c => `<th>${escaparHtml(c)}</th>`).join('')}</tr></thead><tbody>${linhas}</tbody>
      <tfoot><tr><td colspan="6">TOTAL (filtrado)</td><td class="n">${formatBRL(totais.contratado)}</td><td class="n">${formatBRL(totais.pago)}</td><td class="n">${formatBRL(totais.saldo)}</td><td colspan="3"></td></tr></tfoot></table>
      <script>window.onload=function(){window.print()}<\/script></body></html>`)
    w.document.close()
  }

  function selecionarEtapaStatus(etapaKey, status) {
    if (filtroEtapa === etapaKey && filtroStatusClickUp === status) {
      setFiltroEtapa(''); setFiltroStatusClickUp('')
    } else {
      setFiltroEtapa(etapaKey); setFiltroStatusClickUp(status)
      setFiltroStatus('') // mostra todos incluindo solicitado
    }
  }

  function selecionarEtapa(etapaKey) {
    if (filtroEtapa === etapaKey && !filtroStatusClickUp) {
      setFiltroEtapa('')
    } else {
      setFiltroEtapa(etapaKey); setFiltroStatusClickUp('')
      setFiltroStatus('')
    }
  }

  function limparFiltros() {
    setParams({})
    setFiltroSetor(''); setFiltroFornecedor(''); setFiltroCliente('')
    setFiltroVencimentoDe(''); setFiltroVencimentoAte('')
    setFiltroEtapa(''); setFiltroStatusClickUp('')
    setFiltroStatus('ativos')
  }

  const statusClickUpUnicos = useMemo(() =>
    [...new Set(terceirizadosVisiveis.filter(t => t.Status_ClickUp).map(t => t.Status_ClickUp))].sort(),
    [terceirizadosVisiveis])

  const ativoEtapaBadge = filtroEtapa || filtroStatusClickUp
  const temFiltroAtivo = filtroSetor || filtroFornecedor || filtroCliente || filtroVencimentoDe || filtroVencimentoAte || filtroStatusClickUp
  const totalEhFiltrado = !!temFiltroAtivo || !!ativoEtapaBadge || filtroStatus !== '' || !mostrarConcluidosPagos

  return (
    <div style={{ padding: "28px 32px" }}>
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 20 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
            <UsersIcon style={{ width: 22, height: 22, color: "#00B5CC" }} />
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: T.text1 }}>Serviços Terceirizados</h1>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: T.text2 }}>{tercFiltrados.length} registros</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
          <button onClick={() => setMostrarConcluidosPagos(v => !v)} title="Concluídos no ClickUp e já pagos por inteiro ficam escondidos; com saldo, aparecem sempre"
            style={{ padding: "9px 16px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: mostrarConcluidosPagos ? '#ECFDF5' : T.card, color: T.text2, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
            {mostrarConcluidosPagos ? 'Ocultar concluídos e pagos' : `Mostrar concluídos e pagos${qtdConcluidosPagosOcultos ? ` (${qtdConcluidosPagosOcultos})` : ''}`}
          </button>
          <button onClick={exportarExcel} disabled={!tercFiltrados.length}
            style={{ padding: "9px 16px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 700, fontSize: 13, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}>
            <ArrowDownTrayIcon style={{ width: 15, height: 15 }} /> Excel
          </button>
          <button onClick={exportarPdf} disabled={!tercFiltrados.length}
            style={{ padding: "9px 16px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 700, fontSize: 13, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}>
            <PrinterIcon style={{ width: 15, height: 15 }} /> PDF
          </button>
          <button onClick={sincronizarClickUp} disabled={sincronizando} title="Busca no ClickUp responsável, fornecedor e status"
            style={{ padding: "9px 16px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 700, fontSize: 13, cursor: sincronizando ? "wait" : "pointer", display: "flex", alignItems: "center", gap: 6 }}>
            <ArrowPathIcon style={{ width: 15, height: 15, animation: sincronizando ? "spin 1s linear infinite" : "none" }} /> {sincronizando ? "Sincronizando..." : "Sincronizar ClickUp"}
          </button>
          <button onClick={load} style={{ padding: "9px 16px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 700, fontSize: 13, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}>
            <ArrowPathIcon style={{ width: 15, height: 15 }} /> Atualizar
          </button>
        </div>
      </div>

      {/* Painel por etapa ClickUp */}
      {!loading && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, marginBottom: 20 }}>
          {ETAPAS.map(etapa => {
            const statusMap = resumoPorEtapa[etapa.key] || {}
            const total = Object.values(statusMap).reduce((a, b) => a + b, 0)
            const isActive = filtroEtapa === etapa.key
            return (
              <div key={etapa.key}
                style={{
                  background: isActive ? etapa.bg : T.card,
                  border: `1.5px solid ${isActive ? etapa.color : T.border}`,
                  borderRadius: 12,
                  padding: "14px 16px",
                  cursor: 'pointer',
                  transition: 'border-color 0.15s, box-shadow 0.15s',
                  boxShadow: isActive ? `0 0 0 3px ${etapa.bg}` : 'none',
                }}
                onClick={() => selecionarEtapa(etapa.key)}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                    <div style={{ width: 8, height: 8, borderRadius: '50%', background: etapa.color }} />
                    <span style={{ fontSize: 12, fontWeight: 800, color: etapa.color, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{etapa.label}</span>
                  </div>
                  <span style={{ fontSize: 18, fontWeight: 900, color: etapa.color }}>{total}</span>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                  {Object.entries(statusMap)
                    .sort((a, b) => b[1] - a[1])
                    .map(([s, count]) => {
                      const st = statusStyle(s)
                      const isStatusActive = filtroEtapa === etapa.key && filtroStatusClickUp.toLowerCase() === s.toLowerCase()
                      return (
                        <span key={s}
                          onClick={e => { e.stopPropagation(); selecionarEtapaStatus(etapa.key, s) }}
                          title={`Filtrar: ${s}`}
                          style={{
                            display: "inline-flex", alignItems: "center", gap: 4,
                            padding: "3px 8px", borderRadius: 20,
                            fontSize: 11, fontWeight: 700,
                            background: isStatusActive ? st.color : st.bg,
                            color: isStatusActive ? '#fff' : st.color,
                            border: `1px solid ${isStatusActive ? st.color : st.bg}`,
                            cursor: 'pointer',
                            transition: 'background 0.12s',
                            whiteSpace: 'nowrap',
                          }}>
                          {s} <span style={{ opacity: 0.75, fontWeight: 600 }}>{count}</span>
                        </span>
                      )
                    })}
                  {Object.keys(statusMap).length === 0 && (
                    <span style={{ fontSize: 11, color: "#CBD5E1" }}>Sem registros</span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Filtro vindo do dashboard de terceirizados (endereço) */}
      {(filtroPainel || filtroProjetoUrl) && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, padding: "8px 14px", background: "#FEF3C7", borderRadius: 8, border: "1px solid #F59E0B" }}>
          <span style={{ fontSize: 12, color: "#92400E", fontWeight: 700 }}>
            {filtroPainel ? FILTROS_PAINEL[filtroPainel].rotulo : 'Projeto escolhido no dashboard'}{filtroSetor ? ` · ${filtroSetor}` : ''}
          </span>
          <button onClick={() => { setParams({}); setFiltroSetor('') }}
            style={{ marginLeft: 4, background: "none", border: "none", cursor: "pointer", color: "#92400E", fontWeight: 700, fontSize: 12, padding: "2px 6px", borderRadius: 4 }}>
            × Tirar este filtro
          </button>
        </div>
      )}

      {/* Filtro ativo badge */}
      {ativoEtapaBadge && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, padding: "8px 14px", background: "#F0F9FF", borderRadius: 8, border: "1px solid #BAE6FD" }}>
          <span style={{ fontSize: 12, color: "#0369A1", fontWeight: 600 }}>
            Filtrando: {ETAPAS.find(e => e.key === filtroEtapa)?.label || filtroEtapa}
            {filtroStatusClickUp && ` › ${filtroStatusClickUp}`}
          </span>
          <button onClick={() => { setFiltroEtapa(''); setFiltroStatusClickUp(''); setFiltroStatus('ativos') }}
            style={{ marginLeft: 4, background: "none", border: "none", cursor: "pointer", color: "#0369A1", fontWeight: 700, fontSize: 12, padding: "2px 6px", borderRadius: 4 }}>
            × Limpar
          </button>
        </div>
      )}

      {/* Filtros */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16, alignItems: "center" }}>
        {/* Status PAR */}
        <select value={filtroStatus} onChange={e => { setFiltroStatus(e.target.value); setFiltroEtapa(''); setFiltroStatusClickUp('') }}
          style={{ ...inp, width: "auto", paddingRight: 32 }}>
          <option value="ativos">Contratos ativos</option>
          <option value="solicitado">Só cotações (Solicitado)</option>
          <option value="cancelado">Cancelados</option>
        </select>

        {/* Fornecedor */}
        <select value={filtroFornecedor} onChange={e => setFiltroFornecedor(e.target.value)}
          style={{ ...inp, width: "auto", paddingRight: 32 }}>
          <option value="">Fornecedor: Todos</option>
          {fornecedoresUnicos.map(f => <option key={f} value={f}>{f}</option>)}
        </select>

        {/* Cliente */}
        <select value={filtroCliente} onChange={e => setFiltroCliente(e.target.value)}
          style={{ ...inp, width: "auto", paddingRight: 32 }}>
          <option value="">Cliente: Todos</option>
          {clientesUnicos.map(c => <option key={c} value={c}>{c}</option>)}
        </select>

        {/* Setor */}
        <select value={filtroSetor} onChange={e => setFiltroSetor(e.target.value)}
          style={{ ...inp, width: "auto", paddingRight: 32 }}>
          <option value="">Setor: Todos</option>
          {SETORES_PAR.map(s => <option key={s} value={s}>{s}</option>)}
        </select>

        {/* Status ClickUp */}
        <select value={filtroStatusClickUp} onChange={e => { setFiltroStatusClickUp(e.target.value); setFiltroEtapa('') }}
          style={{ ...inp, width: "auto", paddingRight: 32 }}>
          <option value="">Status: Todos</option>
          {statusClickUpUnicos.map(s => <option key={s} value={s}>{s}</option>)}
        </select>

        {/* Vencimento */}
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <span style={{ fontSize: 12, color: "#64748B", fontWeight: 600, whiteSpace: "nowrap" }}>Venc. de</span>
          <input type="date" value={filtroVencimentoDe} onChange={e => setFiltroVencimentoDe(e.target.value)}
            style={{ ...inp, width: 140 }} />
          <span style={{ fontSize: 12, color: "#64748B", fontWeight: 600 }}>até</span>
          <input type="date" value={filtroVencimentoAte} onChange={e => setFiltroVencimentoAte(e.target.value)}
            style={{ ...inp, width: 140 }} />
        </div>

        {temFiltroAtivo && (
          <button onClick={limparFiltros}
            style={{ padding: "9px 14px", borderRadius: 8, border: "1.5px solid #FEE2E2", background: "#FFF5F5", color: "#DC2626", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
            Limpar filtros
          </button>
        )}
      </div>

      {/* Tabela */}
      {loading ? (
        <div style={{ background: T.card, borderRadius: 12, border: `1px solid ${T.border}`, padding: 60, textAlign: "center" }}>
          <LoadingSpinner text="Buscando terceirizados..." />
        </div>
      ) : (
        <div style={{ background: T.card, borderRadius: 12, border: `1px solid ${T.border}`, overflow: "hidden" }}>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", whiteSpace: "nowrap" }}>
              <thead>
                <tr style={{ background: T.cardAlt }}>
                  {[
                    { h: "Projeto",         align: "left"   },
                    { h: "Cliente",         align: "left"   },
                    { h: "Fornecedor",      align: "left"   },
                    { h: "Responsável",     align: "left"   },
                    { h: "Serviço",         align: "left"   },
                    { h: "Vencimento",      align: "center" },
                    { h: "Valor Cont.",     align: "right"  },
                    { h: "Valor pago",      align: "right"  },
                    { h: "Saldo",           align: "right"  },
                    { h: "Setor",           align: "center" },
                    { h: "Status",          align: "center" },
                    { h: "Tarefa",          align: "center" },
                  ].map(({ h, align }) => (
                    <th key={h} style={{ padding: "12px 14px", fontSize: 11, fontWeight: 700, color: T.text2, textAlign: align, letterSpacing: 0.5, textTransform: "uppercase", borderBottom: `1px solid ${T.border}` }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tercFiltrados.length === 0 ? (
                  <tr>
                    <td colSpan={12} style={{ textAlign: "center", padding: 48, color: T.text2, fontSize: 13 }}>
                      <UsersIcon style={{ width: 36, height: 36, margin: "0 auto 10px", opacity: 0.3 }} />
                      <div>Nenhum registro encontrado</div>
                    </td>
                  </tr>
                ) : tercFiltrados.map(t => {
                  const { contratado: valorC, pago: valorL, saldo } = valoresDaLinha(t)
                  const saldoNeg = saldo < 0
                  // Só o status do ClickUp: o rótulo "Confirmado" era derivado pelo Par e não existe lá (decisão de 30/11).
                  const sCUp = t.Status_ClickUp || ''
                  const sSt = statusStyle(sCUp)
                  const ek = getEtapaKey(t.Etapa_ClickUp)
                  const etapaCfg = ETAPAS.find(e => e.key === ek)
                  const setorMap = { arq: '#3B82F6', san: '#10B981', inf: '#F59E0B', adm: '#8B5CF6' }
                  const setorColor = setorMap[Object.keys(setorMap).find(k => (t.Setor || '').toLowerCase().includes(k)) || ''] || '#94A3B8'
                  return (
                    <tr key={t.ID_Terceirizado || t.ID} style={{ borderBottom: `1px solid ${T.border}`, transition: "background 0.12s" }}
                      onMouseEnter={e => e.currentTarget.style.background = isDark ? "#243048" : "#F8FAFC"}
                      onMouseLeave={e => e.currentTarget.style.background = ""}>

                      {/* Projeto */}
                      <td style={{ padding: "11px 14px" }}>
                        <div style={{ fontWeight: 700, fontSize: 13, color: T.text1, maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis" }} title={t.nomeProjeto}>
                          {t.nomeProjeto || <span style={{ color: "#CBD5E1" }}>—</span>}
                        </div>
                        {etapaCfg && (
                          <span style={{ display: "inline-block", marginTop: 2, padding: "1px 7px", borderRadius: 20, fontSize: 10, fontWeight: 800, background: etapaCfg.bg, color: etapaCfg.color, border: `1px solid ${etapaCfg.border}` }}>
                            {etapaCfg.label === 'Execução & Pagamento' ? 'Execução' : etapaCfg.label}
                          </span>
                        )}
                      </td>

                      {/* Cliente */}
                      <td style={{ padding: "11px 14px", fontSize: 12, color: T.text1, maxWidth: 140, overflow: "hidden", textOverflow: "ellipsis" }} title={t.Cliente}>
                        {t.Cliente || <span style={{ color: "#CBD5E1" }}>—</span>}
                      </td>

                      {/* Fornecedor */}
                      <td style={{ padding: "11px 14px" }}>
                        <div style={{ fontWeight: 700, fontSize: 13, color: "#00788A", maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis" }} title={t.Fornecedor}>
                          {t.Fornecedor || <span style={{ color: "#CBD5E1" }}>—</span>}
                        </div>
                        {t.CNPJ_CPF && <div style={{ fontSize: 11, color: "#94A3B8" }}>{t.CNPJ_CPF}</div>}
                      </td>

                      {/* Responsável */}
                      <td style={{ padding: "11px 14px", fontSize: 12, color: T.text1, maxWidth: 140, overflow: "hidden", textOverflow: "ellipsis" }} title={nomeResponsavel(t.Responsavel)}>
                        {nomeResponsavel(t.Responsavel) || <span style={{ color: "#CBD5E1" }}>—</span>}
                      </td>

                      {/* Serviço */}
                      <td style={{ padding: "11px 14px", maxWidth: 220 }}>
                        <div style={{ fontSize: 12, color: T.text1, overflow: "hidden", textOverflow: "ellipsis" }} title={t.Descricao_Servico}>
                          {t.Descricao_Servico || t.Servico || <span style={{ color: "#CBD5E1" }}>—</span>}
                        </div>
                        {t.Nr_Contrato && <div style={{ fontSize: 11, color: "#7C3AED", fontWeight: 600, marginTop: 2 }}>Nº {t.Nr_Contrato}</div>}
                      </td>

                      {/* Vencimento */}
                      <td style={{ padding: "11px 14px", textAlign: "center", fontSize: 12, color: T.text2 }}>
                        {formatDate(t.Data_Vencimento) || "—"}
                      </td>

                      {/* Valor Contratado */}
                      <td style={{ padding: "11px 14px", textAlign: "right", fontSize: 13, fontWeight: 700, color: valorC > 0 ? T.text1 : T.text3 }}>
                        {valorC > 0 ? formatBRL(valorC) : "—"}
                      </td>

                      {/* Valor Liquidado */}
                      <td style={{ padding: "11px 14px", textAlign: "right", fontSize: 13, fontWeight: 700, color: valorL > 0 ? "#15803D" : "#CBD5E1" }}>
                        {valorL > 0 ? formatBRL(valorL) : "—"}
                      </td>

                      {/* Saldo */}
                      <td style={{ padding: "11px 14px", textAlign: "right" }}>
                        {valorC > 0 ? (
                          <span style={{ fontSize: 13, fontWeight: 800, color: saldoNeg ? "#DC2626" : T.text2 }}>
                            {formatBRL(saldo)}
                          </span>
                        ) : <span style={{ color: "#CBD5E1" }}>—</span>}
                      </td>

                      {/* Setor */}
                      <td style={{ padding: "11px 14px", textAlign: "center" }}>
                        {t.Setor ? (
                          <span style={{ fontSize: 10, fontWeight: 800, padding: "2px 8px", borderRadius: 20, background: `${setorColor}18`, color: setorColor, border: `1px solid ${setorColor}40` }}>
                            {t.Setor}
                          </span>
                        ) : <span style={{ color: "#CBD5E1" }}>—</span>}
                      </td>

                      {/* Status ClickUp */}
                      <td style={{ padding: "11px 14px", textAlign: "center" }}>
                        {sCUp ? (
                          <span style={{ display: "inline-block", padding: "3px 10px", borderRadius: 20, fontSize: 11, fontWeight: 700, background: sSt.bg, color: sSt.color, whiteSpace: 'nowrap' }}>
                            {sCUp}
                          </span>
                        ) : <span style={{ color: "#CBD5E1" }}>—</span>}
                      </td>

                      {/* Doc */}
                      <td style={{ padding: "11px 14px", textAlign: "center" }}>
                        {linkTarefaClickUp(t) ? (
                          <a href={linkTarefaClickUp(t)} target="_blank" rel="noopener noreferrer" title="Abrir a tarefa no ClickUp" style={{ color: "#7C3AED", display: "inline-flex", alignItems: "center" }}>
                            <DocumentIcon style={{ width: 16, height: 16 }} />
                          </a>
                        ) : <span style={{ color: "#E2E8F0" }}>—</span>}
                      </td>

                    </tr>
                  )
                })}
              </tbody>
              {tercFiltrados.length > 0 && (
                <tfoot>
                  <tr style={{ background: T.cardAlt, borderTop: `2px solid ${T.border}` }}>
                    <td colSpan={6} style={{ padding: "12px 14px", fontSize: 12, fontWeight: 800, color: T.text1 }}>
                      {totalEhFiltrado ? 'Total (filtrado)' : 'Total'} · {totais.linhas} registros
                      {totais.canceladosFora > 0 && <span style={{ fontWeight: 600, color: T.text2 }}> · {totais.canceladosFora} cancelado(s) fora da soma</span>}
                    </td>
                    <td style={{ padding: "12px 14px", textAlign: "right", fontSize: 13, fontWeight: 800, color: T.text1 }}>{formatBRL(totais.contratado)}</td>
                    <td style={{ padding: "12px 14px", textAlign: "right", fontSize: 13, fontWeight: 800, color: "#15803D" }}>{formatBRL(totais.pago)}</td>
                    <td style={{ padding: "12px 14px", textAlign: "right", fontSize: 13, fontWeight: 800, color: T.text1 }}>{formatBRL(totais.saldo)}</td>
                    <td colSpan={3} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}

      {showModal && (
        <TerceirizadoModal item={editItem} projetos={projetos} onClose={() => setShowModal(false)} onSaved={load} />
      )}
    </div>
  )
}

function TerceirizadoModal({ item, projetos, onClose, onSaved }) {
  const { isDark } = useTheme()
  const Tm = {
    card:    isDark ? '#1E293B' : '#ffffff',
    cardAlt: isDark ? '#0F172A' : '#F8FAFC',
    border:  isDark ? '#334155' : '#E2E8F0',
    text1:   isDark ? '#F1F5F9' : '#0F172A',
    text2:   isDark ? '#94A3B8' : '#475569',
    inputBg: isDark ? '#0F172A' : '#F8FAFC',
  }
  const inp = { padding: "9px 12px", borderRadius: 8, border: `1.5px solid ${Tm.border}`, background: Tm.inputBg, color: Tm.text1, fontSize: 13, fontFamily: "inherit", outline: "none", width: "100%", boxSizing: "border-box" }
  const lbl = { fontSize: 12, fontWeight: 700, color: Tm.text2, display: "block", marginBottom: 5 }
  const [loading, setLoading] = useState(false)
  const [form, setForm] = useState({
    ID_Projeto: item?.ID_Projeto || '',
    Fornecedor: item?.Fornecedor || '',
    CNPJ_CPF: item?.CNPJ_CPF || '',
    Descricao_Servico: item?.Descricao_Servico || item?.Servico || '',
    Nr_Contrato: item?.Nr_Contrato || '',
    Valor_Estimado: item?.Valor_Estimado || '',
    Valor_Contratado: item?.Valor_Contratado || '',
    Status: item?.Status || 'Backlog',
    Data_Vencimento: item?.Data_Vencimento || item?.Data_Entrega_Prevista || '',
    Nr_NF: item?.Nr_NF || '',
    Data_Pagamento: item?.Data_Pagamento || '',
    Link_Contrato: item?.Link_Contrato || '',
    Observacoes: item?.Observacoes || item?.Observacao || '',
  })

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const projetoSel = projetos.find(p => p.ID_Projeto === form.ID_Projeto)
  const valorGlobal = parseBRL(projetoSel?.Valor_Global || 0)
  const valorC = parseBRL(form.Valor_Contratado || 0)
  const percCalc = valorGlobal > 0 && valorC > 0 ? ((valorC / valorGlobal) * 100).toFixed(1) : null

  async function onSubmit(e) {
    e.preventDefault()
    if (!form.ID_Projeto || !form.Fornecedor || !form.Descricao_Servico) {
      toast.error('Preencha Projeto, Fornecedor e Descrição do Serviço')
      return
    }
    setLoading(true)
    try {
      const payload = { ...form }
      if (item?.ID_Terceirizado || item?.ID) {
        await api.put(`/terceirizados/${item.ID_Terceirizado || item.ID}`, payload)
        toast.success('Atualizado com sucesso!')
      } else {
        await api.post('/terceirizados', { ...payload, idProjeto: form.ID_Projeto, servico: form.Descricao_Servico, fornecedor: form.Fornecedor, valorContratado: form.Valor_Contratado, valorEstimado: form.Valor_Estimado })
        toast.success('Criado com sucesso!')
      }
      onSaved(); onClose()
    } catch (err) { toast.error(err.response?.data?.error || 'Erro ao salvar') }
    finally { setLoading(false) }
  }

  const field = (label, key, type = "text", extra = {}) => (
    <div style={extra.col2 ? { gridColumn: "span 2" } : {}}>
      <label style={lbl}>{label}{extra.required && <span style={{ color: "#EF4444" }}> *</span>}</label>
      <input type={type} value={form[key]} onChange={e => set(key, e.target.value)} style={inp} placeholder={extra.placeholder} />
    </div>
  )

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 50, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div style={{ background: Tm.card, borderRadius: 16, width: "100%", maxWidth: 680, maxHeight: "90vh", overflowY: "auto", boxShadow: "0 20px 60px rgba(0,0,0,0.2)" }}>
        <div style={{ padding: "20px 24px", borderBottom: `1px solid ${Tm.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontWeight: 800, fontSize: 16, color: Tm.text1 }}>{item ? "Editar Terceirizado" : "Novo Serviço Terceirizado"}</div>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: "#94A3B8" }}><XMarkIcon style={{ width: 20, height: 20 }} /></button>
        </div>

        <form onSubmit={onSubmit} style={{ padding: "24px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>

            <div style={{ gridColumn: "span 2" }}>
              <label style={lbl}>Projeto <span style={{ color: "#EF4444" }}>*</span></label>
              <select value={form.ID_Projeto} onChange={e => set('ID_Projeto', e.target.value)} style={inp}>
                <option value="">Selecione o projeto...</option>
                {projetos.map(p => <option key={p.ID_Projeto} value={p.ID_Projeto}>{p.Nome}</option>)}
              </select>
              {projetoSel && (
                <div style={{ marginTop: 6, fontSize: 12, color: "#7C3AED", fontWeight: 600 }}>
                  Valor do contrato: {parseDinheiro(projetoSel.Valor_Global).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
                </div>
              )}
            </div>

            <div>
              <label style={lbl}>Fornecedor / Empresa <span style={{ color: "#EF4444" }}>*</span></label>
              <input value={form.Fornecedor} onChange={e => set('Fornecedor', e.target.value)} style={inp} placeholder="Nome da empresa ou profissional" />
            </div>
            <div>
              <label style={lbl}>CNPJ / CPF</label>
              <input value={form.CNPJ_CPF} onChange={e => set('CNPJ_CPF', e.target.value)} style={inp} placeholder="00.000.000/0000-00" />
            </div>

            <div style={{ gridColumn: "span 2" }}>
              <label style={lbl}>Descrição do Serviço <span style={{ color: "#EF4444" }}>*</span></label>
              <input value={form.Descricao_Servico} onChange={e => set('Descricao_Servico', e.target.value)} style={inp} placeholder="Ex: Projeto estrutural, Levantamento topográfico..." />
            </div>

            <div>
              <label style={lbl}>Número do Contrato</label>
              <input value={form.Nr_Contrato} onChange={e => set('Nr_Contrato', e.target.value)} style={inp} placeholder="Ex: CT-2026-001" />
            </div>

            <div>
              <label style={lbl}>Status</label>
              <select value={form.Status} onChange={e => set('Status', e.target.value)} style={inp}>
                {WORKFLOW_STEPS.map(s => <option key={s}>{s}</option>)}
              </select>
            </div>

            <div>
              <label style={lbl}>Valor Contratado (R$)</label>
              <input value={form.Valor_Contratado} onChange={e => set('Valor_Contratado', e.target.value)} style={inp} placeholder="0,00" type="number" step="0.01" min="0" />
            </div>

            {percCalc && (
              <div style={{ gridColumn: "span 2", padding: "8px 12px", borderRadius: 8, background: parseFloat(percCalc) > 20 ? "#FEF2F2" : "#F0FDF4", border: `1px solid ${parseFloat(percCalc) > 20 ? "#FCA5A5" : "#86EFAC"}` }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: parseFloat(percCalc) > 20 ? "#DC2626" : "#15803D" }}>
                  % do contrato do projeto: {percCalc}%
                  {parseFloat(percCalc) > 20 && " ⚠️ Acima do limite de 20%"}
                </span>
              </div>
            )}

            <div>
              <label style={lbl}>Data de Vencimento</label>
              <input type="date" value={form.Data_Vencimento} onChange={e => set('Data_Vencimento', e.target.value)} style={inp} />
            </div>
            <div>
              <label style={lbl}>Data de Pagamento</label>
              <input type="date" value={form.Data_Pagamento} onChange={e => set('Data_Pagamento', e.target.value)} style={inp} />
            </div>

            <div style={{ gridColumn: "span 2" }}>
              <label style={lbl}>Número da NF</label>
              <input value={form.Nr_NF} onChange={e => set('Nr_NF', e.target.value)} style={inp} placeholder="Ex: NF-12345" />
            </div>

            <div style={{ gridColumn: "span 2" }}>
              <label style={lbl}>Link do Documento / Contrato</label>
              <div style={{ display: "flex", gap: 8 }}>
                <input value={form.Link_Contrato} onChange={e => set('Link_Contrato', e.target.value)} style={{ ...inp, flex: 1 }} placeholder="Cole o link do documento (Google Drive, Dropbox...)" />
                {form.Link_Contrato && (
                  <a href={form.Link_Contrato} target="_blank" rel="noopener noreferrer"
                    style={{ padding: "9px 14px", borderRadius: 8, border: "1.5px solid #7C3AED", background: "#F5F3FF", color: "#7C3AED", fontWeight: 700, fontSize: 12, display: "flex", alignItems: "center", gap: 5, textDecoration: "none", whiteSpace: "nowrap" }}>
                    <LinkIcon style={{ width: 14, height: 14 }} /> Abrir
                  </a>
                )}
              </div>
              <div style={{ fontSize: 11, color: "#94A3B8", marginTop: 4 }}>
                Faça upload do contrato no Google Drive ou outro serviço e cole o link de compartilhamento aqui.
              </div>
            </div>

            <div style={{ gridColumn: "span 2" }}>
              <label style={lbl}>Observações</label>
              <textarea value={form.Observacoes} onChange={e => set('Observacoes', e.target.value)} rows={3}
                style={{ ...inp, resize: "vertical" }} placeholder="Notas adicionais..." />
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 20, paddingTop: 16, borderTop: `1px solid ${Tm.border}` }}>
            <button type="button" onClick={onClose} style={{ padding: "10px 20px", borderRadius: 8, border: `1.5px solid ${Tm.border}`, background: Tm.cardAlt, color: Tm.text2, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>Cancelar</button>
            <button type="submit" disabled={loading} style={{ padding: "10px 24px", borderRadius: 8, border: "none", background: "#00B5CC", color: "#fff", fontWeight: 800, fontSize: 13, cursor: "pointer" }}>
              {loading ? "Salvando..." : (item ? "Salvar Alterações" : "Criar Registro")}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
