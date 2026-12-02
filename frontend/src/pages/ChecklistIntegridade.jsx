import { useState, useEffect, useMemo } from "react"
import { useNavigate } from "react-router-dom"
import { DocumentArrowDownIcon, TableCellsIcon, ClipboardDocumentCheckIcon, ArrowTopRightOnSquareIcon, ExclamationTriangleIcon, FunnelIcon, XMarkIcon } from '@heroicons/react/24/outline'
import api from "../utils/api"
import ListaPadrao from "../components/tabelaPar/ListaPadrao"
import { BotaoPar } from "../components/tabelaPar/ui"

const fmt = (v) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v || 0)

const STATUS_COLOR = {
  "Em Andamento":           { bg: "#DCFCE7", color: "#15803D" },
  "Em Andamento (Atrasado)":{ bg: "#FEE2E2", color: "#DC2626" },
  "A Planejar":             { bg: "#FEF3C7", color: "#D97706" },
  "Paralisado":             { bg: "#F1F5F9", color: "#64748B" },
  "Aguardando Aprovação":   { bg: "#EFF6FF", color: "#2563EB" },
  "Aguardando Cliente":     { bg: "#FDF4FF", color: "#7E22CE" },
}

const PROBLEMA_COLOR = {
  campo:       { bg: "#FEF3C7", color: "#92400E", border: "#FDE68A" },
  planejamento:{ bg: "#FEF2F2", color: "#991B1B", border: "#FECACA" },
  medicao:     { bg: "#EFF6FF", color: "#1E40AF", border: "#BFDBFE" },
  horas:       { bg: "#F0FDF4", color: "#166534", border: "#86EFAC" },
  vinculoOpp:  { bg: "#ECFEFF", color: "#0E7490", border: "#A5F3FC" },
}

const pctAud = (p) => Number(p.Progresso) || 0
const colunasAuditBase = [
  { chave: "cliente", titulo: "Cliente", largura: 200, valor: (p) => p.Cliente || "" },
  { chave: "projeto", titulo: "Projeto", largura: 320, fixa: true, valor: (p) => p.Nome || "",
    render: (p) => <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><b>{p.Nome}</b>{p.Link_ClickUp && <a href={p.Link_ClickUp} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} style={{ color: "#94A3B8" }}><ArrowTopRightOnSquareIcon style={{ width: 13, height: 13 }} /></a>}</span>,
    exportar: (p) => p.Nome || "" },
  { chave: "setor", titulo: "Setor", largura: 130, valor: (p) => p.Setor || "" },
  { chave: "status", titulo: "Status", largura: 190, valor: (p) => p.Status || "",
    render: (p) => { const sc = p.Status === "Concluído" ? { bg: "#DCFCE7", c: "#15803D" } : p.Status?.includes("Atrasado") ? { bg: "#FEE2E2", c: "#DC2626" } : p.Status === "Paralisado" ? { bg: "#FEF3C7", c: "#B45309" } : { bg: "#EFF6FF", c: "#1D4ED8" }; return <span style={{ fontSize: 11, fontWeight: 700, padding: "3px 9px", borderRadius: 6, background: sc.bg, color: sc.c }}>{p.Status || "—"}</span> } },
  { chave: "venc", titulo: "Vencimento", largura: 130, valor: (p) => p.Vencimento || "",
    render: (p) => { const vencido = p.Auditoria === "ERRO" && (p.Erros || []).some((e) => e.includes("vencido")); return <b style={{ color: vencido ? "#DC2626" : "#475569" }}>{p.Vencimento ? new Date(p.Vencimento + "T00:00:00").toLocaleDateString("pt-BR") : "—"}</b> },
    exportar: (p) => (p.Vencimento ? new Date(p.Vencimento + "T00:00:00").toLocaleDateString("pt-BR") : "") },
  { chave: "prog", titulo: "Progresso", largura: 150, alinhar: "right", valor: (p) => pctAud(p),
    render: (p) => <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><span style={{ width: 60, height: 6, background: "#E2E8F0", borderRadius: 4, overflow: "hidden", display: "inline-block" }}><span style={{ display: "block", width: Math.min(pctAud(p), 100) + "%", height: "100%", background: pctAud(p) >= 100 ? "#22C55E" : pctAud(p) >= 50 ? "#3B82F6" : "#7C3AED" }} /></span><b>{p.Progresso}%</b></span>,
    exportar: (p) => p.Progresso + "%" },
  { chave: "terc", titulo: "Terceirizados pendentes", largura: 180, alinhar: "right", valor: (p) => p.TercPendentes || 0, render: (p) => <><b style={{ color: p.TercPendentes > 0 ? "#B45309" : "#94A3B8" }}>{p.TercPendentes}</b><span style={{ color: "#94A3B8" }}> / {p.TercTotal}</span></>, exportar: (p) => p.TercPendentes + " / " + p.TercTotal },
  { chave: "alertas", titulo: "Alertas ativos", largura: 130, alinhar: "right", valor: (p) => p.AlertasAtivos || 0 },
  { chave: "audit", titulo: "Auditoria", largura: 120, valor: (p) => p.Auditoria || "",
    render: (p) => (p.Auditoria === "ERRO" ? <span style={{ fontSize: 11, fontWeight: 800, padding: "3px 10px", borderRadius: 6, background: "#FEE2E2", color: "#DC2626" }}>ERRO</span> : <span style={{ fontSize: 11, fontWeight: 800, padding: "3px 10px", borderRadius: 6, background: "#DCFCE7", color: "#15803D" }}>OK</span>) },
  { chave: "detalhe", titulo: "Detalhe", largura: 110, ordenavel: false, semExportar: true,
    render: (p, acoes) => (p.Auditoria === "ERRO" ? <BotaoPar onClick={(e) => { e.stopPropagation(); acoes.abrirErro(p) }} style={{ padding: "3px 10px", fontSize: 12 }}>Ver erros</BotaoPar> : "—") },
]

const textoProblemas = (p) => [...p.camposFaltando.map((x) => "Campo: " + x), ...p.problemasPlanejamento, p.medsSemOC > 0 ? p.medsSemOC + " medição(ões) sem O.C." : "", p.horasSemProfissional > 0 ? p.horasSemProfissional + " hora(s) sem profissional" : "", ...(p.problemasVinculoOPP || [])].filter(Boolean).join("; ")

function Badge({ label, type = "campo" }) {
  const c = PROBLEMA_COLOR[type]
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, fontWeight: 700, padding: "3px 8px", borderRadius: 6, background: c.bg, color: c.color, border: `1px solid ${c.border}`, whiteSpace: "nowrap" }}>
      {label}
    </span>
  )
}

function KpiCard({ label, value, color = "#DC2626", bg = "#FEF2F2", border = "#FECACA" }) {
  return (
    <div style={{ background: bg, borderRadius: 12, padding: "16px 20px", border: `1px solid ${border}` }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: "#64748B", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 900, color }}>{value}</div>
    </div>
  )
}

const FILTROS_TIPO = ["Todos", "Campo Vazio", "Sem Planejamento", "Medição sem O.C.", "Sem Data Entrega", "Sem Vínculo OPP"]

function ErroModal({ projeto, onClose }) {
  if (!projeto) return null
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center" }}
      onClick={onClose}>
      <div style={{ background: "#fff", borderRadius: 16, padding: 24, maxWidth: 480, width: "90%", boxShadow: "0 20px 60px rgba(0,0,0,0.2)" }}
        onClick={e => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 800, color: "#DC2626", textTransform: "uppercase", letterSpacing: "0.06em" }}>Inconformidades</div>
            <div style={{ fontSize: 14, fontWeight: 700, color: "#0F172A", marginTop: 2 }}>{projeto.Nome}</div>
            {projeto.Cliente && <div style={{ fontSize: 12, color: "#94A3B8" }}>{projeto.Cliente}</div>}
          </div>
          <button className="press-feedback" onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: "#94A3B8", fontSize: 18, lineHeight: 1 }}>✕</button>
        </div>
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
          {(projeto.Erros || []).map((e, i) => (
            <li key={i} style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: "8px 12px", background: "#FEF2F2", borderRadius: 8, border: "1px solid #FECACA" }}>
              <span style={{ color: "#DC2626", fontWeight: 800, marginTop: 1 }}>!</span>
              <span style={{ fontSize: 13, color: "#0F172A" }}>{e}</span>
            </li>
          ))}
          {(!projeto.Erros || projeto.Erros.length === 0) && (
            <li style={{ fontSize: 13, color: "#94A3B8", textAlign: "center", padding: 12 }}>Nenhum erro detalhado disponível</li>
          )}
        </ul>
      </div>
    </div>
  )
}

const COLUNAS_CHECKLIST = [
  { key: "projeto",   label: "Projeto" },
  { key: "cliente",   label: "Cliente" },
  { key: "setor",     label: "Setor" },
  { key: "status",    label: "Status" },
  { key: "valor",     label: "Valor" },
  { key: "problemas", label: "Problemas" },
  { key: "acoes",     label: "Ações" },
]

export default function ChecklistIntegridade() {
  const navigate = useNavigate()
  const [aba, setAba] = useState("checklist")
  const [erroModal, setErroModal] = useState(null)
  const [colunasVisiveis, setColunasVisiveis] = useState(() => {
    try { return JSON.parse(localStorage.getItem('par_checklist_colunas') || 'null') || COLUNAS_CHECKLIST.map(c => c.key) }
    catch { return COLUNAS_CHECKLIST.map(c => c.key) }
  })
  const [showColunas, setShowColunas] = useState(false)

  function toggleColuna(key) {
    setColunasVisiveis(prev => {
      const next = prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
      localStorage.setItem('par_checklist_colunas', JSON.stringify(next))
      return next
    })
  }
  const col = (key) => colunasVisiveis.includes(key)

  // ── Checklist state ──
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [filtro, setFiltro] = useState("Todos")
  const [busca, setBusca] = useState("")

  // ── Auditoria state ──
  const [auditData, setAuditData] = useState(null)
  const [loadingAudit, setLoadingAudit] = useState(false)
  const [auditError, setAuditError] = useState(null)
  const [filtroCliente, setFiltroCliente] = useState("")
  const [filtroSetor, setFiltroSetor] = useState("")
  const [filtroStatus, setFiltroStatus] = useState("")
  const [ocultarConcluidas, setOcultarConcluidas] = useState(false)
  const [sortBy, setSortBy] = useState("nome")

  useEffect(() => {
    setLoading(true)
    api.get("/checklist")
      .then(r => setData(r.data))
      .catch(() => setData(null))
      .finally(() => setLoading(false))
  }, [])

  async function loadAudit() {
    setLoadingAudit(true); setAuditError(null)
    try {
      const res = await api.get("/relatorios/auditoria", { timeout: 60000 })
      setAuditData(res.data)
    } catch (err) {
      setAuditError(err.response?.data?.error || err.message || "Erro ao carregar auditoria")
    } finally { setLoadingAudit(false) }
  }

  async function downloadAuditExcel() {
    try {
      const res = await api.get("/relatorios/auditoria/excel", { responseType: "blob" })
      const a = document.createElement("a"); a.href = URL.createObjectURL(res.data)
      a.download = `Auditoria_${new Date().toLocaleDateString("pt-BR").replace(/\//g, "-")}.xlsx`; a.click()
    } catch { alert("Erro ao gerar Excel") }
  }

  async function downloadAuditPDF() {
    try {
      const res = await api.get("/relatorios/auditoria/pdf", { responseType: "blob" })
      const a = document.createElement("a"); a.href = URL.createObjectURL(res.data)
      a.download = `Auditoria_${new Date().toLocaleDateString("pt-BR").replace(/\//g, "-")}.pdf`; a.click()
    } catch { alert("Erro ao gerar PDF") }
  }

  const projetosAudit = useMemo(() => {
    if (!auditData) return []
    let list = [...auditData.projetos]
    if (ocultarConcluidas) list = list.filter(p => p.Status !== "Concluído")
    if (filtroCliente) list = list.filter(p => p.Cliente === filtroCliente)
    if (filtroSetor) list = list.filter(p => p.Setor === filtroSetor)
    if (filtroStatus) list = list.filter(p => p.Status === filtroStatus)
    if (sortBy === "nome") list.sort((a, b) => (a.Nome || "").localeCompare(b.Nome || ""))
    else if (sortBy === "data") list.sort((a, b) => new Date(a.Vencimento || 0) - new Date(b.Vencimento || 0))
    else if (sortBy === "perc") list.sort((a, b) => b.Progresso - a.Progresso)
    return list
  }, [auditData, ocultarConcluidas, filtroCliente, filtroSetor, filtroStatus, sortBy])

  const projetosFiltrados = useMemo(() => {
    if (!data?.projetos) return []
    return data.projetos.filter(p => {
      if (busca) {
        const q = busca.toLowerCase()
        if (!(p.nome || "").toLowerCase().includes(q) && !(p.cliente || "").toLowerCase().includes(q)) return false
      }
      if (filtro === "Campo Vazio" && p.camposFaltando.length === 0) return false
      if (filtro === "Sem Planejamento" && !p.problemasPlanejamento.some(x => x.includes("Sem planejamento"))) return false
      if (filtro === "Medição sem O.C." && p.medsSemOC === 0) return false
      if (filtro === "Sem Data Entrega" && !p.camposFaltando.includes("Data de Entrega")) return false
      if (filtro === "Sem Vínculo OPP" && (p.problemasVinculoOPP || []).length === 0) return false
      return true
    })
  }, [data, filtro, busca])

  const colunasAudit = colunasAuditBase.map((c) => (c.chave === "detalhe" ? { ...c, render: (p) => (p.Auditoria === "ERRO" ? <BotaoPar onClick={(e) => { e.stopPropagation(); setErroModal(p) }} style={{ padding: "3px 10px", fontSize: 12 }}>Ver erros</BotaoPar> : "—") } : c))
  const colunasCheck = [
    { chave: "projeto", titulo: "Projeto", largura: 300, fixa: true, valor: (p) => p.nome || "", render: (p) => <><div style={{ fontWeight: 700 }}>{p.nome}</div><div style={{ fontSize: 10, color: "#94A3B8" }}>{p.id}</div></>, exportar: (p) => p.nome || "" },
    { chave: "cliente", titulo: "Cliente", largura: 200, valor: (p) => p.cliente || "" },
    { chave: "setor", titulo: "Setor", largura: 130, valor: (p) => (p.setor === "—" ? "" : p.setor || ""), render: (p) => (p.setor === "—" ? <span style={{ color: "#DC2626", fontWeight: 700 }}>Sem setor</span> : p.setor), exportar: (p) => (p.setor === "—" ? "Sem setor" : p.setor || "") },
    { chave: "status", titulo: "Status", largura: 170, valor: (p) => p.status || "", render: (p) => { const sc = STATUS_COLOR[p.status] || { bg: "#F1F5F9", color: "#64748B" }; return <span style={{ fontSize: 11, fontWeight: 700, padding: "3px 8px", borderRadius: 6, background: sc.bg, color: sc.color, whiteSpace: "nowrap" }}>{p.status}</span> } },
    { chave: "valor", titulo: "Valor", largura: 150, alinhar: "right", valor: (p) => p.valorGlobal || 0, render: (p) => (p.valorGlobal === 0 ? <span style={{ color: "#DC2626", fontWeight: 700 }}>Sem valor</span> : <b>{fmt(p.valorGlobal)}</b>), exportar: (p) => (p.valorGlobal === 0 ? "Sem valor" : fmt(p.valorGlobal)) },
    { chave: "problemas", titulo: "Problemas identificados", largura: 460, valor: (p) => textoProblemas(p),
      render: (p) => <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
        {p.camposFaltando.map((x) => <Badge key={x} label={"Campo: " + x} type="campo" />)}
        {p.problemasPlanejamento.map((x) => <Badge key={x} label={x} type="planejamento" />)}
        {p.medsSemOC > 0 && <Badge label={p.medsSemOC + " medição(ões) sem O.C."} type="medicao" />}
        {p.horasSemProfissional > 0 && <Badge label={p.horasSemProfissional + " hora(s) sem profissional"} type="horas" />}
        {(p.problemasVinculoOPP || []).map((x) => <Badge key={x} label={x} type="vinculoOpp" />)}
      </div>, exportar: (p) => textoProblemas(p) },
    { chave: "acoes", titulo: "Ações", largura: 220, ordenavel: false, semExportar: true,
      render: (p) => <span style={{ display: "inline-flex", gap: 6 }}>
        <BotaoPar onClick={(e) => { e.stopPropagation(); navigate("/planejamento/" + p.id) }} style={{ padding: "4px 10px", fontSize: 12 }}>Planejamento</BotaoPar>
        {p.linkClickUp && <a href={p.linkClickUp} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} style={{ padding: "4px 10px", borderRadius: 8, border: "1.5px solid #BBF7D0", background: "#F0FDF4", color: "#15803D", fontSize: 12, fontWeight: 700, textDecoration: "none" }}>ClickUp</a>}
      </span> },
  ]

  return (
    <div style={{ padding: "28px 32px" }}>
      {/* Header */}
      <div style={{ marginBottom: 20 }}>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: "#0F172A" }}>Checklist & Auditoria</h1>
        <p style={{ margin: "6px 0 0", fontSize: 13, color: "#64748B" }}>Integridade dos dados e auditoria do portfólio de projetos</p>
      </div>

      {/* Abas */}
      <div style={{ display: "flex", gap: 4, background: "#F1F5F9", borderRadius: 10, padding: 4, width: "fit-content", marginBottom: 24 }}>
        {[{ key: "checklist", label: "Checklist de Integridade" }, { key: "auditoria", label: "Auditoria do Portfólio" }].map(t => (
          <button className="press-feedback" key={t.key} onClick={() => setAba(t.key)} style={{ padding: "8px 20px", borderRadius: 8, border: "none", cursor: "pointer", fontWeight: 700, fontSize: 13, background: aba === t.key ? "#fff" : "transparent", color: aba === t.key ? "#0F172A" : "#64748B", boxShadow: aba === t.key ? "0 1px 4px rgba(0,0,0,0.08)" : "none", transition: "all 0.18s" }}>
            {t.label}
          </button>
        ))}
      </div>

      {/* ── ABA AUDITORIA ── */}
      {aba === "auditoria" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div>
              <p style={{ fontSize: 13, fontWeight: 700, color: "#64748B", margin: 0 }}>
                {auditData ? `${projetosAudit.length} / ${auditData.projetos.length} projetos` : "Analisa todo o portfólio: prazos, terceirizados e inconformidades"}
              </p>
              {auditData && <p style={{ fontSize: 12, color: "#94A3B8", margin: "2px 0 0" }}>Atualizado às {new Date(auditData.geradoEm).toLocaleTimeString("pt-BR")}</p>}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="press-feedback" onClick={loadAudit} disabled={loadingAudit}
                style={{ padding: "9px 18px", borderRadius: 8, border: "1.5px solid #E2E8F0", background: "#fff", color: "#475569", fontWeight: 700, fontSize: 13, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}>
                <ClipboardDocumentCheckIcon style={{ width: 15, height: 15 }} />
                {loadingAudit ? "Processando..." : auditData ? "Rodar novamente" : "Iniciar Auditoria"}
              </button>
              {auditData && <>
                <button className="press-feedback" onClick={downloadAuditExcel} style={{ padding: "9px 16px", borderRadius: 8, border: "1.5px solid #BBF7D0", background: "#F0FDF4", color: "#15803D", fontWeight: 700, fontSize: 13, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}>
                  <TableCellsIcon style={{ width: 15, height: 15 }} /> Excel
                </button>
                <button className="press-feedback" onClick={downloadAuditPDF} style={{ padding: "9px 16px", borderRadius: 8, border: "none", background: "#7C3AED", color: "#fff", fontWeight: 700, fontSize: 13, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}>
                  <DocumentArrowDownIcon style={{ width: 15, height: 15 }} /> PDF
                </button>
              </>}
            </div>
          </div>

          {loadingAudit && (
            <div style={{ background: "#fff", borderRadius: 16, border: "1px solid #E2E8F0", padding: "80px 0", textAlign: "center" }}>
              <div style={{ width: 44, height: 44, borderRadius: "50%", border: "4px solid #EDE9FE", borderTopColor: "#7C3AED", animation: "spin 1s linear infinite", margin: "0 auto 16px" }} />
              <p style={{ fontWeight: 700, color: "#0F172A", marginBottom: 4 }}>Processando Auditoria</p>
              <p style={{ fontSize: 12, color: "#94A3B8" }}>Analisando cronogramas, terceirizados e alertas...</p>
            </div>
          )}

          {auditError && !loadingAudit && (
            <div style={{ background: "#FEF2F2", border: "1.5px solid #FECACA", borderRadius: 16, padding: 40, textAlign: "center" }}>
              <ExclamationTriangleIcon style={{ width: 40, height: 40, color: "#DC2626", margin: "0 auto 12px" }} />
              <p style={{ fontSize: 15, fontWeight: 700, color: "#DC2626" }}>Falha na Análise</p>
              <p style={{ fontSize: 13, color: "#7F1D1D", marginTop: 6 }}>{auditError}</p>
              <button className="press-feedback" onClick={loadAudit} style={{ marginTop: 16, padding: "8px 20px", borderRadius: 8, border: "1.5px solid #E2E8F0", background: "#fff", color: "#475569", fontWeight: 700, cursor: "pointer" }}>Tentar novamente</button>
            </div>
          )}

          {!auditData && !loadingAudit && !auditError && (
            <div style={{ background: "#fff", borderRadius: 16, border: "2px dashed #E2E8F0", padding: "80px 0", textAlign: "center" }}>
              <ClipboardDocumentCheckIcon style={{ width: 48, height: 48, color: "#CBD5E1", margin: "0 auto 16px" }} />
              <p style={{ fontSize: 15, fontWeight: 800, color: "#0F172A", marginBottom: 6 }}>Auditoria do Portfólio</p>
              <p style={{ fontSize: 13, color: "#94A3B8" }}>Clique em "Iniciar Auditoria" para analisar todos os projetos</p>
            </div>
          )}

          {auditData && !loadingAudit && (
            <>
              {/* KPIs */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
                {[
                  { label: "Projetos", val: auditData.projetos.length, bg: "#EFF6FF", border: "#BFDBFE", color: "#1D4ED8" },
                  { label: "Inconformidades", val: auditData.projetos.filter(p => p.Auditoria === "ERRO").length, bg: "#FEF2F2", border: "#FECACA", color: "#DC2626" },
                  { label: "Terc. Pendentes", val: auditData.projetos.reduce((s, p) => s + (p.TercPendentes || 0), 0), bg: "#FFFBEB", border: "#FDE68A", color: "#B45309" },
                  { label: "Com Terceirizados", val: auditData.projetos.filter(p => p.TercTotal > 0).length, bg: "#F0FDF4", border: "#BBF7D0", color: "#15803D" },
                ].map(k => (
                  <div key={k.label} style={{ background: k.bg, border: `1.5px solid ${k.border}`, borderRadius: 12, padding: "14px 18px" }}>
                    <div style={{ fontSize: 26, fontWeight: 900, color: k.color }}>{k.val}</div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: "#64748B", textTransform: "uppercase", letterSpacing: "0.06em", marginTop: 2 }}>{k.label}</div>
                  </div>
                ))}
              </div>

              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, color: "#475569", cursor: "pointer" }}>
                <input type="checkbox" checked={ocultarConcluidas} onChange={e => setOcultarConcluidas(e.target.checked)} />
                Ocultar concluídas
              </label>
              <ListaPadrao idTela="auditoria-portfolio" titulo="Auditoria do portfólio" nomeArquivo="Auditoria_do_portfolio" linhas={projetosAudit} colunas={colunasAudit}
                chaveLinha={(p) => p.ID_Projeto} vazio="Nenhum projeto encontrado." busca={(p) => [p.Nome, p.Cliente].join(" ")} textoBusca="Buscar projeto ou cliente"
                selecoes={[{ chave: "cli", rotulo: "Cliente", get: (p) => p.Cliente }]} setorGet={(p) => p.Setor}
                chips={[{ chave: "st", rotulo: "Status", get: (p) => p.Status }]}
                agrupar={[{ rotulo: "Cliente", get: (p) => p.Cliente || "Sem cliente" }, { rotulo: "Setor", get: (p) => p.Setor || "Sem setor" }, { rotulo: "Status", get: (p) => p.Status || "Sem status" }]}
                cards={(ls) => [
                  { rotulo: "Projetos no filtro", valor: ls.length },
                  { rotulo: "Com inconformidade", valor: ls.filter((p) => p.Auditoria === "ERRO").length, tom: ls.some((p) => p.Auditoria === "ERRO") ? "critico" : undefined, filtro: (p) => p.Auditoria === "ERRO" },
                  { rotulo: "Terceirizados pendentes", valor: ls.reduce((a, p) => a + (p.TercPendentes || 0), 0) },
                  { rotulo: "Com alertas ativos", valor: ls.filter((p) => p.AlertasAtivos > 0).length, tom: ls.some((p) => p.AlertasAtivos > 0) ? "atencao" : undefined, filtro: (p) => p.AlertasAtivos > 0 },
                ]} />

              {/* Inconformidades */}
              {projetosAudit.filter(p => p.Auditoria === "ERRO").length > 0 && (
                <div style={{ background: "#FEF2F2", border: "1.5px solid #FECACA", borderRadius: 14, padding: 18 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
                    <ExclamationTriangleIcon style={{ width: 17, height: 17, color: "#DC2626" }} />
                    <span style={{ fontSize: 12, fontWeight: 800, color: "#DC2626", textTransform: "uppercase", letterSpacing: "0.06em" }}>
                      Inconformidades — {projetosAudit.filter(p => p.Auditoria === "ERRO").length} projeto(s)
                    </span>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {projetosAudit.filter(p => p.Auditoria === "ERRO").map(p => (
                      <div key={p.ID_Projeto} style={{ background: "#fff", borderRadius: 10, padding: "10px 14px", border: "1px solid #FECACA" }}>
                        <p style={{ fontSize: 12, fontWeight: 700, color: "#0F172A", marginBottom: 5 }}><span style={{ color: "#94A3B8" }}>{p.Cliente} / </span>{p.Nome}</p>
                        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 3 }}>
                          {(p.Erros || []).map((e, i) => <li key={i} style={{ fontSize: 12, color: "#DC2626", fontWeight: 500 }}>• {e}</li>)}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ── ABA CHECKLIST ── */}
      {aba === "checklist" && loading && (
        <div style={{ textAlign: "center", padding: 80, color: "#94A3B8", fontSize: 14 }}>Analisando projetos...</div>
      )}

      {aba === "checklist" && !loading && data && (
        <>
          {/* KPIs */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: 12, marginBottom: 24 }}>
            <KpiCard label="Projetos c/ Problemas" value={data.stats.total} color="#DC2626" bg="#FEF2F2" border="#FECACA" />
            <KpiCard label="Sem Setor" value={data.stats.semSetor} color="#D97706" bg="#FFFBEB" border="#FDE68A" />
            <KpiCard label="Sem Planejamento" value={data.stats.semPlanejamento} color="#DC2626" bg="#FEF2F2" border="#FECACA" />
            <KpiCard label="Medição sem O.C." value={data.stats.medsSemOC} color="#2563EB" bg="#EFF6FF" border="#BFDBFE" />
            <KpiCard label="Sem Data Entrega" value={data.stats.semDataEntrega} color="#7E22CE" bg="#FDF4FF" border="#E9D5FF" />
            <KpiCard label="Sem Vínculo OPP" value={data.stats.semVinculoOPP} color="#0E7490" bg="#ECFEFF" border="#A5F3FC" />
          </div>

          {data.stats.total === 0 ? (
            <div style={{ textAlign: "center", padding: 80, background: "#F0FDF4", borderRadius: 16, border: "2px solid #86EFAC" }}>
              <div style={{ fontSize: 40, marginBottom: 12 }}></div>
              <div style={{ fontSize: 18, fontWeight: 800, color: "#15803D" }}>Todos os projetos estão íntegros!</div>
              <div style={{ fontSize: 13, color: "#64748B", marginTop: 6 }}>Nenhum campo crítico faltando nos projetos ativos.</div>
            </div>
          ) : (
            <>
              {/* Filtros */}
              <div style={{ background: "#fff", borderRadius: 12, padding: "14px 18px", border: "1px solid #E2E8F0", marginBottom: 16, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                {FILTROS_TIPO.map(f => (
                  <button className="press-feedback" key={f} onClick={() => setFiltro(f)} style={{
                    padding: "5px 14px", borderRadius: 8, border: `1.5px solid ${filtro === f ? "#7C3AED" : "#E2E8F0"}`,
                    background: filtro === f ? "#EDE9FE" : "#F8FAFC",
                    color: filtro === f ? "#7C3AED" : "#64748B",
                    fontWeight: 700, fontSize: 12, cursor: "pointer",
                  }}>{f}</button>
                ))}
                <span style={{ fontSize: 12, color: "#94A3B8", fontWeight: 600 }}>{projetosFiltrados.length} de {data.stats.total}</span>
              </div>

              <ListaPadrao idTela="checklist-integridade" titulo="Checklist de integridade" nomeArquivo="Checklist_de_integridade" linhas={projetosFiltrados} colunas={colunasCheck}
                chaveLinha={(p) => p.id} vazio="Nenhum projeto encontrado com este filtro." busca={(p) => [p.nome, p.cliente].join(" ")} textoBusca="Buscar projeto ou cliente"
                selecoes={[{ chave: "cli", rotulo: "Cliente", get: (p) => p.cliente }]} setorGet={(p) => p.setor}
                chips={[{ chave: "st", rotulo: "Status", get: (p) => p.status }]}
                agrupar={[{ rotulo: "Cliente", get: (p) => p.cliente || "Sem cliente" }, { rotulo: "Setor", get: (p) => p.setor || "Sem setor" }, { rotulo: "Status", get: (p) => p.status || "Sem status" }]}
                cards={(ls) => [
                  { rotulo: "Projetos no filtro", valor: ls.length },
                  { rotulo: "Sem setor", valor: ls.filter((p) => p.camposFaltando.includes("Setor")).length, tom: "atencao", filtro: (p) => p.camposFaltando.includes("Setor") },
                  { rotulo: "Sem valor", valor: ls.filter((p) => p.valorGlobal === 0).length, tom: "atencao", filtro: (p) => p.valorGlobal === 0 },
                  { rotulo: "Medição sem O.C.", valor: ls.filter((p) => p.medsSemOC > 0).length, filtro: (p) => p.medsSemOC > 0 },
                ]} />

              {/* Legenda */}
              <div style={{ marginTop: 16, display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ fontSize: 11, color: "#94A3B8", fontWeight: 700 }}>LEGENDA:</span>
                {[["campo", "Campo Vazio"], ["planejamento", "Problema de Planejamento"], ["medicao", "Medição sem O.C."], ["horas", "Hora sem Profissional"], ["vinculoOpp", "Sem Vínculo OPP"]].map(([type, label]) => {
                  const c = PROBLEMA_COLOR[type]
                  return <span key={type} style={{ fontSize: 11, fontWeight: 700, padding: "3px 8px", borderRadius: 6, background: c.bg, color: c.color, border: `1px solid ${c.border}` }}>{label}</span>
                })}
              </div>
            </>
          )}
        </>
      )}

      {!loading && !data && (
        <div style={{ textAlign: "center", padding: 60, color: "#DC2626" }}>Erro ao carregar checklist. Verifique a conexão com o backend.</div>
      )}

      <ErroModal projeto={erroModal} onClose={() => setErroModal(null)} />
    </div>
  )
}
