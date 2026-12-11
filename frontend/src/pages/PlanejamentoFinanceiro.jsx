import { comEmissor } from '../utils/emissor'
import { carimboEmissao } from '../utils/carimbo'
import { esc } from '../utils/escapeHtml'
import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import { useParams, useNavigate } from "react-router-dom"
import { toast } from "react-hot-toast"
import {
  BadgeDollarSign, Save, Calculator, AlertTriangle, Plus, Trash2,
  CheckCircle, ChevronDown, ChevronRight, ArrowLeft, Lock, RefreshCw,
  FileSpreadsheet, ThumbsUp, TrendingUp, Search, Printer, XCircle, Clock,
} from "lucide-react"
import api from "../utils/api"
import { useTheme } from "../contexts/ThemeContext"
import { useAuth } from "../contexts/AuthContext"
import { perfilDecideAprovacao, perfilPodeReplanejar } from "../utils/acessoTelas"
import * as XLSX from "xlsx"
import ListaPlanejamentos from "../components/Planejamento/ListaPlanejamentos"
import { TabelaMedicoesPVR, TabelaLancamentosOPP } from "../components/Planejamento/TabelasPlanVsReal"
import { BotaoPar } from "../components/tabelaPar/ui"
import { ligarPorNome, ordenarTarefas } from '../utils/ligarAoFisico'
import { parseDinheiro, passaDoLimitePercentual, excessoSobreLimite } from '../utils/dinheiro'
import { dataOuTexto, diasEntre, rotuloInicioOS } from '../utils/osExterna'
import { regrasDoPlano } from '../utils/regrasPlanejamento'
import { nomeNoOppPorId, nomeDivergeDoOpp } from '../utils/centroCustoNome'

// ── Formatters ───────────────────────────────────────────────────────────────
const fmt = (v) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v || 0)
const fmtN = (v, dec = 1) => Number(v || 0).toFixed(dec)
// Aceita vírgula ou ponto como separador decimal (formato BR ou EN)
const parseBR = (v) => parseDinheiro(v)

// Sincroniza valor e percentual das medicoes com o Valor do Contrato e fecha os
// centavos de arredondamento na ULTIMA medicao (30/10/2026). Antes o valor era
// sempre refeito a partir do percentual com 2 casas: 13 percentuais arredondados
// somavam 99,99% e a soma dos valores ficava R$ 48,48 abaixo do contrato
// (SAN-24-SIAA Santana) — o save era bloqueado mesmo com os valores salvos
// batendo certinho com o contrato.
// Regras:
//  - Se os valores ja somam o contrato (diferenca <= R$ 0,05), eles mandam:
//    so recalcula os percentuais a partir deles.
//  - Senao (ex.: contrato mudou), o percentual manda: valor = contrato x %.
//  - Nos dois casos, se a soma ficar perto do total (100% / contrato, folga de
//    arredondamento), a ultima medicao absorve a diferenca e a soma fecha exata.
//    Se estiver longe (medicoes incompletas), nada e forcado.
const paraBR = (n) => (Math.round(n * 100) / 100).toFixed(2).replace('.', ',')
function sincronizarMedicoes(medicoes, vc) {
  const lista = medicoes || []
  if (!(vc > 0) || lista.length === 0) return lista
  const cent = (n) => Math.round(n * 100)
  const vcC = cent(vc)
  const temVal = (m) => parseBR(m.valor) > 0
  const temPerc = (m) => parseBR(m.percentual) > 0
  const somaValC = lista.reduce((s, m) => s + cent(parseBR(m.valor)), 0)
  const valoresMandam = lista.every(m => temVal(m) || !temPerc(m)) && Math.abs(somaValC - vcC) <= 5

  let out = lista.map(m => {
    if (valoresMandam) {
      return temVal(m) ? { ...m, percentual: paraBR(parseBR(m.valor) / vc * 100) } : m
    }
    if (temPerc(m)) return { ...m, valor: paraBR(parseBR(m.percentual) * vc / 100) }
    if (temVal(m)) return { ...m, percentual: paraBR(parseBR(m.valor) / vc * 100) }
    return m
  })

  // indice da ultima medicao que tem valor (e recebe o resto do arredondamento)
  let ult = -1
  out.forEach((m, i) => { if (temVal(m) || temPerc(m)) ult = i })
  if (ult < 0) return out

  const vals = out.map(m => cent(parseBR(m.valor)))
  const restoValC = vcC - vals.reduce((a, b) => a + b, 0)
  // folga: ate 1 centavo por medicao + 0,05% do contrato
  if (restoValC !== 0 && Math.abs(restoValC) <= lista.length + Math.max(5, Math.round(vcC * 0.0005))) {
    // Ajuste fica registrado na própria medição (soma com o anterior, se houver) para a tela avisar e a auditoria ver.
    const jaAjustado = Math.round(parseBR(out[ult].ajusteArredondamento) * 100)
    out[ult] = { ...out[ult], valor: paraBR((vals[ult] + restoValC) / 100), ajusteArredondamento: paraBR((jaAjustado + restoValC) / 100) }
  }
  const percs = out.map(m => Math.round(parseBR(m.percentual) * 100))
  const restoPerc = 10000 - percs.reduce((a, b) => a + b, 0)
  if (restoPerc !== 0 && Math.abs(restoPerc) <= lista.length + 5) {
    out[ult] = { ...out[ult], percentual: paraBR((percs[ult] + restoPerc) / 100) }
  }
  return out
}
const fmtH = (h) => {
  const total = Math.round((h || 0) * 60)
  const hh = Math.floor(total / 60)
  const mm = total % 60
  return mm > 0 ? `${hh}h${String(mm).padStart(2, "0")}min` : `${hh}h`
}

// ── Shared styles ────────────────────────────────────────────────────────────
const SL = { fontSize: 12, fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.05em", display: "block", marginBottom: 4 }
const INPUT = { width: "100%", padding: "9px 12px", borderRadius: 8, border: "1.5px solid #E2E8F0", background: "#F8FAFC", color: "#0F172A", fontSize: 13, fontFamily: "inherit", outline: "none", boxSizing: "border-box" }
// INPUT is kept for static contexts; use INPUT_D (defined inside component) for themed inputs

function Field({ label, children, style }) {
  return <div style={{ display: "flex", flexDirection: "column", gap: 4, ...style }}><label style={SL}>{label}</label>{children}</div>
}

function Section({ title, open, onToggle, children, badge, limitBadge }) {
  const { isDark } = useTheme()
  const Ts = {
    card: isDark ? '#1E293B' : '#ffffff',
    border: isDark ? '#334155' : '#E2E8F0',
    borderSub: isDark ? '#1E293B' : '#F1F5F9',
    text1: isDark ? '#F1F5F9' : '#0F172A',
  }
  return (
    <div style={{ background: Ts.card, borderRadius: 14, border: `1.5px solid ${Ts.border}`, overflow: "hidden" }}>
      <button onClick={onToggle} style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "14px 20px", background: "none", border: "none", cursor: "pointer", textAlign: "left" }}>
        {open ? <ChevronDown size={16} color="#7C3AED" /> : <ChevronRight size={16} color="#94A3B8" />}
        <span style={{ fontWeight: 800, fontSize: 14, color: Ts.text1, flex: 1 }}>{title}</span>
        {limitBadge && (
          <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 10px", borderRadius: 6, background: limitBadge.ok ? "#DCFCE7" : "#FEE2E2", color: limitBadge.ok ? "#15803D" : "#DC2626" }}>
            {limitBadge.label}
          </span>
        )}
        {badge != null && <span style={{ fontSize: 12, fontWeight: 700, color: "#7C3AED", background: "#EDE9FE", padding: "2px 10px", borderRadius: 6 }}>{badge}</span>}
      </button>
      {open && <div style={{ padding: "0 20px 20px", borderTop: `1px solid ${Ts.borderSub}` }}>{children}</div>}
    </div>
  )
}

// ── PAR calcs ────────────────────────────────────────────────────────────────
const pBR = (v) => parseDinheiro(v)
// /api/projetos devolve Valor_Global ja como numero JS em string ("14658.95"). O form usa
// formato BR, e o pBR acima le o ponto como milhar -> virava 1.465.895 ("fator 100").
// Converte pra BR antes de jogar no form.
const numParaBR = (v) => { const n = Number(v); return Number.isFinite(n) && n !== 0 ? String(n).replace('.', ',') : '' }

function calcPAR(form) {
  const V = pBR(form.valorContrato)
  const ip = Math.max(pBR(form.impostosPerc) || 16.33, 16.33)
  const ta = Math.max(pBR(form.taxaAdmPerc) || 12, 5)
  const co = 7.5
  const impostos = V * ip / 100
  const taxaAdm = V * ta / 100
  const comissao = V * co / 100
  const receitaLiquida = V - impostos - taxaAdm - comissao
  const totalTerceiros = (form.terceirizados || []).reduce((s, t) => s + pBR(t.custo), 0)
  const totalEquipe = (form.equipe || []).reduce((s, e) => s + pBR(e.horas) * (pBR(e.mediaHora) || 36.4), 0)
  const totalDespesas = (form.despesas || []).reduce((s, d) => s + pBR(d.valor), 0)
  const totalDespesasInternas = (form.despesasInternas || []).reduce((s, d) => s + pBR(d.custo), 0)
  const totalCustos = totalTerceiros + totalEquipe + totalDespesasInternas + totalDespesas
  const custoTotalDisplay = impostos + taxaAdm + comissao + totalTerceiros + totalEquipe + totalDespesasInternas + totalDespesas
  const lucro = receitaLiquida - totalCustos
  const lucroPerc = V > 0 ? (lucro / V) * 100 : 0
  const percTerceiros = V > 0 ? (totalTerceiros / V) * 100 : 0
  const percDespesasGerais = V > 0 ? (totalDespesas / V) * 100 : 0
  // Regras por data de criação do plano (Beto, 10/12/2026): v1 inclui as despesas gerais no custo de produção (30%); v2/v3 não (36%, despesas gerais = Reserva de Contingência de 2%)
  const regras = regrasDoPlano(form.criadoEm)
  const custoProducaoPerc = V > 0 ? ((totalEquipe + totalDespesasInternas + totalTerceiros + (regras.despesasGeraisNoCustoDireto ? totalDespesas : 0)) / V) * 100 : 0
  return { regras, V, ip, ta, co, impostos, taxaAdm, comissao, receitaLiquida, totalTerceiros, totalEquipe, totalDespesasInternas, totalDespesas, totalCustos, custoTotalDisplay, lucro, lucroPerc, percTerceiros, percDespesasGerais, custoProducaoPerc }
}

const FORM0 = {
  nomeProjeto: "", cliente: "", nrContratoOS: "", idCentroCustoOpp: "", nrOsOpp: "", setor: "", tipologia: "", empresa: "",
  respPlanejamento: "", respAprovacao: "", linkClickUp: "", justificativa: "",
  criadoEm: "", valorContrato: "", impostosPerc: "16,33", taxaAdmPerc: "12",
  dataInicioOS: "", dataOsExterna: "", dataEntregaContrato: "", dataEntregaPlanejada: "",
  medicoes: [], terceirizados: [], equipe: [], despesas: [], despesasInternas: [],
}

// ── Plan vs Real components ──────────────────────────────────────────────────
function BurnBar({ label, planejado, real }) {
  const max = Math.max(planejado, real, 0.01)
  const over = real > planejado
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, fontSize: 13 }}>
        <span style={{ fontWeight: 600, color: "#0F172A" }}>{label}</span>
        <div style={{ display: "flex", gap: 16 }}>
          <span style={{ color: "#94A3B8" }}>Est. <strong style={{ color: "#475569" }}>{fmtH(planejado)}</strong></span>
          <span style={{ color: over ? "#DC2626" : "#15803D", fontWeight: 700 }}>Real {fmtH(real)}</span>
          {over && <span style={{ color: "#DC2626", fontWeight: 700, fontSize: 12, background: "#FEE2E2", padding: "1px 8px", borderRadius: 6 }}>+{fmtH(real - planejado)}</span>}
        </div>
      </div>
      <div style={{ position: "relative", height: 10, background: "#F1F5F9", borderRadius: 6 }}>
        <div style={{ position: "absolute", top: 0, left: 0, height: "100%", width: `${(planejado / max) * 100}%`, background: "#C4B5FD", borderRadius: 6 }} />
        <div style={{ position: "absolute", top: 0, left: 0, height: "100%", width: `${(real / max) * 100}%`, background: over ? "#EF4444" : "#22C55E", borderRadius: 6, opacity: 0.85 }} />
      </div>
      <div style={{ display: "flex", gap: 16, marginTop: 4, fontSize: 11, color: "#94A3B8" }}>
        <span><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: "#C4B5FD", marginRight: 4 }} />Estimado</span>
        <span><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: over ? "#EF4444" : "#22C55E", marginRight: 4 }} />Rastreado</span>
      </div>
    </div>
  )
}

// ── Main component ───────────────────────────────────────────────────────────
function DespesasOPPCard({ despesasOPP, fmt }) {
  const { isDark } = useTheme()
  const Td = {
    card: isDark ? '#1E293B' : '#ffffff',
    cardAlt: isDark ? '#162032' : '#F8FAFC',
    border: isDark ? '#334155' : '#E2E8F0',
    borderSub: isDark ? '#1E293B' : '#F1F5F9',
    text1: isDark ? '#F1F5F9' : '#0F172A',
    text2: isDark ? '#94A3B8' : '#64748B',
    text3: isDark ? '#64748B' : '#94A3B8',
    rowBg: isDark ? '#1E293B' : '#ffffff',
  }
  const [abertos, setAbertos] = useState({})
  const toggle = (gi) => setAbertos(prev => ({ ...prev, [gi]: !prev[gi] }))
  return (
    <div style={{ background: Td.card, borderRadius: 14, border: `1.5px solid ${Td.border}`, overflow: "hidden" }}>
      <div style={{ padding: "14px 20px", borderBottom: `1px solid ${Td.borderSub}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 11, fontWeight: 800, color: Td.text3, textTransform: "uppercase", letterSpacing: "0.07em" }}>Despesas Reais — OPP</span>
        <div style={{ display: "flex", gap: 20 }}>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 10, color: Td.text3, fontWeight: 600, textTransform: "uppercase" }}>Total Contratado</div>
            <div style={{ fontSize: 14, fontWeight: 800, color: "#7C3AED" }}>{fmt(despesasOPP.totalGasto)}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 10, color: Td.text3, fontWeight: 600, textTransform: "uppercase" }}>Total Pago</div>
            <div style={{ fontSize: 14, fontWeight: 800, color: "#15803D" }}>{fmt(despesasOPP.totalPago)}</div>
          </div>
        </div>
      </div>
      <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: 8 }}>
        {despesasOPP.porCategoria.map((grupo, gi) => {
          const aberto = !!abertos[gi]
          return (
            <div key={gi} style={{ border: `1px solid ${Td.borderSub}`, borderRadius: 10, overflow: "hidden" }}>
              <button onClick={() => toggle(gi)} style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", background: Td.cardAlt, border: "none", cursor: "pointer", textAlign: "left" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 11, color: Td.text2, display: "inline-block", transform: aberto ? "rotate(90deg)" : "rotate(0deg)", transition: "transform 0.15s" }}>›</span>
                  <span style={{ fontSize: 12, fontWeight: 700, color: Td.text1 }}>{grupo.categoria || "Sem categoria"}</span>
                  <span style={{ fontSize: 11, color: Td.text3 }}>({grupo.lancamentos.length})</span>
                </div>
                <div style={{ display: "flex", gap: 16 }}>
                  <span style={{ fontSize: 11, color: Td.text2 }}>Contratado: <strong style={{ color: Td.text1 }}>{fmt(grupo.total)}</strong></span>
                  <span style={{ fontSize: 11, color: Td.text2 }}>Pago: <strong style={{ color: "#15803D" }}>{fmt(grupo.totalPago)}</strong></span>
                </div>
              </button>
              {aberto && (
                <div>
                  {grupo.lancamentos.map((l, li) => (
                    <div key={li} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 14px 8px 36px", borderTop: `1px solid ${Td.borderSub}`, background: Td.rowBg }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: Td.text1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.descricao || l.fornecedor}</div>
                        {l.fornecedor && l.fornecedor !== l.descricao && <div style={{ fontSize: 11, color: Td.text3 }}>{l.fornecedor}</div>}
                      </div>
                      <div style={{ display: "flex", gap: 12, alignItems: "center", flexShrink: 0, marginLeft: 12 }}>
                        <span style={{ fontSize: 11, color: Td.text3, whiteSpace: "nowrap" }}>{l.data ? new Date(l.data).toLocaleDateString("pt-BR") : "—"}</span>
                        <span style={{ fontSize: 12, fontWeight: 700, color: Td.text1, whiteSpace: "nowrap" }}>{fmt(l.valor)}</span>
                        <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 5, whiteSpace: "nowrap",
                          background: l.liquidado ? "#DCFCE7" : "#FEF9C3",
                          color: l.liquidado ? "#15803D" : "#92400E" }}>
                          {l.liquidado ? "Pago" : "Aberto"}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default function PlanejamentoFinanceiro() {
  const { isDark } = useTheme()
  const { user } = useAuth()
  const T = {
    bg:      isDark ? '#0F172A' : '#F8FAFC',
    card:    isDark ? '#1E293B' : '#ffffff',
    cardAlt: isDark ? '#162032' : '#F8FAFC',
    border:  isDark ? '#334155' : '#E2E8F0',
    text1:   isDark ? '#F1F5F9' : '#0F172A',
    text2:   isDark ? '#94A3B8' : '#64748B',
    text3:   isDark ? '#64748B' : '#94A3B8',
    inputBg: isDark ? '#0F172A' : '#F8FAFC',
    label:   isDark ? '#94A3B8' : '#475569',
  }
  const INPUT_D = { width: "100%", padding: "9px 12px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.inputBg, color: T.text1, fontSize: 13, fontFamily: "inherit", outline: "none", boxSizing: "border-box" }

  const { id: paramId } = useParams()
  const navigate = useNavigate()

  const [projetos, setProjetos] = useState([])
  const [projetoId, setProjetoId] = useState(paramId || "")
  const [centrosCusto, setCentrosCusto] = useState([])
  const [ccSugestoes, setCcSugestoes] = useState([])
  const [ccFocado, setCcFocado] = useState(false)
  const [planId, setPlanId] = useState(null)          // ID interno do planejamento
  const [planErro, setPlanErro] = useState(null)      // 'sem-permissao' | 'erro' | null (404 = sem planejamento, nao e erro)
  const [planStatus, setPlanStatus] = useState(null)
  const [planComentario, setPlanComentario] = useState("")
  const [planJustificativaReplan, setPlanJustificativaReplan] = useState("")
  const [planTravado, setPlanTravado] = useState(false)
  // Centro de custo já ligado ao OPP (ID salvo no plano) não muda mais; o servidor também ignora qualquer troca (03/12/2026).
  const [ccSalvoId, setCcSalvoId] = useState('')
  const ccBloqueado = planTravado || !!ccSalvoId
  const isDiretor = perfilDecideAprovacao(user)
  const podeReplanejar = perfilPodeReplanejar(user)
  const [travandoOPP, setTravandoOPP] = useState(false)
  // Nome que o OPP tem hoje para o centro de custo já ligado (só a Diretoria lê e só ela vê o botão de sincronizar; 11/12/2026).
  const [nomeNoOpp, setNomeNoOpp] = useState('')
  const [sincronizandoNome, setSincronizandoNome] = useState(false)
  const [showEstornoModal, setShowEstornoModal] = useState(false)
  const [motivoEstorno, setMotivoEstorno] = useState("")
  const [estornando, setEstornando] = useState(false)
  const [baseline, setBaseline] = useState(null)
  const [historicoBaselines, setHistoricoBaselines] = useState([])
  const [baselineViewing, setBaselineViewing] = useState(null) // versão sendo visualizada
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [lockingBaseline, setLockingBaseline] = useState(false)
  const [approving, setApproving] = useState(false)
  const [loadingProjetos, setLoadingProjetos] = useState(true)
  const [showRelMed, setShowRelMed] = useState(false)
  const [relMedData, setRelMedData] = useState([])
  const [relMedLoading, setRelMedLoading] = useState(false)
  const [relMedSetor, setRelMedSetor] = useState("Todos")
  const [modalReplan, setModalReplan] = useState({ open: false, justificativa: "" })
  const [tab, setTab] = useState("planejamento")
  const [comparativo, setComparativo] = useState(null)
  const [loadingComp, setLoadingComp] = useState(false)
  const [despesasOPP, setDespesasOPP] = useState(null)
  const [loadingDespesas, setLoadingDespesas] = useState(false)
  const [modalRessalva, setModalRessalva] = useState({ open: false, lista: [], justificativa: "" })
  const [form, setForm] = useState(FORM0)
  const [editingMedicao, setEditingMedicao] = useState(null)
  const [editingTerc, setEditingTerc] = useState(null) // mesmo padrão das medições: linha só em leitura até clicar em Editar
  const [sections, setSections] = useState({ geral: true, financeiro: true, medicoes: false, terceirizados: false, equipe: false, despesas: false })
  const [filtroSetor, setFiltroSetor] = useState("")
  const [filtroCliente, setFiltroCliente] = useState("")
  const [filtroBusca, setFiltroBusca] = useState("")
  const [filtroStatus, setFiltroStatus] = useState("")
  const [filtroPlan, setFiltroPlan] = useState("")  // "aprovado" | "sem_plan" | ""

  useEffect(() => {
    api.get("/projetos?incluirTodos=true").then(r => setProjetos(r.data?.projetos || r.data || [])).catch(() => []).finally(() => setLoadingProjetos(false))

  }, [])

  // Sync URL param → state
  useEffect(() => { setProjetoId(paramId || "") }, [paramId])

  // Foto do formulário como está gravado (ou recém-aberto): se a tela difere dela, há alteração sem salvar.
  const fotoGravada = useRef(null)

  const carregar = useCallback(async (id) => {
    if (!id) return
    setLoading(true)
    setPlanErro(null)
    setEditingTerc(null); setEditingMedicao(null) // a linha que estava em edição no plano anterior não pode abrir sozinha no novo
    let lido = null
    const proj = projetos.find(p => p.ID_Projeto === id) || {}
    try {
      const r = await api.get(`/planejamento/${id}`)
      const p = r.data
      const d = r.data.dadosCompletos || {}
      setPlanId(p.ID || null)
      setPlanStatus(p.Status || null)
      setPlanTravado(!!(p.Travado))
      setPlanComentario(p.Comentario_Aprovacao || "")
      setPlanJustificativaReplan(p.Justificativa_Replanejamento || "")
      setBaseline(d._baseline || null)
      setHistoricoBaselines(d._historicoBaselines || [])
      setCcSalvoId(String(p.ID_Centro_Custo_OPP || d.idCentroCustoOpp || ''))
      const novoForm = {
        criadoEm:          p.Criado_Em          || (p.ID ? "1900-01-01" : ""), // plano que já existe sem data legível = regra antiga
        nomeProjeto:       p.Nome_Projeto       || d.nomeProjeto       || proj.Nome     || "",
        cliente:           p.Cliente            || d.cliente           || proj.Cliente  || "",
        nrContratoOS:      p.Nr_Contrato_OS     || d.nrContratoOS      || "",
        idCentroCustoOpp:  p.ID_Centro_Custo_OPP || d.idCentroCustoOpp || "",
        nrOsOpp:           p.Nr_OS_OPP          || d.nrOsOpp           || "",
        setor:             p.Setor              || d.setor             || proj.Setor    || "",
        tipologia:         p.Tipologia          || d.tipologia         || "",
        empresa:           p.Empresa            || d.empresa           || "",
        respPlanejamento:  p.Resp_Planejamento  || d.respPlanejamento  || "",
        respAprovacao:     p.Resp_Aprovacao     || d.respAprovacao     || "",
        linkClickUp:       p.Link_ClickUp       || d.linkClickUp       || proj.Link_ClickUp || "",
        justificativa:     d.justificativa      || "",
        valorContrato:     (parseBR(p.Valor_Contrato) > 0 ? p.Valor_Contrato : '') || (parseBR(d.valorContrato) > 0 ? d.valorContrato : '') || numParaBR(proj.Valor_Global),
        impostosPerc:      p.Impostos_Perc      || d.impostosPerc      || "16,33",
        taxaAdmPerc:       p.Taxa_Adm_Perc      || d.taxaAdmPerc       || "12",
        dataInicioOS:         p.Data_Inicio_OS         || d.dataInicioOS         || "",
        dataOsExterna:        p.Data_OS_Externa        || d.dataOsExterna        || "",
        dataEntregaContrato:  p.Data_Entrega_Contrato  || d.dataEntregaContrato  || "",
        dataEntregaPlanejada: p.Data_Entrega_Planejada || d.dataEntregaPlanejada || "",
        medicoes:      Array.isArray(d.medicoes)      ? d.medicoes      : [],
        terceirizados: Array.isArray(d.terceirizados)  ? d.terceirizados : [],
        equipe:           Array.isArray(d.equipe)           ? d.equipe           : [],
        despesas:         Array.isArray(d.despesas)         ? d.despesas         : [],
        despesasInternas: Array.isArray(d.despesasInternas) ? d.despesasInternas : [],
      }
      setForm(novoForm); fotoGravada.current = JSON.stringify(novoForm); lido = novoForm
    } catch (err) {
      // Antes qualquer erro (inclusive 403 de perfil sem acesso) caia aqui e a tela
      // mostrava "planejamento ainda nao salvo" com valores do cadastro — parecia bug
      // de dado. So o 404 significa de fato "sem planejamento".
      const st = err?.response?.status
      if (st === 403) setPlanErro('sem-permissao')
      else if (st && st !== 404) setPlanErro('erro')
      setPlanId(null); setPlanStatus(null); setPlanTravado(false); setPlanComentario(""); setPlanJustificativaReplan(""); setBaseline(null); setHistoricoBaselines([])
      const vazio = { ...FORM0, nomeProjeto: proj.Nome || "", cliente: proj.Cliente || "", setor: proj.Setor || "", linkClickUp: proj.Link_ClickUp || "", valorContrato: numParaBR(proj.Valor_Global) }
      setForm(vazio); fotoGravada.current = JSON.stringify(vazio)
    }
    setLoading(false)
    return lido
  }, [projetos])

  useEffect(() => { if (projetoId && projetos.length > 0) carregar(projetoId) }, [projetoId, carregar]) // eslint-disable-line

  const carregarComparativo = useCallback(async (syncFirst = false) => {
    if (!projetoId) return
    setLoadingComp(true)
    try {
      if (syncFirst) {
        try {
          const sr = await api.post(`/clickup/sync-horas/${projetoId}`)
          console.log('[sync-horas]', sr.data)
          if (!sr.data.idClickUp) toast.error("Projeto sem ID ClickUp — abra o planejamento e preencha o campo Link ClickUp para vincular.")
        } catch {}
      }
      const r = await api.get(`/planejamento/${projetoId}/comparativo`)
      setComparativo(r.data)
    } catch {
      setComparativo(null)
    }
    setLoadingComp(false)
  }, [projetoId])

  useEffect(() => { if (tab === "real") carregarComparativo() }, [tab, carregarComparativo])

  const carregarDespesasOPP = useCallback(async () => {
    if (!projetoId || !form.nrContratoOS) return
    setLoadingDespesas(true)
    try {
      const r = await api.get(`/planejamento/${projetoId}/despesas-opp`)
      setDespesasOPP(r.data)
    } catch { setDespesasOPP(null) }
    setLoadingDespesas(false)
  }, [projetoId, form.nrContratoOS])

  useEffect(() => { if (tab === "despesas") carregarDespesasOPP() }, [tab, carregarDespesasOPP])

  const f = (k, v) => setForm(prev => ({ ...prev, [k]: v }))

  // Aviso de saída (pedido do Beto, 03/12/2026): quem sai sem salvar o rascunho perde o que preencheu.
  const MSG_SAIR = 'Você tem alterações que ainda não foram salvas neste planejamento.\n\nSe sair agora sem salvar o rascunho, tudo o que foi preenchido será perdido.\n\nQuer sair mesmo assim?'
  const sujo = !loading && !!projetoId && fotoGravada.current !== null && JSON.stringify(form) !== fotoGravada.current
  const sujoRef = useRef(false)
  sujoRef.current = sujo
  useEffect(() => {
    // fechar a aba, atualizar a página ou digitar outro endereço
    const aoFechar = (e) => { if (sujoRef.current) { e.preventDefault(); e.returnValue = '' } }
    // clicar em qualquer link do menu ou da tela que leve para outra página
    const aoClicar = (e) => {
      if (!sujoRef.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = e.target?.closest?.('a[href]')
      if (!a || a.target === '_blank') return
      const url = new URL(a.href, window.location.href)
      if (url.origin !== window.location.origin || url.pathname + url.search === window.location.pathname + window.location.search) return
      if (!window.confirm(MSG_SAIR)) { e.preventDefault(); e.stopPropagation() }
    }
    window.addEventListener('beforeunload', aoFechar)
    document.addEventListener('click', aoClicar, true)
    return () => { window.removeEventListener('beforeunload', aoFechar); document.removeEventListener('click', aoClicar, true) }
  }, []) // eslint-disable-line
  const irPara = (rota) => { if (sujoRef.current && !window.confirm(MSG_SAIR)) return; navigate(rota) }
  const voltarParaLista = () => irPara('/planejamento')
  // Terceirizações do planejamento físico (ClickUp, tipo Terceirização) do projeto escolhido: cada terceirizado planejado se liga a uma delas.
  const [fisicoTerc, setFisicoTerc] = useState([])
  useEffect(() => {
    setFisicoTerc([])
    if (!projetoId) return undefined
    let vivo = true
    api.get(`/fisico-financeiro/${encodeURIComponent(projetoId)}/terceirizacoes`).then(r => { if (vivo) setFisicoTerc(r.data?.tarefas || []) }).catch(() => {})
    return () => { vivo = false }
  }, [projetoId])
  // Traz para o plano as terceirizações do físico que ainda não têm item (nome e tarefa; custo e medição o PO preenche).
  const trazerTercDoFisico = () => {
    // 1º liga os serviços que já existem à tarefa de mesmo nome; só o que sobrar vira serviço novo.
    const lig = ligarPorNome(form.terceirizados, fisicoTerc, 'servico')
    const novas = lig.livres
    if (!lig.ligados && !novas.length) { toast('Todas as terceirizações do físico já estão no plano.'); return }
    setForm(prev => ({ ...prev, terceirizados: [...lig.itens, ...novas.map(t => ({ servico: t.nome, idTarefa: t.id, vinculo: '', valorRef: '', custo: '' }))] }))
    toast.success(`${lig.ligados} serviço(s) ligado(s) ao físico e ${novas.length} novo(s) trazido(s). Confira e salve.`)
  }
  // Medições do planejamento físico (ClickUp, tipo Medição): cada etapa do cronograma se liga a uma delas.
  // Ordem de compra de cada terceirizado: o PO digita o número e a tela mostra o que o OPP já pagou nela (só leitura, lista do OPP atualizada a cada 2 horas)
  const [ocInfo, setOcInfo] = useState({})
  useEffect(() => {
    const pendentes = [...new Set((form.terceirizados || []).map(t => String(t.ordemCompra || '').trim()).filter(oc => oc && !(oc in ocInfo)))].slice(0, 20)
    if (!pendentes.length) return
    const espera = setTimeout(() => {
      pendentes.forEach(oc => api.get(`/terceirizados/oc/${encodeURIComponent(oc)}`).then(r => setOcInfo(p => ({ ...p, [oc]: r.data }))).catch(() => {}))
    }, 500)
    return () => clearTimeout(espera)
  }, [form.terceirizados]) // eslint-disable-line
  const [fisicoMed, setFisicoMed] = useState([])
  useEffect(() => {
    setFisicoMed([])
    if (!projetoId) return undefined
    let vivo = true
    api.get(`/fisico-financeiro/${encodeURIComponent(projetoId)}/medicoes-do-fisico`).then(r => { if (vivo) setFisicoMed(r.data?.tarefas || []) }).catch(() => {})
    return () => { vivo = false }
  }, [projetoId])
  // Traz para o cronograma as medições do físico que ainda não têm etapa (nome, data e tarefa; valor e % o Financeiro preenche).
  const trazerMedDoFisico = () => {
    // 1º liga as etapas que já existem à tarefa de mesmo nome; só o que sobrar vira etapa nova.
    const lig = ligarPorNome(form.medicoes, fisicoMed, 'etapa')
    const novas = lig.livres
    if (!lig.ligados && !novas.length) { toast('Todas as medições do físico já estão no cronograma.'); return }
    setForm(prev => ({ ...prev, medicoes: [...lig.itens, ...novas.map(t => ({ etapa: t.nome, percentual: '', valor: '', dataPrevisao: t.data || '', idTarefa: t.id }))] }))
    toast.success(`${lig.ligados} etapa(s) ligada(s) ao físico e ${novas.length} nova(s) trazida(s). Confira e salve.`)
  }
  const addRow = (key, obj) => setForm(prev => ({ ...prev, [key]: [...(prev[key] || []), obj] }))
  const delRow = (key, i) => setForm(prev => ({ ...prev, [key]: prev[key].filter((_, idx) => idx !== i) }))
  const editRow = (key, i, k2, v) => setForm(prev => {
    const arr = [...prev[key]]
    arr[i] = { ...arr[i], [k2]: v }
    return { ...prev, [key]: arr }
  })

  const salvarMedicao = (i) => {
    setForm(prev => {
      const arr = [...prev.medicoes]
      const m = { ...arr[i] }
      const vc = parseBR(prev.valorContrato)
      if (vc > 0) {
        const hasPerc = m.percentual && parseBR(m.percentual) > 0
        const hasVal = m.valor && parseBR(m.valor) > 0
        if (hasPerc && !hasVal) {
          m.valor = fmtN(parseBR(m.percentual) * vc / 100, 2).replace('.', ',')
        } else if (hasVal && !hasPerc) {
          m.percentual = fmtN(parseBR(m.valor) / vc * 100, 2).replace('.', ',')
        }
      }
      arr[i] = m
      return { ...prev, medicoes: arr }
    })
    setEditingMedicao(null)
  }

  const toggle = (k) => setSections(s => ({ ...s, [k]: !s[k] }))

  const par = calcPAR(form)
  const formBloqueado = planStatus === "Pendente Aprovação" || (planStatus === "Pendente Replanejamento" && !isDiretor)
  const margemOk = par.lucroPerc >= par.regras.margemMinima
  // tercOk: nenhum item individual pode ter custo > 25% do seu valor de referência (valorRef) — regra confirmada pelo Beto em 29/11/2026
  const itensTerc25 = (form.terceirizados || []).filter(t => {
    const custo = parseBR(t.custo)
    return passaDoLimitePercentual(custo, parseBR(t.valorRef))
  })
  // Soma dos terceirizados sobre o valor do contrato: 20% (onde não há valor de referência). Decisão do Beto, 29/11/2026.
  const tercSomaOk = !passaDoLimitePercentual(par.totalTerceiros, par.V, 20)
  const tercOk = itensTerc25.length === 0 && tercSomaOk
  const prodOk = par.custoProducaoPerc <= par.regras.tetoCustoProducao
  const despGeraisOk = par.percDespesasGerais <= par.regras.tetoDespesasGerais
  // Mesma conta do save (centavos de arredondamento fechados na ultima medicao),
  // arredondada a 2 casas: o selo "N etapas · X%" e o aviso "somam 100%" sempre
  // mostram o mesmo numero (antes um dizia 99,99% e o outro "100%").
  const somaMedicoes = Math.round(sincronizarMedicoes(form.medicoes, parseBR(form.valorContrato)).reduce((s, m) => s + parseBR(m.percentual), 0) * 100) / 100

  const projetoSelecionado = projetos.find(p => p.ID_Projeto === projetoId)

  const SETORES_PAR = ['Arquitetura', 'Saneamento', 'Infraestrutura', 'Administrativo']
  const clientesUnicos = useMemo(() => [...new Set(projetos.map(p => p.Cliente).filter(Boolean))].sort(), [projetos])
  const statusUnicos = useMemo(() => [...new Set(projetos.map(p => p.Status).filter(Boolean))].sort(), [projetos])
  const SETOR_PREFIX = { 'Arquitetura': 'ARQ', 'Saneamento': 'SAN', 'Infraestrutura': 'INF' }
  const projetosFiltrados = useMemo(() => {
    const seen = new Set()
    return projetos.filter(p => {
      if (seen.has(p.ID_Projeto)) return false
      seen.add(p.ID_Projeto)
      if (filtroSetor) {
        const prefix = SETOR_PREFIX[filtroSetor]
        if (prefix) {
          // filtra pelo prefixo do nome (ARQ-, SAN-, INF-) — mais confiável que o campo Setor
          if (!(p.Nome || '').toUpperCase().startsWith(prefix + '-')) return false
        } else {
          // Administrativo e outros: usa campo Setor
          if (!(p.Setor || '').toLowerCase().includes(filtroSetor.toLowerCase())) return false
        }
      }
      if (filtroCliente && !(p.Cliente || '').toLowerCase().includes(filtroCliente.toLowerCase())) return false
      if (filtroStatus) {
        const st = p.Status || ''
        // "Em Andamento" cobre também "Em Andamento (Atrasado)"
        if (filtroStatus === 'Em Andamento') { if (!st.startsWith('Em Andamento')) return false }
        else if (st !== filtroStatus) return false
      } else {
        // Sem filtro de status escolhido: esconde só os INATIVOS (Concluído/
        // Arquivado) por padrão. Pendência e Aguardando Faturamento continuam
        // visíveis — não são "inativos", são projetos que precisam de atenção.
        // Esse filtro já existia e funcionava, mas sumiu sem querer como efeito
        // colateral do commit d7e3162 (correção de outro bug de soma de valores).
        // Pendência do Beto/chefe, revisão de 02-06/10.
        const st = p.Status || ''
        if (st === 'Concluído' || st === 'Arquivado') return false
      }
      if (filtroBusca) {
        const b = filtroBusca.toLowerCase()
        if (!(p.Nome || '').toLowerCase().includes(b) && !(p.Cliente || '').toLowerCase().includes(b)) return false
      }
      if (filtroPlan === 'aprovado' && p.statusPlanejamento !== 'Aprovado') return false
      if (filtroPlan === 'sem_plan' && p.statusPlanejamento) return false
      return true
    })
  }, [projetos, filtroSetor, filtroCliente, filtroStatus, filtroBusca, filtroPlan])

  function validarCampos() {
    const v = form
    const faltando = []
    if (!v.nomeProjeto?.trim())          faltando.push("Nome do Projeto")
    if (!v.cliente?.trim())              faltando.push("Cliente")
    if (!v.setor?.trim())                faltando.push("Setor")
    if (!v.empresa?.trim())              faltando.push("Empresa")
    if (!v.tipologia?.trim())            faltando.push("Tipologia")
    if (!v.respPlanejamento?.trim())     faltando.push("Resp. Planejamento")
    if (!v.respAprovacao?.trim())        faltando.push("Resp. Aprovação")
    if (!v.nrContratoOS?.trim())         faltando.push("Nome do Centro de Custo")
    if (!parseBR(v.valorContrato))       faltando.push("Valor Total do Contrato")
    if (!v.dataEntregaContrato?.trim())  faltando.push("Data Entrega Contrato")
    if (!v.dataEntregaPlanejada?.trim()) faltando.push("Data Entrega Planejada")
    if (!(v.medicoes?.length > 0))       faltando.push("Pelo menos 1 Medição")
    if (v.medicoes?.length > 0) {
      // Confere ja com os centavos de arredondamento fechados (ver sincronizarMedicoes)
      const somaPerc = sincronizarMedicoes(v.medicoes, parseBR(v.valorContrato)).reduce((s, m) => s + parseBR(m.percentual), 0)
      if (Math.abs(somaPerc - 100) > 0.011) faltando.push(`Soma das medições deve ser 100% (atual: ${fmtN(somaPerc, 2)}%)`)
    }
    return faltando
  }

  async function salvar(status = "Rascunho", extras = {}) {
    if (!projetoId) return toast.error("Selecione um projeto")
    // Rascunho grava tudo o que está na tela, mesmo incompleto (antes a tela recusava e nada era gravado).
    // Os campos obrigatórios e a soma de 100% só travam o envio para aprovação.
    const faltandoEnvio = validarCampos()
    const faltando = status === "Rascunho" ? [] : faltandoEnvio
    if (faltando.length > 0) {
      toast.error(
        <div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Campos obrigatórios não preenchidos:</div>
          {faltando.map((c, i) => <div key={i}>• {c}</div>)}
        </div>,
        { duration: 6000 }
      )
      return
    }
    // Resincroniza valor/percentual de cada medição com o Valor do Contrato
    // ATUAL antes de validar e salvar. O campo "valor" de uma medição só é
    // recalculado quando a própria linha é editada (ver salvarMedicao) — se o
    // Valor do Contrato for ajustado DEPOIS de preencher as medições, os
    // valores de cada marco ficam desatualizados (presos no contrato antigo)
    // e passam a divergir da soma, mesmo com os percentuais somando 100%
    // certinho. Isso fazia quem planeja "corrigir" ajustando o Valor do
    // Contrato pra bater com a soma desatualizada, em vez do contrário.
    // Percentual é a referência (é o que soma 100% na validação acima);
    // valor é sempre recalculado a partir dele quando presente.
    const vcAtual = parseBR(form.valorContrato)
    const medicoesSincronizadas = sincronizarMedicoes(form.medicoes, vcAtual)
    if (medicoesSincronizadas.some((m, i) => m.valor !== form.medicoes[i]?.valor || m.percentual !== form.medicoes[i]?.percentual)) {
      setForm(prev => ({ ...prev, medicoes: medicoesSincronizadas }))
    }
    // Valida soma das medições vs valor do contrato (agora com os valores já
    // resincronizados — isso é mais uma rede de segurança do que uma
    // divergência esperada, já que percentual e valor acabaram de ser
    // recalculados um a partir do outro).
    if (status !== "Rascunho" && medicoesSincronizadas.length > 0) {
      const vc = vcAtual
      const somaMed = medicoesSincronizadas.reduce((s, m) => {
        const val = parseBR(m.valor)
        // se valor não definido, calcula pelo percentual
        return s + (val > 0 ? val : parseBR(m.percentual) * vc / 100)
      }, 0)
      // Linha de corte de 01/12/2026: tem de bater até o centavo (o servidor confere igual).
      const diff = Math.abs(Math.round(somaMed * 100) - Math.round(vc * 100)) / 100
      if (vc > 0 && diff > 0) {
        toast.error(
          <div>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>Soma das medições diverge do contrato</div>
            <div>Valor do Contrato: {fmt(vc)}</div>
            <div>Soma das Medições: {fmt(somaMed)}</div>
            <div style={{ marginTop: 4, fontSize: 12 }}>Corrija os valores antes de salvar.</div>
          </div>,
          { duration: 8000 }
        )
        return
      }
    }
    const proj = projetoSelecionado || {}
    setSaving(true)
    try {
      const payload = {
        ...form,
        medicoes: medicoesSincronizadas,
        ...extras,
        idProjeto: projetoId,
        status,
        nomeProjeto: form.nomeProjeto || proj.Nome     || "",
        cliente:     form.cliente     || proj.Cliente  || "",
        setor:       form.setor       || proj.Setor    || "",
        linkClickUp: form.linkClickUp || proj.Link_ClickUp || "",
      }
      const r = await api.post("/planejamento", payload)
      // Ao encaminhar para aprovação, cria baseline automaticamente
      if (status === "Pendente Aprovação") {
        const idPlano = r.data?.id || r.data?.ID || planId
        if (idPlano) {
          try { await api.post(`/planejamento/${idPlano}/baseline`) } catch {}
        }
      }
      // Relê do servidor e confere que o que voltou é o que foi salvo
      const lido = await carregar(projetoId)
      const nBR = (v) => Math.round(parseBR(v) * 100)
      const txt = (v) => String(v || '').trim()
      const diverge = []
      if (!lido) diverge.push('não consegui reler o plano gravado')
      else {
        for (const [k, rot] of [['nomeProjeto', 'Nome do Projeto'], ['cliente', 'Cliente'], ['setor', 'Setor'], ['empresa', 'Empresa'], ['tipologia', 'Tipologia'], ['respPlanejamento', 'Resp. Planejamento'], ['respAprovacao', 'Resp. Aprovação'], ['nrContratoOS', 'Nome do Centro de Custo'], ['dataEntregaContrato', 'Data Entrega Contrato'], ['dataEntregaPlanejada', 'Data Entrega Planejada']]) {
          if (txt(payload[k]) !== txt(lido[k])) diverge.push(rot)
        }
        if (nBR(payload.valorContrato) !== nBR(lido.valorContrato)) diverge.push('Valor do Contrato')
        for (const [k, rot] of [['medicoes', 'Medições'], ['terceirizados', 'Terceirizados'], ['equipe', 'Equipe'], ['despesas', 'Despesas'], ['despesasInternas', 'Despesas internas']]) {
          if ((payload[k] || []).length !== (lido[k] || []).length) diverge.push(rot)
        }
      }
      if (diverge.length) {
        toast.error(<div><div style={{ fontWeight: 700, marginBottom: 4 }}>Salvei, mas o que voltou do servidor é diferente do que estava na tela:</div>{diverge.map((c, i) => <div key={i}>• {c}</div>)}<div style={{ marginTop: 4, fontSize: 12 }}>Confira esses campos antes de sair.</div></div>, { duration: 10000 })
      } else {
        toast.success(status === "Rascunho" ? "Rascunho salvo! Conferi que os campos e o número de linhas de cada tabela voltaram iguais." : "Enviado para aprovação! Baseline criada.")
        if (status === "Rascunho" && faltandoEnvio.length > 0) toast(`Para enviar à aprovação ainda falta: ${faltandoEnvio.join('; ')}`, { duration: 9000 })
      }
    } catch (err) {
      toast.error(err.response?.data?.error || "Erro ao salvar")
    } finally { setSaving(false) }
  }

  async function carregarCentrosCusto(forcar = false) {
    if (centrosCusto.length > 0 && !forcar) return
    try {
      const r = await api.get('/opp/centros-custo')
      const lista = Array.isArray(r.data) ? r.data : []
      // Guarda o objeto completo {id, nome} — precisamos do id real do OPP
      // pra gravar o vínculo confirmado (ID_Centro_Custo_OPP), não só o nome.
      const itens = lista
        .map(c => ({ id: c.id, nome: (c.nome || '').toUpperCase() }))
        .filter(c => c.nome)
        .sort((a, b) => a.nome.localeCompare(b.nome))
      setCentrosCusto(itens)
    } catch { /* silencioso */ }
  }

  function onCcChange(val) {
    // Digitar à mão invalida qualquer vínculo confirmado anterior — só volta
    // a existir vínculo quando o usuário CLICA numa opção real da lista
    setForm(prev => ({ ...prev, nrContratoOS: val.toUpperCase(), idCentroCustoOpp: "" }))
    const q = val.toUpperCase().trim()
    if (q.length < 2) { setCcSugestoes([]); return }
    const sugs = centrosCusto.filter(c => c.nome.includes(q)).slice(0, 10)
    setCcSugestoes(sugs)
  }

  function selecionarCc(item) {
    // Escolhido da lista real do OPP — aqui sim o vínculo fica confirmado
    setForm(prev => ({ ...prev, nrContratoOS: item.nome, idCentroCustoOpp: String(item.id) }))
    setCcSugestoes([])
    setCcFocado(false)
  }

  async function importarDespesasOPP() {
    const cc = form.nrContratoOS?.trim()
    if (!cc) return toast.error("Preencha o campo 'Nome do Centro de Custo' antes de importar.")
    if (!projetoId) return toast.error("Selecione um projeto")
    try {
      toast.loading("Buscando despesas no OPP...", { id: "opp-cc-import" })
      const r = await api.get(`/planejamento/${projetoId}/despesas-opp?centroCusto=${encodeURIComponent(cc)}`, { timeout: 120000 })
      toast.dismiss("opp-cc-import")
      const { lancamentos, centroCustoEncontrado } = r.data
      if (!centroCustoEncontrado) return toast.error(`Centro de custo "${cc}" não encontrado no OPP.`)
      if (!lancamentos?.length) return toast("Nenhuma despesa encontrada para este centro de custo.")
      const idsAntigos = new Map((form.terceirizados || []).filter(t => t.idTarefa).map(t => [String(t.servico || '').trim().toLowerCase(), t.idTarefa]))
      const terceirizados = lancamentos.map(l => ({
        servico: l.descricao || l.fornecedor || "",
        ...(idsAntigos.get(String(l.descricao || l.fornecedor || '').trim().toLowerCase()) ? { idTarefa: idsAntigos.get(String(l.descricao || l.fornecedor || '').trim().toLowerCase()) } : {}),
        vinculo: "",
        valorRef: l.valor ? l.valor.toFixed(2).replace(".", ",") : "",
        custo: l.valor ? l.valor.toFixed(2).replace(".", ",") : "",
      }))
      setForm(prev => ({ ...prev, terceirizados }))
      setSections(s => ({ ...s, terceirizados: true }))
      toast.success(`${terceirizados.length} serviços terceirizados importados do OPP!`)
    } catch (err) {
      toast.dismiss("opp-cc-import")
      toast.error(err.response?.data?.error || err.message || "Erro ao importar do OPP")
    }
  }

  async function travarOPP() {
    if (!planId) return toast.error("Salve o planejamento primeiro")
    if (!form.nrContratoOS) return toast.error("Preencha o Nome do Centro de Custo antes de travar")
    if (!form.idCentroCustoOpp) return toast.error('O centro de custo ainda não tem ID do OPP. Espere o Financeiro criá-lo no OPP e o Par ligar (conferência das 06h30).')
    if (!window.confirm(`Travar vínculo OPP?\n\nO PAR vai buscar sempre pelo centro de custo:\n"${form.nrContratoOS}" (ID ${form.idCentroCustoOpp})\n\nEsse vínculo não poderá ser alterado depois.`)) return
    setTravandoOPP(true)
    try {
      const r = await api.post(`/planejamento/${projetoId}/travar`)
      toast.success(r.data.message || "Vínculo OPP travado!")
      setPlanTravado(true)
    } catch (err) {
      toast.error(err.response?.data?.error || "Erro ao travar vínculo")
    } finally { setTravandoOPP(false) }
  }

  // Diretoria: lê o nome do centro de custo no OPP pelo ID já ligado, para mostrar o botão só quando diverge. Falha do OPP = sem botão.
  useEffect(() => {
    setNomeNoOpp('')
    if (!isDiretor || !planId || !ccSalvoId || planStatus === 'Arquivado') return
    let vivo = true
    api.get('/opp/centros-custo').then(r => { if (vivo) setNomeNoOpp(nomeNoOppPorId(r.data, ccSalvoId)) }).catch(() => {})
    return () => { vivo = false }
  }, [isDiretor, planId, ccSalvoId, planStatus])

  const nomeDivergente = isDiretor && !!planId && !!ccSalvoId && nomeDivergeDoOpp(form.nrContratoOS, nomeNoOpp)

  async function sincronizarNomeComOpp() {
    if (!planId || !nomeDivergente) return
    if (!window.confirm(`Alinhar o nome do centro de custo ao OPP?\n\nNo Par: "${form.nrContratoOS}"\nNo OPP: "${nomeNoOpp}"\n\nO ID (${ccSalvoId}) não muda. Só o nome passa a ser o do OPP, e a troca fica no histórico e na auditoria.`)) return
    setSincronizandoNome(true)
    try {
      const r = await api.post(`/planejamento/${planId}/sincronizar-nome-centro-custo`)
      const nome = r.data?.nome || nomeNoOpp
      // Atualiza o campo e a "foto" do que está gravado juntos, para o aviso de alteração não salva não acender por causa disso.
      setForm(prev => ({ ...prev, nrContratoOS: nome }))
      try { if (fotoGravada.current) fotoGravada.current = JSON.stringify({ ...JSON.parse(fotoGravada.current), nrContratoOS: nome }) } catch { /* a foto só serve ao aviso */ }
      setNomeNoOpp(nome)
      toast.success(r.data?.message || 'Nome alinhado ao OPP.')
    } catch (err) {
      toast.error(err.response?.data?.error || 'Erro ao alinhar o nome com o OPP')
    } finally { setSincronizandoNome(false) }
  }

  async function confirmarEstorno() {
    if (!motivoEstorno.trim()) { toast.error("Informe o motivo do estorno."); return }
    setEstornando(true)
    try {
      await api.post(`/planejamento/${projetoId}/destravar`, { motivo: motivoEstorno })
      toast.success("Planejamento estornado. Pode editar e gerar nova baseline.")
      setPlanTravado(false)
      setShowEstornoModal(false)
      setMotivoEstorno("")
    } catch (err) {
      toast.error(err.response?.data?.error || "Erro ao estornar planejamento")
    } finally { setEstornando(false) }
  }

  async function travarBaseline() {
    if (!planId) return toast.error("Salve o planejamento primeiro")
    setLockingBaseline(true)
    try {
      const r = await api.post(`/planejamento/${planId}/baseline`)
      toast.success(r.data.message || "Baseline travado!")
      carregar(projetoId)
    } catch (err) {
      toast.error(err.response?.data?.error || "Erro ao travar baseline")
    } finally { setLockingBaseline(false) }
  }

  async function aprovar() {
    if (!planId) return toast.error("Nenhum planejamento encontrado")
    if (!window.confirm("Confirmar aprovação deste planejamento?")) return
    setApproving(true)
    try {
      await api.post(`/planejamento/${planId}/aprovar`, { acao: "aprovar" })
      toast.success("Planejamento aprovado!")
      carregar(projetoId)
    } catch (err) {
      toast.error(err.response?.data?.error || "Erro ao aprovar")
    } finally { setApproving(false) }
  }

  function exportarRelMed(lista, maxMed) {
    const hoje = new Date(); hoje.setHours(0,0,0,0)
    function statusMedExp(m, totalRecebido, acumulado) {
      if (!m) return ''
      const coberto = totalRecebido > 0 && acumulado <= totalRecebido + 0.5
      if (m.statusReal === 'Recebido' || coberto) return 'Recebido'
      if (m.dataPrevista && new Date(m.dataPrevista + 'T00:00:00') < hoje) return 'Atrasada'
      return 'Pendente'
    }

    const headerRow1 = ['Projeto', 'Setor', 'Valor Contrato (R$)', 'Total Recebido (R$)']
    const headerRow2 = ['', '', '', '']
    for (let i = 0; i < maxMed; i++) {
      headerRow1.push(`${i + 1}ª Medição`, '', '')
      headerRow2.push('Valor (R$)', 'Data Prevista', 'Status')
    }

    const rows = [headerRow1, headerRow2]
    lista.forEach(p => {
      let acumulado = 0
      const row = [p.nome, p.setor || '', p.valorContrato, p.totalRecebido]
      for (let i = 0; i < maxMed; i++) {
        const m = (p.cronograma || [])[i] || null
        if (m) acumulado += (m.valorPlan || 0)
        const st = statusMedExp(m, p.totalRecebido, acumulado)
        row.push(m ? (m.valorPlan || 0) : '', m?.dataPrevista ? new Date(m.dataPrevista + 'T00:00:00').toLocaleDateString('pt-BR') : '', st)
      }
      rows.push(row)
    })

    const ws = XLSX.utils.aoa_to_sheet(rows)
    // Mescla cabeçalhos das medições (3 cols cada)
    const merges = [{ s: { r: 0, c: 0 }, e: { r: 1, c: 0 } }, { s: { r: 0, c: 1 }, e: { r: 1, c: 1 } }, { s: { r: 0, c: 2 }, e: { r: 1, c: 2 } }, { s: { r: 0, c: 3 }, e: { r: 1, c: 3 } }]
    for (let i = 0; i < maxMed; i++) merges.push({ s: { r: 0, c: 4 + i * 3 }, e: { r: 0, c: 6 + i * 3 } })
    ws['!merges'] = merges

    // Larguras de coluna
    ws['!cols'] = [{ wch: 45 }, { wch: 14 }, { wch: 18 }, { wch: 18 }, ...Array(maxMed * 3).fill(null).flatMap(() => [{ wch: 14 }, { wch: 13 }, { wch: 10 }])]

    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Medições')
    XLSX.writeFile(wb, `Rel_Medicoes_${carimboEmissao().arquivo}.xlsx`)
  }

  function exportarRelMedPDF(lista, maxMed, setor, statusMedFn, badgeMed, fmtFn) {
    const hoje = new Date(); hoje.setHours(0,0,0,0)
    const agora = new Date().toLocaleString('pt-BR')
    const cabecalho = ['Projeto','Cliente','Setor','Vl. Contrato','Total Recebido',
      ...Array.from({length: maxMed}, (_,i) => [`${i+1}ª Med. Valor`,`${i+1}ª Med. Data`,`${i+1}ª Med. Status`]).flat()
    ]
    let totPendente=0, totAtrasada=0, totContratoPDF=0, totRecOPPPDF=0
    const linhas = lista.map(p => {
      totContratoPDF += p.valorContrato || 0
      totRecOPPPDF += p.totalRecebido || 0
      let acum=0
      const cols = [p.nome, p.cliente||'', p.setor||'', fmtFn(p.valorContrato), fmtFn(p.totalRecebido)]
      ;(Array.from({length: maxMed}, (_,i) => (p.cronograma||[])[i]||null)).forEach(m => {
        if (m) acum += (m.valorPlan||0)
        const st = statusMedFn(m, p.totalRecebido, acum)
        if(st==='Atrasada') totAtrasada+=(m?.valorPlan||0)
        else if(st==='Pendente') totPendente+=(m?.valorPlan||0)
        cols.push(m ? fmtFn(m.valorPlan) : '—')
        cols.push(m?.dataPrevista ? new Date(m.dataPrevista+'T00:00:00').toLocaleDateString('pt-BR') : '—')
        cols.push(st||'—')
      })
      return cols
    })
    const statusColor = {Recebido:'#2F7D4F',Atrasada:'#A4262C',Pendente:'#92400E'}
    const statusBg = {Recebido:'#E3F1E8',Atrasada:'#F8E5E6',Pendente:'#FEF9C3'}
    const thStyle = 'padding:6px 8px;font-size:10px;font-weight:700;color:#66667A;background:#F1EFF6;border:1px solid #E6E3EE;white-space:nowrap;'
    const tdStyle = 'padding:6px 8px;font-size:10px;border:1px solid #E6E3EE;white-space:nowrap;'
    const headerRow = `<tr>${cabecalho.map(h=>`<th style="${thStyle}">${esc(h)}</th>`).join('')}</tr>`
    const dataRows = linhas.map((cols,ri) => {
      const bg = ri%2===0?'#fff':'#F1EFF6'
      return `<tr style="background:${bg}">${cols.map((c,ci)=>{
        const isStatus = ci>=5 && (ci-5)%3===2
        const bc = isStatus && statusBg[c] ? `background:${statusBg[c]};color:${statusColor[c]};font-weight:700;border-radius:4px;padding:2px 6px;` : ''
        return `<td style="${tdStyle}">${isStatus&&bc?`<span style="${bc}">${esc(c)}</span>`:esc(c)}</td>`
      }).join('')}</tr>`
    }).join('')
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Rel. Medições ${carimboEmissao().titulo}</title>
    <style>*{-webkit-print-color-adjust:exact;print-color-adjust:exact}body{font-family:Arial,sans-serif;margin:20px}table{border-collapse:collapse}@media print{.noprint{display:none}}</style></head><body>
    <div style="margin-bottom:12px">
      <strong style="font-size:14px">Relatório de Medições — ${esc(setor==='Todos'?'Todos os Setores':setor)}</strong><br>
      <span style="font-size:11px;color:#66667A">Gerado em: ${agora} | ${lista.length} projetos aprovados</span>
    </div>
    <table>${headerRow}${dataRows}</table>
    <div style="margin-top:16px;font-size:11px">
      <div style="margin-bottom:6px;display:flex;gap:12px;flex-wrap:wrap">
        <span style="font-weight:700;color:#1E1B2B">Total Contratos: ${fmtFn(totContratoPDF)}</span>
        <span style="color:#2F7D4F;font-weight:700">Rec. OPP: ${fmtFn(totRecOPPPDF)}</span>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <span style="background:#E3F1E8;color:#2F7D4F;padding:4px 10px;border-radius:6px;font-weight:700">Recebido: ${fmtFn(totRecOPPPDF)}</span>
        <span style="background:#FEF9C3;color:#92400E;padding:4px 10px;border-radius:6px;font-weight:700">A Faturar: ${fmtFn(totPendente)}</span>
        <span style="background:#F8E5E6;color:#A4262C;padding:4px 10px;border-radius:6px;font-weight:700">Atrasada: ${fmtFn(totAtrasada)}</span>
        <span style="background:#F1EFF6;color:#4B3B74;padding:4px 10px;border-radius:6px;font-weight:700;border-left:2px solid #5B4B8A">Total Medições: ${fmtFn(totRecOPPPDF+totPendente+totAtrasada)}</span>
      </div>
    </div>
    <script>window.onload=()=>window.print()</script></body></html>`
    const w = window.open('','_blank')
    w.document.write(comEmissor(html))
    w.document.close()
  }

  async function abrirRelMed() {
    setShowRelMed(true)
    if (relMedData.length > 0) return
    setRelMedLoading(true)
    try {
      const res = await api.get('/baseline-real')
      const lista = res.data?.projetos || (Array.isArray(res.data) ? res.data : [])
      setRelMedData(lista)
    } catch { toast.error('Erro ao carregar rel. medições') }
    finally { setRelMedLoading(false) }
  }

  async function enviarSolicitacaoReplanejamento() {
    if (!planId) return toast.error("Nenhum planejamento encontrado")
    try {
      await api.post(`/planejamento/${planId}/aprovar`, { acao: "replanejamento", justificativa: modalReplan.justificativa })
      toast.success("Replanejamento liberado. Edite e encaminhe para aprovação quando terminar.")
      setModalReplan({ open: false, justificativa: "" })
      carregar(projetoId)
    } catch (err) {
      toast.error(err.response?.data?.error || "Erro ao iniciar replanejamento")
    }
  }

  async function aprovarReplanejamento() {
    if (!planId) return
    if (!window.confirm("Aprovar solicitação de replanejamento? O planejamento ficará liberado para edição.")) return
    try {
      await api.post(`/planejamento/${planId}/aprovar`, { acao: "aprovar_replanejamento" })
      toast.success("Replanejamento aprovado. Planejamento liberado para edição.")
      carregar(projetoId)
    } catch (err) {
      toast.error(err.response?.data?.error || "Erro ao aprovar replanejamento")
    }
  }

  async function rejeitarReplanejamento() {
    if (!planId) return
    const motivo = window.prompt("Motivo da rejeição (opcional):")
    if (motivo === null) return // cancelado
    try {
      await api.post(`/planejamento/${planId}/aprovar`, { acao: "rejeitar_replanejamento", comentario: motivo })
      toast.success("Replanejamento rejeitado. Planejamento restaurado ao estado anterior.")
      carregar(projetoId)
    } catch (err) {
      toast.error(err.response?.data?.error || "Erro ao rejeitar replanejamento")
    }
  }

  function solicitarReplanejamento() {
    if (!planId) return toast.error("Nenhum planejamento encontrado")
    setModalReplan({ open: true, justificativa: "" })
  }

  async function downloadExcel() {
    if (!projetoId) return
    try {
      const res = await api.get(`/relatorios/planejamento/${projetoId}/excel`, { responseType: "blob" })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement("a"); a.href = url; a.download = `Planejamento_${form.nomeProjeto || projetoId}_${carimboEmissao().arquivo}.xlsx`; a.click()
      URL.revokeObjectURL(url)
    } catch { toast.error("Erro ao gerar Excel") }
  }

  function gerarPDF() {
    if (!projetoId) return
    const par = calcPAR(form)
    const fV = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
    const fN = (v, d = 1) => Number(v || 0).toFixed(d)
    const fD = (s) => {
      if (!s) return "—"
      const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/)
      return m ? `${m[3]}/${m[2]}/${m[1]}` : s
    }
    const margemOk = par.lucroPerc >= par.regras.margemMinima
    const tercOk   = !passaDoLimitePercentual(par.totalTerceiros, par.V, 20)
    const prodOk   = par.custoProducaoPerc <= par.regras.tetoCustoProducao
    const despOk   = par.percDespesasGerais <= par.regras.tetoDespesasGerais

    const rowsHtml = (headers, rows, empty = "Nenhum item") => {
      if (!rows.length) return `<p style="color:#94A3B8;font-size:11px;padding:4px 0">${empty}</p>`
      return `<table>
        <thead><tr>${headers.map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead>
        <tbody>${rows.map((row, i) => `<tr class="${i % 2 === 0 ? "" : "alt"}">${row.map(c => `<td>${esc(c ?? "—")}</td>`).join("")}</tr>`).join("")}</tbody>
      </table>`
    }

    const medicoes   = form.medicoes || []
    const equipe     = form.equipe || []
    const terceiros  = form.terceirizados || []
    const despInt    = form.despesasInternas || []
    const despGerais = form.despesas || []

    const totalMed = medicoes.reduce((s, m) => s + pBR(m.valor), 0)
    const percMed  = medicoes.reduce((s, m) => s + pBR(m.percentual), 0)

    const kpi = (label, value, ok, sub = "") =>
      `<div class="kpi ${ok ? "ok" : "nok"}">
        <div class="kpi-label">${label}</div>
        <div class="kpi-val">${value}</div>
        ${sub ? `<div class="kpi-sub">${sub}</div>` : ""}
      </div>`

    const finRow = (label, value, destaque = false, colorVal = "") =>
      `<div class="fin-row${destaque ? " destaque" : ""}">
        <span class="label">${label}</span>
        <strong${colorVal ? ` style="color:${colorVal}"` : ""}>${value}</strong>
      </div>`

    const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Relatório PAR — ${esc(form.nomeProjeto || "")} ${carimboEmissao().titulo}</title>
<style>*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, sans-serif; font-size: 11px; color: #1E1B2B; padding: 24px; }
  .tag { font-size: 9px; font-weight: 700; color: #5B4B8A; text-transform: uppercase; letter-spacing: .1em; margin-bottom: 6px; }
  h1 { font-size: 18px; font-weight: 900; margin-bottom: 2px; }
  .sub { font-size: 11px; color: #66667A; margin-bottom: 20px; }
  h2 { font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: .06em; color: #66667A;
       margin: 20px 0 8px; border-bottom: 1.5px solid #BFBFBF; padding-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
  th { background: #F1EFF6; padding: 7px 10px; text-align: left; font-weight: 700; color: #66667A;
       font-size: 10px; text-transform: uppercase; border: 1px solid #BFBFBF; }
  td { padding: 7px 10px; border: 1px solid #E6E3EE; vertical-align: middle; }
  tr.alt td { background: #F1EFF6; }
  .kpis { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
  .kpi { border: 1.5px solid #BFBFBF; border-radius: 6px; padding: 8px 12px; min-width: 110px; flex: 1; }
  .kpi-label { font-size: 9px; font-weight: 700; color: #66667A; text-transform: uppercase; letter-spacing: .05em; margin-bottom: 3px; }
  .kpi-val { font-size: 15px; font-weight: 900; }
  .kpi-sub { font-size: 9px; font-weight: 600; margin-top: 2px; }
  .kpi.ok .kpi-val, .kpi.ok .kpi-sub { color: #2F7D4F; }
  .kpi.nok .kpi-val, .kpi.nok .kpi-sub { color: #A4262C; }
  .fin { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 14px; }
  .fin-row { display: flex; justify-content: space-between; padding: 5px 10px;
             background: #F1EFF6; border: 1px solid #E6E3EE; border-radius: 4px; }
  .fin-row.destaque { background: #E3F1E8; font-weight: 700; }
  .label { color: #66667A; }
  .obs { padding: 10px 14px; background: #FFFBEB; border: 1px solid #FDE68A;
         border-radius: 6px; font-size: 11px; color: #92400E; line-height: 1.6; margin-top: 4px; }
  .status { display: inline-block; padding: 2px 10px; border-radius: 20px; font-size: 10px; font-weight: 700; }
  .status-aprovado { background: #E3F1E8; color: #2F7D4F; }
  .status-pendente { background: #FEF3C7; color: #B45309; }
  .status-rascunho { background: #F1EFF6; color: #66667A; }
  .status-rejeitado{ background: #F8E5E6; color: #A4262C; }
  .footer { margin-top: 28px; padding-top: 10px; border-top: 1px solid #E6E3EE;
            font-size: 9px; color: #66667A; display: flex; justify-content: space-between; }
  @page { size: A4; margin: 12mm; }
  @media print { body { padding: 0; } }
</style>
</head>
<body>
  <div class="tag">Planejamento Financeiro — Sistema PAR · Jota Barros Projetos</div>
  <h1>${esc(form.nomeProjeto || projetoSelecionado?.Nome || "")}</h1>
  <div class="sub">
    ${form.cliente ? `Cliente: <strong>${esc(form.cliente)}</strong> &nbsp;·&nbsp; ` : ""}
    ${form.setor   ? `Setor: <strong>${esc(form.setor)}</strong> &nbsp;·&nbsp; ` : ""}
    ${form.tipologia ? `Tipologia: <strong>${esc(form.tipologia)}</strong> &nbsp;·&nbsp; ` : ""}
    Status: <span class="status status-${(planStatus || "rascunho").toLowerCase().replace(" ", "-").replace("ã","a").replace("ç","c")}">${planStatus || "Rascunho"}</span>
  </div>

  <h2>Indicadores PAR</h2>
  <div class="kpis">
    ${kpi("Valor do Contrato",  fV(par.V),              par.V > 0)}
    ${kpi("Receita Líquida",    fV(par.receitaLiquida), par.receitaLiquida > 0)}
    ${kpi("Lucro Estimado",     fV(par.lucro),          margemOk, `${fN(par.lucroPerc)}% (mín ${par.regras.margemMinima}%)`)}
    ${kpi("Terceirizados",      `${fN(par.percTerceiros)}%`, tercOk, "máx 20% do contrato")}
    ${kpi("Custo de Produção",  `${fN(par.custoProducaoPerc)}%`, prodOk, `máx ${par.regras.tetoCustoProducao}%`)}
    ${kpi(par.regras.despesasGeraisNoCustoDireto ? "Despesas Gerais" : "Reserva de Contingência",    `${fN(par.percDespesasGerais)}%`, despOk, `máx ${String(par.regras.tetoDespesasGerais).replace(".", ",")}%`)}
  </div>

  <h2>Resumo Financeiro</h2>
  <div class="fin">
    ${finRow("Valor Bruto", fV(par.V))}
    ${finRow(`Impostos (${fN(par.ip)}%)`, `- ${fV(par.impostos)}`)}
    ${finRow(`Taxa Adm. (${fN(par.ta)}%)`, `- ${fV(par.taxaAdm)}`)}
    ${finRow("Comissão (7,5%)", `- ${fV(par.comissao)}`)}
    ${finRow("Receita Líquida", fV(par.receitaLiquida), true)}
    ${finRow("Equipe Interna", `- ${fV(par.totalEquipe)}`)}
    ${finRow("Terceirizados", `- ${fV(par.totalTerceiros)}`)}
    ${finRow("Despesas Internas", `- ${fV(par.totalDespesasInternas)}`)}
    ${finRow(par.regras.despesasGeraisNoCustoDireto ? "Despesas Gerais" : "Reserva de Contingência (desp. gerais)", `- ${fV(par.totalDespesas)}`)}
    ${finRow("Lucro Estimado", fV(par.lucro), true, margemOk ? "#2F7D4F" : "#A4262C")}
  </div>

  <h2>Informações Gerais</h2>
  <table><tbody>
    ${[
      ["Empresa",               form.empresa],
      ["Responsável Planejamento", form.respPlanejamento],
      ["Responsável Aprovação", form.respAprovacao],
      ["Centro de Custo / O.S.", form.nrContratoOS],
      ["N° O.S. OPP",           form.nrOsOpp],
      ["Data Início O.S.",       fD(form.dataInicioOS)],
      ["Data O.S. Externa",      fD(form.dataOsExterna)],
      ["Entrega Contrato",       fD(form.dataEntregaContrato)],
      ["Entrega Planejada",      fD(form.dataEntregaPlanejada)],
    ].filter(([,v]) => v && v !== "—").map(([l,v]) =>
      `<tr><td style="width:40%;color:#66667A">${esc(l)}</td><td><strong>${esc(v)}</strong></td></tr>`
    ).join("")}
  </tbody></table>

  <h2>Cronograma de Medições (${medicoes.length} etapa${medicoes.length !== 1 ? "s" : ""})</h2>
  ${rowsHtml(
    ["Etapa / Descrição", "Valor (R$)", "%", "Status Físico", "Status Financeiro", "Previsão", "Realização"],
    medicoes.map(m => [
      m.etapa || "—",
      m.valor ? fV(pBR(m.valor)) : "—",
      m.percentual ? `${m.percentual}%` : "—",
      m.statusFisico || "—",
      m.statusFinanceiro || "—",
      fD(m.dataPrevisao),
      fD(m.dataRealizacao),
    ])
  )}
  ${medicoes.length > 0 ? `<p style="font-size:11px;font-weight:700;color:#2F7D4F;margin-top:4px">
    Total medições: ${fV(totalMed)} &nbsp;·&nbsp; Soma %: ${fN(percMed, 2)}%
  </p>` : ""}

  <h2>Equipe Interna (${equipe.length} membro${equipe.length !== 1 ? "s" : ""} · ${fV(par.totalEquipe)})</h2>
  ${rowsHtml(
    ["Colaborador", "Horas Est.", "R$/Hora", "Custo Estimado"],
    equipe.map(e => [
      e.colaborador || "—",
      `${pBR(e.horas)}h`,
      fV(pBR(e.mediaHora) || 36.4),
      fV(pBR(e.horas) * (pBR(e.mediaHora) || 36.4)),
    ])
  )}

  ${despInt.length > 0 ? `
  <h2>Despesas Internas (${despInt.length} · ${fV(par.totalDespesasInternas)})</h2>
  ${rowsHtml(
    ["Serviço", "Vínculo", "Ref. Contrato", "Custo"],
    despInt.map(t => [t.servico, t.vinculo, fV(pBR(t.valorRef)), fV(pBR(t.custo))])
  )}` : ""}

  <h2>Serviços Terceirizados (${terceiros.length} · ${fV(par.totalTerceiros)})</h2>
  ${rowsHtml(
    ["Serviço", "Vínculo", "Ref. Contrato", "Custo"],
    terceiros.map(t => [t.servico, t.vinculo, fV(pBR(t.valorRef)), fV(pBR(t.custo))])
  )}

  ${despGerais.length > 0 ? `
  <h2>${par.regras.despesasGeraisNoCustoDireto ? "Despesas Gerais" : "Reserva de Contingência"} (${despGerais.length} · ${fV(par.totalDespesas)})</h2>
  ${rowsHtml(
    ["Descrição", "Valor"],
    despGerais.map(d => [d.descricao, fV(pBR(d.valor))])
  )}` : ""}

  ${form.justificativa ? `
  <h2>Justificativa / Observações</h2>
  <div class="obs">${esc(form.justificativa)}</div>` : ""}

  <div class="footer">
    <span>Sistema PAR · Jota Barros Projetos</span>
    <span>Emitido em ${new Date().toLocaleString("pt-BR")}</span>
  </div>
</body>
</html>`

    const janela = window.open("", "_blank")
    janela.document.write(comEmissor(html))
    janela.document.close()
    janela.focus()
    setTimeout(() => janela.print(), 600)
  }

  // ── Status badge colors ───────────────────────────────────────────────────
  const statusCfg = {
    "Rascunho":            { bg: "#F8FAFC", color: "#64748B", border: "#E2E8F0" },
    "Pendente Aprovação":  { bg: "#FFFBEB", color: "#B45309", border: "#FDE68A" },
    "Aprovado":            { bg: "#DCFCE7", color: "#15803D", border: "#86EFAC" },
    "Rejeitado":           { bg: "#FEE2E2", color: "#DC2626", border: "#FECACA" },
  }
  const sc = statusCfg[planStatus] || statusCfg["Rascunho"]
  const fmtCur = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })

  return (
    <div style={{ paddingBottom: 60 }}>

      {/* ── Header ── */}
      {projetoId && (<div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 24, flexWrap: "wrap" }}>
        {projetoId && (
          <BotaoPar onClick={voltarParaLista} icone={<ArrowLeft size={15} />}>Voltar para a lista</BotaoPar>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <BadgeDollarSign size={20} color="#7C3AED" />
            <span style={{ fontWeight: 900, fontSize: 18, color: T.text1, textTransform: "uppercase", letterSpacing: "0.06em" }}>
              Planejamento Financeiro
            </span>
            {(form.nomeProjeto || projetoSelecionado?.Nome) && (
              <span style={{ fontSize: 12, fontWeight: 700, color: T.text2 }}>
                — {form.nomeProjeto || projetoSelecionado?.Nome}
              </span>
            )}
            {form.setor && (
              <span style={{ fontSize: 11, fontWeight: 700, color: "#7C3AED", background: "#EDE9FE", padding: "2px 8px", borderRadius: 6, textTransform: "uppercase" }}>
                {form.setor}
              </span>
            )}
          </div>
          <div style={{ fontSize: 11, color: sujo ? '#B45309' : T.text3, fontWeight: sujo ? 700 : 400, marginTop: 4 }}>
            {sujo ? 'Há alterações que ainda não foram salvas. ' : ''}Se voltar para a lista sem salvar o rascunho, o que foi preenchido pode ser perdido.
          </div>
        </div>

        {/* Action buttons */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button onClick={() => irPara("/relatorios-planejamento")}
            style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
            <FileSpreadsheet size={15} /> Relatórios
          </button>
          <button onClick={abrirRelMed}
            style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 14px", borderRadius: 8, border: "1.5px solid #5B4B8A", background: "#F1EFF6", color: "#4B3B74", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
            <TrendingUp size={15} /> REL. MED
          </button>
          {planStatus && (
            <span style={{ fontSize: 12, fontWeight: 700, padding: "6px 14px", borderRadius: 8, border: `1.5px solid ${sc.border}`, background: sc.bg, color: sc.color }}>
              {planStatus}
            </span>
          )}
          {/* Versões anteriores do baseline */}
          {historicoBaselines.map(b => (
            <button key={b.versao} onClick={() => setBaselineViewing(b)}
              style={{ display: "flex", alignItems: "center", gap: 4, padding: "6px 12px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.cardAlt, color: T.text2, fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
              <Lock size={11} /> {b.versaoLabel}
            </button>
          ))}

          {/* Baseline atual */}
          {baseline && (
            <button onClick={() => setBaselineViewing(baseline)}
              style={{ fontSize: 12, fontWeight: 700, padding: "6px 12px", borderRadius: 8, border: "1.5px solid #BBF7D0", background: "#F0FDF4", color: "#15803D", display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
              <Lock size={11} /> {baseline.versaoLabel} (atual)
            </button>
          )}

          {planId && (
            <button onClick={travarBaseline} disabled={lockingBaseline}
              style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
              <Lock size={14} /> {lockingBaseline ? "Travando..." : "Baseline"}
            </button>
          )}

          {/* PDF disponível quando há projeto selecionado */}
          {projetoId && (
            <button onClick={gerarPDF}
              style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
              <Printer size={14} /> PDF
            </button>
          )}

          {/* Excel só disponível após aprovação */}
          {planId && planStatus === "Aprovado" && (
            <button onClick={downloadExcel}
              style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
              <FileSpreadsheet size={14} /> Excel
            </button>
          )}

          {planId && planStatus === "Pendente Aprovação" && isDiretor && (
            <button onClick={aprovar} disabled={approving}
              style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 16px", borderRadius: 8, border: "1.5px solid #5B4B8A", background: "#5B4B8A", color: "#fff", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
              <ThumbsUp size={14} /> {approving ? "Aprovando..." : "Aprovar"}
            </button>
          )}
          {planId && planStatus === "Pendente Aprovação" && !isDiretor && (
            <span style={{ fontSize: 12, color: "#92400E", background: "#FEF3C7", padding: "6px 12px", borderRadius: 8, fontWeight: 600 }}>
              Aguardando aprovação da diretoria
            </span>
          )}
        </div>
      </div>)}

      {!projetoId && (
        <ListaPlanejamentos projetos={projetos} carregando={loadingProjetos} onAbrir={(id) => navigate(`/planejamento/${id}`)}
          onAtualizar={() => api.get("/projetos?incluirTodos=true").then(r => setProjetos(r.data?.projetos || r.data || [])).catch(() => [])}
          acoesExtras={<>
            <BotaoPar onClick={() => navigate("/relatorios-planejamento")} icone={<FileSpreadsheet size={15} />}>Relatórios</BotaoPar>
            <BotaoPar onClick={abrirRelMed} icone={<TrendingUp size={15} />}>REL. MED</BotaoPar>
          </>} />
      )}

      {loading && <div style={{ textAlign: "center", padding: 48, color: "#64748b" }}>Carregando planejamento...</div>}

      {projetoId && !loading && planErro && (
        <div style={{ marginTop: 16, padding: '16px 20px', borderRadius: 12, background: isDark ? '#1E293B' : '#F8FAFC', border: `1.5px solid ${isDark ? '#334155' : '#E2E8F0'}`, color: isDark ? '#E2E8F0' : '#334155', fontSize: 14 }}>
          {planErro === 'sem-permissao'
            ? <><b>Seu perfil não tem acesso ao planejamento financeiro.</b> Peça a um administrador para ajustar seu perfil no Par.</>
            : <><b>Não foi possível carregar o planejamento.</b> Tente de novo em instantes; se continuar, avise o suporte.</>}
        </div>
      )}

      {projetoId && !loading && !planErro && (<>

        {/* Banner: projeto sem planejamento financeiro salvo */}
        {!planId && (
          <div style={{ marginBottom: 16, padding: '12px 16px', borderRadius: 10, background: isDark ? '#1C1917' : '#FFFBEB', border: `1.5px solid ${isDark ? '#78350F' : '#FDE68A'}`, display: 'flex', gap: 10, alignItems: 'flex-start' }}>
            <AlertTriangle size={18} color="#B45309" style={{ flexShrink: 0, marginTop: 1 }} />
            <div>
              <div style={{ fontWeight: 700, fontSize: 13, color: isDark ? '#FCD34D' : '#92400E', marginBottom: 2 }}>Planejamento financeiro ainda não salvo</div>
              <div style={{ fontSize: 12, color: isDark ? '#D4A017' : '#78350F' }}>
                Este projeto não possui planejamento financeiro registrado. O valor do contrato exibido (se houver) vem do cadastro em <strong>Gestão de Projetos</strong>. Preencha os dados abaixo e salve para criar o planejamento.
              </div>
            </div>
          </div>
        )}

        {/* ── Tabs ── */}
        <div style={{ display: "flex", gap: 4, background: T.cardAlt, padding: 4, borderRadius: 12, marginBottom: 24, width: "fit-content" }}>
          {[
            { id: "planejamento", label: "Planejamento", icon: <BadgeDollarSign size={14} /> },
            { id: "real", label: "Plan vs Real", icon: <TrendingUp size={14} />, dot: comparativo?.temBaseline },
            { id: "despesas", label: "Despesas OPP", icon: <FileSpreadsheet size={14} />, dot: !!form.nrContratoOS },
          ].map(t => (
            <button key={t.id} onClick={() => setTab(t.id)}
              style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 18px", borderRadius: 9, border: "none", cursor: "pointer", fontWeight: 700, fontSize: 13, fontFamily: "inherit", transition: "all 0.15s",
                background: tab === t.id ? T.card : "transparent",
                color: tab === t.id ? "#7C3AED" : T.text2,
                boxShadow: tab === t.id ? "0 1px 4px rgba(0,0,0,0.12)" : "none",
              }}>
              {t.icon} {t.label}
              {t.dot && <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#22C55E", display: "inline-block" }} />}
            </button>
          ))}
        </div>

        {/* ══════════════════════════════════════════════════════════
            TAB: PLANEJAMENTO
        ══════════════════════════════════════════════════════════ */}
        {tab === "planejamento" && (<div className="space-y-4" style={{ position: 'relative' }}>
          {planStatus === "Rejeitado" && (
            <div style={{ background: "#FEF2F2", border: "1.5px solid #FECACA", borderRadius: 12, padding: "14px 20px", display: "flex", gap: 12, alignItems: "flex-start" }}>
              <XCircle size={20} color="#B91C1C" style={{ flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 800, fontSize: 14, color: "#DC2626", marginBottom: 4 }}>Planejamento Rejeitado</div>
                {planComentario ? (
                  <div style={{ fontSize: 13, color: "#7F1D1D" }}>
                    <strong>Motivo:</strong> {planComentario}
                  </div>
                ) : (
                  <div style={{ fontSize: 13, color: "#991B1B" }}>Nenhuma justificativa informada.</div>
                )}
                <div style={{ fontSize: 12, color: "#B91C1C", marginTop: 6 }}>Corrija o planejamento e reencaminhe para aprovação.</div>
              </div>
            </div>
          )}
          {planStatus === "Em Elaboração" && planJustificativaReplan && (
            <div style={{ background: "#F5F3FF", border: "1.5px solid #DDD6FE", borderRadius: 12, padding: "14px 20px", display: "flex", gap: 12, alignItems: "flex-start" }}>
              <RefreshCw size={18} color="#7C3AED" style={{ marginTop: 2, flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 800, fontSize: 14, color: "#7C3AED", marginBottom: 4 }}>Editando Replanejamento</div>
                <div style={{ fontSize: 13, color: "#4C1D95" }}>
                  <strong>Motivo:</strong> {planJustificativaReplan}
                </div>
                <div style={{ fontSize: 12, color: "#6D28D9", marginTop: 6 }}>Edite o que for preciso e clique em "Encaminhar para Aprovação" quando terminar.</div>
              </div>
            </div>
          )}
          {formBloqueado && (
            <div style={{ position: 'absolute', inset: 0, zIndex: 10, borderRadius: 12, background: isDark ? 'rgba(15,23,42,0.45)' : 'rgba(248,250,252,0.55)', backdropFilter: 'blur(1.5px)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 80 }}>
              <div style={{ background: isDark ? '#1E293B' : '#fff', border: `1.5px solid #FDE68A`, borderRadius: 12, padding: '18px 28px', textAlign: 'center', boxShadow: '0 4px 24px rgba(0,0,0,0.12)' }}>
                <div style={{ marginBottom: 6, display: "flex", justifyContent: "center" }}><Clock size={22} color="#92400E" /></div>
                <div style={{ fontWeight: 800, fontSize: 15, color: '#92400E' }}>
                  {planStatus === 'Pendente Replanejamento' ? 'Aguardando Aprovação de Replanejamento' : 'Aguardando Aprovação'}
                </div>
                <div style={{ fontSize: 12, color: isDark ? '#94A3B8' : '#64748B', marginTop: 4 }}>
                  {planStatus === 'Pendente Replanejamento' ? 'A diretoria precisa aprovar a solicitação de replanejamento.' : 'A diretoria precisa aprovar antes de liberar edição.'}
                </div>
                {(planStatus === 'Pendente Replanejamento' || planStatus === 'Pendente Aprovação') && planJustificativaReplan && (
                  <div style={{ marginTop: 10, padding: '8px 12px', borderRadius: 8, background: '#FEF9C3', border: '1px solid #FDE68A', fontSize: 12, color: '#78350F', textAlign: 'left' }}>
                    <strong>Motivo do replanejamento:</strong> {planJustificativaReplan}
                  </div>
                )}
                {planStatus === 'Pendente Replanejamento' && isDiretor && (
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 14 }}>
                    <button onClick={() => aprovarReplanejamento()} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '9px 18px', borderRadius: 8, border: '1.5px solid #16A34A', background: '#DCFCE7', color: '#15803D', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                      <CheckCircle size={15} /> Aprovar Replanejamento
                    </button>
                    <button onClick={() => rejeitarReplanejamento()} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '9px 18px', borderRadius: 8, border: '1.5px solid #DC2626', background: '#FEE2E2', color: '#DC2626', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                      Rejeitar
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* KPIs */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5,1fr)", gap: 10 }}>
            {[
              { label: "Valor do Contrato",   val: fmt(par.V),   color: T.text1, bg: T.cardAlt, border: T.border, sub: null },
              { label: "Custo Total",         val: fmt(par.custoTotalDisplay), color: T.text1, bg: T.cardAlt, border: T.border, sub: null },
              { label: "Lucro Estimado",      val: fmt(par.lucro), color: margemOk ? "#15803D" : "#DC2626", bg: margemOk ? "#F0FDF4" : "#FEF2F2", border: margemOk ? "#86EFAC" : "#FECACA", sub: `${fmtN(par.lucroPerc)}% · mín ${par.regras.margemMinima}%` },
              { label: "Custo de Produção",   val: fmt(par.totalEquipe + par.totalDespesasInternas + par.totalTerceiros + (par.regras.despesasGeraisNoCustoDireto ? par.totalDespesas : 0)), color: prodOk ? "#92400E" : "#DC2626", bg: prodOk ? "#FFFBEB" : "#FEF2F2", border: prodOk ? "#FDE68A" : "#FECACA", sub: `${fmtN(par.custoProducaoPerc)}% · máx ${par.regras.tetoCustoProducao}%` },
              { label: "Total Terceirizados", val: fmt(par.totalTerceiros), color: tercOk ? "#4B3B74" : "#DC2626", bg: tercOk ? "#F1EFF6" : "#FEF2F2", border: tercOk ? "#DCD7EA" : "#FECACA", sub: tercOk ? null : [itensTerc25.length ? `${itensTerc25.length} item(s) acima de 25% do ref.` : "", tercSomaOk ? "" : `soma em ${fmtN(par.percTerceiros)}% do contrato (máx 20%)`].filter(Boolean).join(" · ") },
            ].map(k => (
              <div key={k.label} style={{ background: k.bg, borderRadius: 12, padding: "14px 16px", border: `1.5px solid ${k.border}`, minWidth: 0 }}>
                <div style={{ fontSize: 10, fontWeight: 800, color: T.text3, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{k.label}</div>
                <div style={{ fontSize: 16, fontWeight: 900, color: k.color, lineHeight: 1.2, wordBreak: "break-word" }}>{k.val}</div>
                {k.sub && <div style={{ fontSize: 10, color: k.color, marginTop: 5, fontWeight: 700, opacity: 0.85 }}>{k.sub}</div>}
              </div>
            ))}
          </div>

          {tercSomaOk && par.percTerceiros >= 15 && (
            <div style={{ background: "#FFFBEB", border: "1.5px solid #FDE68A", borderRadius: 12, padding: "10px 16px", display: "flex", gap: 10, alignItems: "center" }}>
              <AlertTriangle size={16} color="#B45309" style={{ flexShrink: 0 }} />
              <div style={{ fontSize: 12.5, color: "#92400E" }}>Atenção: terceirizados em {fmtN(par.percTerceiros)}% do valor do contrato. O limite é 20%; acima disso é preciso justificar.</div>
            </div>
          )}
          {(!margemOk || !tercOk || !prodOk || !despGeraisOk) && (
            <div style={{ background: "#FEF2F2", border: "1.5px solid #FECACA", borderRadius: 12, padding: "14px 18px", display: "flex", gap: 10 }}>
              <AlertTriangle size={18} color="#DC2626" style={{ marginTop: 1, flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 700, color: "#DC2626", fontSize: 13 }}>Projeto fora da Metodologia PAR</div>
                <div style={{ fontSize: 12, color: "#991B1B", marginTop: 4, lineHeight: 1.6 }}>
                  {!margemOk && <div>• Margem ({fmtN(par.lucroPerc)}%) abaixo de {par.regras.margemMinima}%.</div>}
                  {itensTerc25.map((t, i) => {
                    const custo = parseBR(t.custo); const ref2 = parseBR(t.valorRef)
                    return <div key={i}>• Terceirizado "{t.servico || 'sem nome'}": custo {fmt(excessoSobreLimite(custo, ref2))} acima do limite de 25% do valor de referência.</div>
                  })}
                  {!tercSomaOk && <div>• Terceirizados ({fmtN(par.percTerceiros)}%) acima de 20% do valor do contrato.</div>}
                  {!prodOk && <div>• Custo de produção ({fmtN(par.custoProducaoPerc)}%) acima de {par.regras.tetoCustoProducao}%.</div>}
                  {!despGeraisOk && <div>• {par.regras.despesasGeraisNoCustoDireto ? 'Despesas Gerais' : 'Reserva de Contingência'} ({fmtN(par.percDespesasGerais)}%) acima de {String(par.regras.tetoDespesasGerais).replace('.', ',')}%.</div>}
                </div>
              </div>
            </div>
          )}

          {/* Seção 1: Informações Gerais */}
          <Section title="Informações Gerais" open={sections.geral} onToggle={() => toggle("geral")}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(200px,1fr))", gap: 14, marginTop: 16 }}>
              <Field label="Nome do Projeto"><input value={form.nomeProjeto} onChange={e => f("nomeProjeto", e.target.value)} style={INPUT} /></Field>
              <Field label="Cliente"><input value={form.cliente} onChange={e => f("cliente", e.target.value)} style={INPUT} /></Field>
              <Field label="Nome do Centro de Custo" style={{ gridColumn: "1 / -1" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", gap: 6 }}>
                    <div style={{ flex: 1, position: "relative" }}>
                      <input
                        value={form.nrContratoOS}
                        onChange={e => !ccBloqueado && onCcChange(e.target.value)}
                        onFocus={() => { setCcFocado(true); if (!ccBloqueado) carregarCentrosCusto() }}
                        onBlur={() => setTimeout(() => setCcFocado(false), 180)}
                        readOnly={ccBloqueado}
                        maxLength={45}
                        style={{ ...INPUT, width: "100%", background: ccBloqueado ? "#F0FDF4" : undefined, color: ccBloqueado ? "#15803D" : undefined, cursor: ccBloqueado ? "not-allowed" : undefined, paddingRight: 48, boxSizing: "border-box" }}
                        placeholder="Ex: ARQ CROATÁ HOSPITAL MUNICIPAL"
                        autoComplete="off"
                      />
                      {!ccBloqueado && (
                        <span style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", fontSize: 10, fontWeight: 700, color: (form.nrContratoOS || "").length >= 40 ? "#DC2626" : "#94A3B8" }}>
                          {(form.nrContratoOS || "").length}/45
                        </span>
                      )}
                      {/* Dropdown autocomplete */}
                      {ccFocado && ccSugestoes.length > 0 && (
                        <div style={{ position: "absolute", top: "100%", left: 0, right: 0, minWidth: 320, zIndex: 9999, background: "#fff", border: "2px solid #38BDF8", borderRadius: 10, boxShadow: "0 12px 32px rgba(0,0,0,0.18)", marginTop: 4, maxHeight: 280, overflowY: "auto" }}>
                          {ccSugestoes.map((s, i) => (
                            <div key={s.id ?? i} onMouseDown={() => selecionarCc(s)}
                              style={{ padding: "11px 16px", fontSize: 14, fontWeight: 500, color: "#0F172A", cursor: "pointer", borderBottom: i < ccSugestoes.length - 1 ? "1px solid #F1F5F9" : "none", lineHeight: 1.4 }}
                              onMouseEnter={e => e.currentTarget.style.background = "#F1EFF6"}
                              onMouseLeave={e => e.currentTarget.style.background = ""}>
                              {s.nome}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    {planTravado ? (
                      <button onClick={() => setShowEstornoModal(true)} title="Estornar planejamento aprovado para edição" style={{ padding: "9px 14px", borderRadius: 8, background: "#FEF3C7", border: "1.5px solid #FDE68A", color: "#B45309", fontSize: 13, fontWeight: 700, whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                        Estornar Planejamento
                      </button>
                    ) : planStatus === "Aprovado" && form.nrContratoOS ? (
                      <button onClick={travarOPP} disabled={travandoOPP} title="Trava o vínculo com o OPP. Após travar, o nome não pode ser alterado."
                        style={{ padding: "9px 12px", borderRadius: 8, border: "1.5px solid #FDE68A", background: "#FFFBEB", color: "#B45309", fontWeight: 700, fontSize: 12, cursor: "pointer", whiteSpace: "nowrap" }}>
                        {travandoOPP ? "Travando..." : "Travar OPP"}
                      </button>
                    ) : null}
                    {nomeDivergente && (
                      <button onClick={sincronizarNomeComOpp} disabled={sincronizandoNome} title={`O OPP chama este centro de custo de "${nomeNoOpp}". Troca só o nome no Par; o ID não muda. Só a Diretoria.`}
                        style={{ padding: "9px 12px", borderRadius: 8, border: "1.5px solid #FCA5A5", background: "#FEF2F2", color: "#B91C1C", fontWeight: 700, fontSize: 12, cursor: "pointer", whiteSpace: "nowrap" }}>
                        {sincronizandoNome ? "Alinhando..." : "Sincronizar nome com o OPP"}
                      </button>
                    )}
                  </div>
                  {nomeDivergente && (
                    <div style={{ fontSize: 11, color: "#B91C1C" }}>
                      Nome diferente do OPP. No OPP este centro de custo (ID {ccSalvoId}) se chama <strong>"{nomeNoOpp}"</strong>.
                    </div>
                  )}
                  {!planTravado && form.nrContratoOS && (() => {
                    // Vínculo confirmado = o usuário clicou numa opção real da
                    // lista do OPP (não só digitou um nome parecido)
                    const confirmado = !!form.idCentroCustoOpp
                    return (
                      <div style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: "8px 12px", borderRadius: 8, background: confirmado ? "#F0FDF4" : "#FFFBEB", border: `1px solid ${confirmado ? "#86EFAC" : "#FDE68A"}` }}>
                        <span style={{ lineHeight: 1, display: "inline-flex" }}>{confirmado ? <CheckCircle size={15} color="#15803D" /> : <Clock size={15} color="#B45309" />}</span>
                        <div style={{ flex: 1 }}>
                          <div style={{ fontSize: 12, fontWeight: 700, color: confirmado ? "#15803D" : "#B45309" }}>
                            {confirmado ? `Vínculo confirmado com o OPP (ID ${form.idCentroCustoOpp}). Depois de salvo, o nome não muda mais.` : "Ainda sem ligação com o OPP — pode aprovar com o nome padrão"}
                          </div>
                          {!confirmado && (
                            <div style={{ fontSize: 11, color: "#92400E", marginTop: 2 }}>
                              O Financeiro cria o centro de custo no OPP depois da aprovação, com o nome exato <strong>"{form.nrContratoOS}"</strong>. O Par liga sozinho (conferência das 06h30). Se o nome já existir no OPP, a lista abaixo ajuda a copiá-lo igual.
                            </div>
                          )}
                        </div>
                        <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                          <button onClick={() => { navigator.clipboard.writeText(form.nrContratoOS); toast.success("Nome copiado!") }}
                            style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #E2E8F0", background: "#fff", fontSize: 11, fontWeight: 700, color: "#475569", cursor: "pointer", whiteSpace: "nowrap" }}>
                            Copiar
                          </button>
                          <button onClick={() => carregarCentrosCusto(true)}
                            title="Recarregar lista do OPP"
                            style={{ padding: "4px 10px", borderRadius: 6, border: "1px solid #E2E8F0", background: "#fff", fontSize: 11, fontWeight: 700, color: "#475569", cursor: "pointer", whiteSpace: "nowrap" }}>
                            Atualizar
                          </button>
                        </div>
                      </div>
                    )
                  })()}
                  {!planTravado && !form.nrContratoOS && (
                    <p style={{ margin: 0, fontSize: 11, color: "#94A3B8", lineHeight: 1.4 }}>
                      Digite um nome para o centro de custo deste projeto. Padrão: <em>SIGLA CLIENTE DESCRIÇÃO</em> — ex: <em>ARQ CROATÁ HOSPITAL MUNICIPAL</em>. Limite: 45 caracteres.
                    </p>
                  )}
                </div>
              </Field>
              <Field label="O.S. OPP" style={{ gridColumn: "1 / -1" }}>
                <p style={{ margin: 0, fontSize: 12, color: "#64748B", lineHeight: 1.4 }}>
                  {form.nrOsOpp
                    ? <>O.S. {form.nrOsOpp} (ligada na tela Vincular O.S.). Não se digita aqui.</>
                    : <>Na aprovação, o Par liga a O.S. que os títulos do centro de custo já mostram no OPP; se não houver, cria uma. Para ligar à mão, use a tela Vincular O.S.</>}
                </p>
              </Field>
              <Field label="Empresa">
                <select value={form.empresa} onChange={e => f("empresa", e.target.value)} style={INPUT}>
                  <option value="">Selecione...</option>
                  <option value="Jota Barros">Jota Barros Projetos e Assessoria</option>
                  <option value="Arraia">Arraia Midas</option>
                </select>
              </Field>
              <Field label="Setor">
                <select value={form.setor} onChange={e => f("setor", e.target.value)} style={INPUT}>
                  <option value="">Selecione...</option>
                  {["Arquitetura","Engenharia","Saneamento","Infraestrutura","Contratos","Comercial"].map(s => <option key={s}>{s}</option>)}
                </select>
              </Field>
              <Field label="Tipologia">
                <select value={form.tipologia} onChange={e => f("tipologia", e.target.value)} style={INPUT}>
                  <option value="">Selecione...</option>
                  {form.setor === "Arquitetura" || form.setor === "Engenharia" ? [
                    "Projeto Arquitetônico de Edificação (Obra Nova)",
                    "Projeto Arquitetônico de Edificação (Reforma)",
                    "Projeto de Urbanização (Parques e Praças)",
                    "Projetos Complementares de Engenharia",
                    "Orçamento Completo (Consultoria)",
                    "Levantamento Topográfico",
                    "Estudo Geotécnico / Geologia",
                    "Institucional/Esportivo",
                  ].map(t => <option key={t}>{t}</option>)
                  : form.setor === "Saneamento" ? [
                    "SAS – Sistema de Abastecimento de Água",
                    "SES – Sistema de Esgotamento Sanitário",
                    "ETA – Estação de Tratamento de Água",
                    "Adutora de Água Bruta",
                    "Captação de Água Bruta",
                    "Orçamento Completo",
                  ].map(t => <option key={t}>{t}</option>)
                  : form.setor === "Infraestrutura" ? [
                    "PROJETO DE PAVIMENTAÇÃO VIÁRIA – ASFALTO (CBUQ/TSD)",
                    "PROJETO DE PAVIMENTAÇÃO VIÁRIA – INTERTRAVADO",
                    "PROJETO DE PAVIMENTAÇÃO VIÁRIA – PEDRAS",
                    "PROJETO DE VIAS URBANAS COM PASSEIOS",
                    "PROJETO DE RECUPERAÇÃO DE ESTRADAS VICINAIS",
                    "PROJETO DE MACRO/MICRODRENAGEM",
                    "PROJETO DE PASSAGEM MOLHADA",
                    "ELABORAÇÃO DE ESTUDOS/TOPOGRAFIA/GEOLOGIA",
                    "ELABORAÇÃO DE ORÇAMENTO DE OBRA",
                    "OUTROS",
                  ].map(t => <option key={t}>{t}</option>)
                  : form.tipologia ? <option value={form.tipologia}>{form.tipologia}</option> : null}
                </select>
              </Field>
              <Field label="Resp. Planejamento">
                <select value={form.respPlanejamento} onChange={e => f("respPlanejamento", e.target.value)} style={INPUT}>
                  <option value="">Selecione...</option>
                  {["Cássio Dutra","Arthur Othon","Eduardo Buzanelli"].map(n => <option key={n}>{n}</option>)}
                </select>
              </Field>
              <Field label="Resp. Aprovação">
                <select value={form.respAprovacao} onChange={e => f("respAprovacao", e.target.value)} style={INPUT}>
                  <option value="">Selecione...</option>
                  {["Roberto Brigido","Cláudio Barros","Paulo Barros"].map(n => <option key={n}>{n}</option>)}
                </select>
              </Field>
              <Field label="Link ClickUp">
                <input value={form.linkClickUp} onChange={e => f("linkClickUp", e.target.value)} style={INPUT} placeholder="https://app.clickup.com/36936702/v/li/..." />
              </Field>
            </div>
          </Section>

          {/* Seção 2: Parâmetros Financeiros */}
          <Section title="Parâmetros Financeiros" open={sections.financeiro} onToggle={() => toggle("financeiro")}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(200px,1fr))", gap: 14, marginTop: 16 }}>
              <Field label="Valor Total do Contrato (R$)"><input type="text" inputMode="decimal" value={form.valorContrato} onChange={e => f("valorContrato", e.target.value)} style={INPUT} placeholder="ex: 150.000,00" /></Field>
              <Field label="Impostos % (mín 16,33%)"><input type="text" inputMode="decimal" value={form.impostosPerc} onChange={e => f("impostosPerc", e.target.value)} style={INPUT} placeholder="16,33" /></Field>
              <Field label="Taxa Adm. % (mín 5%)"><input type="text" inputMode="decimal" value={form.taxaAdmPerc} onChange={e => f("taxaAdmPerc", e.target.value)} style={INPUT} placeholder="12,00" /></Field>
              <Field label="Comissão %"><input value="7,50 (fixo)" readOnly style={{ ...INPUT, background: "#F1F5F9", color: "#94A3B8", cursor: "not-allowed" }} /></Field>
              <Field label="Nº da O.S. Externa"><input type="text" value={form.dataInicioOS} onChange={e => f("dataInicioOS", e.target.value)} style={INPUT} placeholder="ex: 2026/0142" /></Field>
              <Field label="Data da O.S. Externa"><input type="date" value={form.dataOsExterna || ""} onChange={e => f("dataOsExterna", e.target.value)} style={INPUT} /></Field>
              <Field label="Data Entrega Contrato"><input type="date" value={form.dataEntregaContrato} onChange={e => f("dataEntregaContrato", e.target.value)} style={INPUT} /></Field>
              <Field label="Data Entrega Planejada"><input type="date" value={form.dataEntregaPlanejada} onChange={e => f("dataEntregaPlanejada", e.target.value)} style={INPUT} /></Field>
            </div>
            {parseFloat(form.valorContrato) > 0 && (
              <div style={{ marginTop: 18, background: "#F8FAFC", borderRadius: 10, padding: "14px 18px", border: "1px solid #E2E8F0" }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: "#64748B", marginBottom: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>Resumo Financeiro</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(180px,1fr))", gap: 8, fontSize: 12 }}>
                  {[
                    ["Valor Bruto", fmt(par.V)],
                    [`(-) Impostos (${fmtN(par.ip)}%)`, fmt(par.impostos)],
                    [`(-) Taxa Adm. (${fmtN(par.ta)}%)`, fmt(par.taxaAdm)],
                    [`(-) Comissão (7,5%)`, fmt(par.comissao)],
                    ["= Receita Líquida", fmt(par.receitaLiquida)],
                    ["(-) Terceirizados", fmt(par.totalTerceiros)],
                    ["(-) Equipe Interna", fmt(par.totalEquipe)],
                    ["(-) Despesas Internas", fmt(par.totalDespesasInternas)],
                    [par.regras.despesasGeraisNoCustoDireto ? "(-) Despesas Gerais" : "(-) Reserva de Contingência (desp. gerais)", fmt(par.totalDespesas)],
                    ["= Lucro Estimado", fmt(par.lucro)],
                  ].map(([l, v]) => (
                    <div key={l} style={{ display: "flex", justifyContent: "space-between", gap: 8, padding: "4px 0", borderBottom: "1px solid #F1F5F9" }}>
                      <span style={{ color: "#64748B" }}>{l}</span>
                      <span style={{ fontWeight: 700, color: l.startsWith("=") ? (margemOk ? "#15803D" : "#DC2626") : "#0F172A" }}>{v}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Section>

          {/* Seção 3: Medições */}
          <Section title="Cronograma de Medições" open={sections.medicoes} onToggle={() => toggle("medicoes")} badge={`${form.medicoes.length} etapas · ${fmtN(somaMedicoes, 2).replace('.', ',')}%`}>
            <div style={{ marginTop: 16 }}>
              {somaMedicoes > 0 && (
                <div style={{ marginBottom: 10, fontSize: 12, fontWeight: 700, color: somaMedicoes === 100 ? "#15803D" : "#DC2626" }}>
                  {somaMedicoes === 100 ? "Medições somam 100%" : `Atenção: medições somam ${fmtN(somaMedicoes, 2).replace('.', ',')}% (necessário 100% para aprovação)`}
                </div>
              )}
              {(form.medicoes || []).map((m, i) => {
                const isEditing = editingMedicao === i
                const CELL = { ...INPUT, background: "#F1F5F9", color: "#475569", cursor: "default" }
                return (
                <div key={i} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1fr auto", gap: 8, marginBottom: 8, alignItems: "end" }}>
                  <Field label={i === 0 ? "Etapa / Descrição" : ""}>
                    {isEditing
                      ? <input value={m.etapa || ""} onChange={e => editRow("medicoes", i, "etapa", e.target.value)} style={INPUT} placeholder="ex: Medição 1 - Levantamento" autoFocus />
                      : <div style={CELL}>{m.etapa || <span style={{ color: "#CBD5E1" }}>—</span>}</div>}
                    {isEditing && fisicoMed.length > 0 && (
                      <select value={m.idTarefa || ""} onChange={e => editRow("medicoes", i, "idTarefa", e.target.value)} style={{ ...INPUT, marginTop: 4, fontSize: 12 }} title="Tarefa de Medição do planejamento físico (ClickUp)">
                        <option value="">Tarefa no físico: nenhuma</option>
                        {ordenarTarefas(fisicoMed).map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}
                        {m.idTarefa && !fisicoMed.some(f => f.id === m.idTarefa) && <option value={m.idTarefa}>Tarefa que saiu do físico ({m.idTarefa})</option>}
                      </select>
                    )}
                  </Field>
                  <Field label={i === 0 ? "Valor (R$)" : ""}>
                    {isEditing
                      ? <input type="text" inputMode="decimal" value={m.valor || ""} onChange={e => {
                          const novoValor = e.target.value
                          const vc = parseBR(form.valorContrato)
                          const vNum = parseBR(novoValor)
                          const percAuto = vc > 0 && vNum > 0 ? (vNum / vc * 100).toFixed(2).replace('.', ',') : m.percentual
                          setForm(prev => {
                            const updated = [...prev.medicoes]
                            updated[i] = { ...updated[i], valor: novoValor, percentual: percAuto, ajusteArredondamento: '' }
                            return { ...prev, medicoes: updated }
                          })
                        }} onBlur={e => { const v = parseBR(e.target.value); if (v > 0) { const fmt2 = v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.'); setForm(prev => { const updated = [...prev.medicoes]; updated[i] = { ...updated[i], valor: fmt2 }; return { ...prev, medicoes: updated } }) } }} style={INPUT} placeholder="ex: 1.500,00" />
                      : <div style={CELL}>{m.valor ? fmt(parseBR(m.valor)) : <span style={{ color: "#CBD5E1" }}>—</span>}
                          {parseBR(m.ajusteArredondamento) !== 0 && (
                            <div title="Os percentuais não somavam exatamente 100%; a diferença de arredondamento foi colocada na última medição para a soma bater com o contrato." style={{ fontSize: 10, fontWeight: 700, color: "#B45309", marginTop: 2 }}>
                              ajustada em {parseBR(m.ajusteArredondamento) > 0 ? "+" : "−"}{fmt(Math.abs(parseBR(m.ajusteArredondamento)))} por arredondamento
                            </div>
                          )}</div>}
                  </Field>
                  <Field label={i === 0 ? "%" : ""}>
                    {isEditing
                      ? <input type="text" inputMode="decimal" value={m.percentual || ""} onChange={e => {
                          const novoPerc = e.target.value
                          const vc = parseBR(form.valorContrato)
                          const pNum = parseBR(novoPerc)
                          const valorAuto = vc > 0 && pNum > 0 ? (vc * pNum / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.') : m.valor
                          setForm(prev => {
                            const updated = [...prev.medicoes]
                            updated[i] = { ...updated[i], percentual: novoPerc, valor: valorAuto, ajusteArredondamento: '' }
                            return { ...prev, medicoes: updated }
                          })
                        }} style={{ ...INPUT, background: '#F0FDF4', color: '#15803D' }} placeholder="ex: 50" />
                      : <div style={CELL}>{m.percentual ? `${m.percentual}%` : <span style={{ color: "#CBD5E1" }}>—</span>}</div>}
                  </Field>
                  <Field label={i === 0 ? "Data Prevista" : ""}>
                    {isEditing
                      ? <input type="date" value={m.dataPrevisao || ""} onChange={e => editRow("medicoes", i, "dataPrevisao", e.target.value)} style={INPUT} />
                      : <div style={CELL}>{m.dataPrevisao ? m.dataPrevisao.split('-').reverse().join('/') : <span style={{ color: "#CBD5E1" }}>—</span>}</div>}
                  </Field>
                  <div style={{ display: "flex", gap: 4, alignSelf: "end" }}>
                    {isEditing ? (<>
                      <button onClick={() => salvarMedicao(i)} style={{ padding: "9px 12px", borderRadius: 8, border: "1px solid #BBF7D0", background: "#F0FDF4", color: "#15803D", cursor: "pointer", fontWeight: 700, fontSize: 12 }}>Salvar</button>
                      <button onClick={() => setEditingMedicao(null)} style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid #E2E8F0", background: "#F8FAFC", color: "#64748B", cursor: "pointer", fontSize: 12 }}>×</button>
                    </>) : (<>
                      <button onClick={() => setEditingMedicao(i)} style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid #DCD7EA", background: "#F1EFF6", color: "#5B4B8A", cursor: "pointer", fontSize: 12 }}>Editar</button>
                      <button onClick={() => delRow("medicoes", i)} style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid #FECACA", background: "#FEF2F2", color: "#DC2626", cursor: "pointer" }}><Trash2 size={14} /></button>
                    </>)}
                  </div>
                </div>
              )})}
              <button onClick={() => { addRow("medicoes", { etapa: "", percentual: "", valor: "", dataPrevisao: "" }); setEditingMedicao(form.medicoes.length) }} style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 16px", borderRadius: 8, border: "1.5px dashed #C7D2FE", background: "#EEF2FF", color: "#4338CA", fontWeight: 700, fontSize: 13, cursor: "pointer", marginTop: 4 }}>
                <Plus size={14} /> Adicionar Etapa
              </button>
              {fisicoMed.length > 0 && (
                <button onClick={trazerMedDoFisico} style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 16px", borderRadius: 8, border: "1.5px solid #5B4B8A", background: "#F1EFF6", color: "#2A1C47", fontWeight: 700, fontSize: 13, cursor: "pointer", marginTop: 8 }}>
                  Trazer medições do físico ({fisicoMed.length})
                </button>
              )}
            </div>
          </Section>

          {/* Seção 4: Terceirizados */}
          <Section title="Serviços Terceirizados" open={sections.terceirizados} onToggle={() => toggle("terceirizados")} badge={`${form.terceirizados.length} · ${fmt(par.totalTerceiros)}`}>
            <div style={{ marginTop: 16 }}>
              {(form.terceirizados || []).map((t, i) => {
                const vc = parseBR(form.valorContrato)
                const vRef = parseBR(t.valorRef)
                const vCusto = parseBR(t.custo)
                const percRef = vc > 0 ? ((vRef / vc) * 100).toFixed(1) : "—"
                const percImpacto = vc > 0 ? ((vCusto / vc) * 100).toFixed(1) : "—"
                const percCustoSobreRef = vRef > 0 ? ((vCusto / vRef) * 100).toFixed(2) : "—"
                const emEdicao = editingTerc === i
                const TRAVA = emEdicao ? {} : { background: "#F1F5F9", color: "#475569", cursor: "default" }
                return (
                <div key={i} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1fr 0.7fr 0.7fr 0.7fr auto", gap: 8, marginBottom: 8, alignItems: "end" }}>
                  <Field label={i === 0 ? "Serviço / Descrição" : ""}><input disabled={!emEdicao} value={t.servico || ""} onChange={e => editRow("terceirizados", i, "servico", e.target.value)} style={{ ...INPUT, ...TRAVA }} placeholder="ex: Sondagem SPT" />
                    {fisicoTerc.length > 0 && (
                      <select disabled={!emEdicao} value={t.idTarefa || ""} onChange={e => editRow("terceirizados", i, "idTarefa", e.target.value)} style={{ ...INPUT, ...TRAVA, marginTop: 4, fontSize: 11.5 }} title="Tarefa de Terceirização no planejamento físico (ClickUp)">
                        <option value="">Tarefa no físico: sem vínculo</option>
                        {ordenarTarefas(fisicoTerc).map(f => <option key={f.id} value={f.id}>{f.nome}</option>)}
                        {t.idTarefa && !fisicoTerc.some(f => f.id === t.idTarefa) && <option value={t.idTarefa}>Tarefa que saiu do físico ({t.idTarefa})</option>}
                      </select>
                    )}
                    <input disabled={!emEdicao} value={t.ordemCompra || ""} onChange={e => editRow("terceirizados", i, "ordemCompra", e.target.value.trim())} style={{ ...INPUT, ...TRAVA, marginTop: 4, fontSize: 11.5 }} placeholder="Ordem de compra no OPP (número)" title="Número da ordem de compra deste serviço no OPP. A tela mostra quanto já foi pago nela." />
                    {(() => {
                      const o = t.ordemCompra ? ocInfo[String(t.ordemCompra).trim()] : null
                      if (!o) return null
                      return <div style={{ fontSize: 11, marginTop: 3, color: o.encontrada ? "#475569" : "#B45309" }}>
                        {o.semAcesso ? `OC ${o.oc}: o pago só aparece depois que o plano é aprovado.` : o.encontrada ? `OC ${o.oc}: pago ${fmt(o.pago)} de ${fmt(o.total)} (a pagar ${fmt(o.aPagar)})${o.situacao ? ` · ${o.situacao}` : ""}${o.fornecedor ? ` · ${o.fornecedor}` : ""} · confira no OPP, o pago só casa em parte das ordens` : `OC ${o.oc} não encontrada no OPP (a lista é atualizada a cada 2 horas)`}
                      </div>
                    })()}
                  </Field>
                  <Field label={i === 0 ? "Vínculo (medição)" : ""}>
                    <select disabled={!emEdicao} value={t.vinculo || ""} onChange={e => editRow("terceirizados", i, "vinculo", e.target.value)} style={{ ...INPUT, ...TRAVA }}>
                      <option value="">Selecione a medição...</option>
                      {(form.medicoes || []).filter(m => m.etapa).map((m, mi) => (
                        <option key={mi} value={m.etapa}>{m.etapa}{m.percentual ? ` (${m.percentual}%)` : ''}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label={i === 0 ? "Ref. Contrato (R$)" : ""}><input disabled={!emEdicao} type="text" inputMode="decimal" value={t.valorRef || ""} onChange={e => editRow("terceirizados", i, "valorRef", e.target.value)} onBlur={e => { const v = parseBR(e.target.value); if (v > 0) editRow("terceirizados", i, "valorRef", v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')) }} style={{ ...INPUT, ...TRAVA }} placeholder="ex: 5.000,00" /></Field>
                  <Field label={i === 0 ? "Custo (R$)" : ""}><input disabled={!emEdicao} type="text" inputMode="decimal" value={t.custo || ""} onChange={e => editRow("terceirizados", i, "custo", e.target.value)} onBlur={e => { const v = parseBR(e.target.value); if (v > 0) editRow("terceirizados", i, "custo", v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')) }} style={{ ...INPUT, ...TRAVA }} placeholder="ex: 4.500,00" /></Field>
                  <Field label={i === 0 ? "% Ref." : ""}>
                    <div style={{ ...INPUT, background: "#F8FAFC", color: "#475569", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600, fontSize: 13 }}>{percRef !== "—" ? `${percRef}%` : "—"}</div>
                  </Field>
                  <Field label={i === 0 ? "% Impacto" : ""}>
                    <div style={{ ...INPUT, background: "#FFF7ED", color: "#C2410C", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600, fontSize: 13 }}>{percImpacto !== "—" ? `${percImpacto}%` : "—"}</div>
                  </Field>
                  <Field label={i === 0 ? "% Custo/Ref." : ""}>
                    {(() => {
                      const val = percCustoSobreRef !== "—" ? parseFloat(percCustoSobreRef) : null
                      // Flag vermelho somente quando custo > 25% do valor de referência do item
                      const over = passaDoLimitePercentual(vCusto, vRef)
                      return (
                        <div title={over ? "Custo acima de 25% do valor de referência do item — não aceito pela metodologia PAR" : undefined}
                          style={{ ...INPUT, background: over ? "#FEF2F2" : "#F0FDF4", color: over ? "#DC2626" : "#15803D", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 13, border: over ? "1.5px solid #FECACA" : undefined }}>
                          {val !== null ? `${percCustoSobreRef}%${over ? " (acima do limite)" : ""}` : "—"}
                        </div>
                      )
                    })()}
                  </Field>
                  <div style={{ display: "flex", gap: 4, alignSelf: "end" }}>
                    {emEdicao ? (<>
                      <button onClick={() => setEditingTerc(null)} style={{ padding: "9px 12px", borderRadius: 8, border: "1px solid #BBF7D0", background: "#F0FDF4", color: "#15803D", cursor: "pointer", fontWeight: 700, fontSize: 12 }}>Salvar</button>
                      <button onClick={() => setEditingTerc(null)} style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid #E2E8F0", background: "#F8FAFC", color: "#64748B", cursor: "pointer", fontSize: 12 }}>×</button>
                    </>) : (<>
                      <button onClick={() => setEditingTerc(i)} style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid #DCD7EA", background: "#F1EFF6", color: "#5B4B8A", cursor: "pointer", fontSize: 12 }}>Editar</button>
                      <button onClick={() => { delRow("terceirizados", i); setEditingTerc(null) }} style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid #FECACA", background: "#FEF2F2", color: "#DC2626", cursor: "pointer" }}><Trash2 size={14} /></button>
                    </>)}
                  </div>
                </div>
              )})}
              {form.terceirizados.length > 0 && (
                <div style={{ display: "flex", gap: 24, padding: "8px 12px", background: "#F8FAFC", borderRadius: 8, border: "1px solid #E2E8F0", marginBottom: 8, fontSize: 12, fontWeight: 700, color: "#475569" }}>
                  <span>Total Custo: <span style={{ color: "#0F172A" }}>{fmt(par.totalTerceiros)}</span></span>
                </div>
              )}
              {fisicoTerc.length > 0 && (
                <button onClick={trazerTercDoFisico} style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 16px", borderRadius: 8, border: "1.5px solid #5B4B8A", background: "#F1EFF6", color: "#2A1C47", fontWeight: 700, fontSize: 13, cursor: "pointer", marginBottom: 8 }}>
                  Trazer terceirizações do físico ({fisicoTerc.length})
                </button>
              )}
              <button onClick={() => { addRow("terceirizados", { servico: "", vinculo: "", valorRef: "", custo: "" }); setEditingTerc(form.terceirizados.length) }} style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 16px", borderRadius: 8, border: "1.5px dashed #FDE68A", background: "#FFFBEB", color: "#B45309", fontWeight: 700, fontSize: 13, cursor: "pointer", marginTop: 4 }}>
                <Plus size={14} /> Adicionar Terceirizado
              </button>
            </div>
          </Section>

          {/* Seção 5: Equipe */}
          <Section title="Equipe e Despesas Internas" open={sections.equipe} onToggle={() => toggle("equipe")} badge={`${form.equipe.length} · ${fmt(par.totalEquipe)}`}>
            <div style={{ marginTop: 16 }}>
              <div style={{ fontWeight: 800, fontSize: 13, color: "#0F172A", marginBottom: 12 }}>
                Equipe <span style={{ fontSize: 11, fontWeight: 600, color: "#94A3B8", marginLeft: 6 }}>{form.equipe.length} · {fmt(par.totalEquipe)}</span>
              </div>
              {(form.equipe || []).map((e, i) => (
                <div key={i} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr auto", gap: 8, marginBottom: 8, alignItems: "end" }}>
                  <Field label={i === 0 ? "Colaborador" : ""}><input value={e.colaborador || ""} onChange={ev => editRow("equipe", i, "colaborador", ev.target.value)} style={INPUT} placeholder="Nome ou cargo" /></Field>
                  <Field label={i === 0 ? "Horas Estimadas" : ""}><input type="text" inputMode="decimal" value={e.horas || ""} onChange={ev => editRow("equipe", i, "horas", ev.target.value)} style={INPUT} placeholder="ex: 40" /></Field>
                  <Field label={i === 0 ? "R$/hora (padrão 36,40)" : ""}><input type="text" inputMode="decimal" value={e.mediaHora || ""} onChange={ev => editRow("equipe", i, "mediaHora", ev.target.value)} style={INPUT} placeholder="36,40" /></Field>
                  <button onClick={() => delRow("equipe", i)} style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid #FECACA", background: "#FEF2F2", color: "#DC2626", cursor: "pointer", alignSelf: "end" }}><Trash2 size={14} /></button>
                </div>
              ))}
              <button onClick={() => addRow("equipe", { colaborador: "", horas: "", mediaHora: "" })} style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 16px", borderRadius: 8, border: "1.5px dashed #BBF7D0", background: "#F0FDF4", color: "#15803D", fontWeight: 700, fontSize: 13, cursor: "pointer", marginTop: 4 }}>
                <Plus size={14} /> Adicionar Membro
              </button>

              {/* ── Despesas Internas ── */}
              <div style={{ marginTop: 20, borderTop: "1.5px solid #F1F5F9", paddingTop: 16 }}>
                <div style={{ fontWeight: 800, fontSize: 13, color: "#0F172A", marginBottom: 12 }}>
                  Despesas Internas <span style={{ fontSize: 11, fontWeight: 600, color: "#94A3B8", marginLeft: 6 }}>{form.despesasInternas.length} · {fmt(par.totalDespesasInternas)}</span>
                </div>
                {(form.despesasInternas || []).map((t, i) => {
                  const vc = parseBR(form.valorContrato)
                  const vRef = parseBR(t.valorRef)
                  const vCusto = parseBR(t.custo)
                  const percRef = vc > 0 ? ((vRef / vc) * 100).toFixed(1) : "—"
                  const percImpacto = vc > 0 ? ((vCusto / vc) * 100).toFixed(1) : "—"
                  const percCustoSobreRef = vRef > 0 ? ((vCusto / vRef) * 100).toFixed(2) : "—"
                  return (
                    <div key={i} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1fr 0.7fr 0.7fr 0.7fr auto", gap: 8, marginBottom: 8, alignItems: "end" }}>
                      <Field label={i === 0 ? "Serviço / Descrição" : ""}><input value={t.servico || ""} onChange={e => editRow("despesasInternas", i, "servico", e.target.value)} style={INPUT} placeholder="ex: Diária de campo" /></Field>
                      <Field label={i === 0 ? "Vínculo (medição)" : ""}>
                        <select value={t.vinculo || ""} onChange={e => editRow("despesasInternas", i, "vinculo", e.target.value)} style={INPUT}>
                          <option value="">Selecione a medição...</option>
                          {(form.medicoes || []).filter(m => m.etapa).map((m, mi) => (
                            <option key={mi} value={m.etapa}>{m.etapa}{m.percentual ? ` (${m.percentual}%)` : ''}</option>
                          ))}
                        </select>
                      </Field>
                      <Field label={i === 0 ? "Ref. Contrato (R$)" : ""}><input type="text" inputMode="decimal" value={t.valorRef || ""} onChange={e => editRow("despesasInternas", i, "valorRef", e.target.value)} onBlur={e => { const v = parseBR(e.target.value); if (v > 0) editRow("despesasInternas", i, "valorRef", v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')) }} style={INPUT} placeholder="ex: 1.000,00" /></Field>
                      <Field label={i === 0 ? "Custo (R$)" : ""}><input type="text" inputMode="decimal" value={t.custo || ""} onChange={e => editRow("despesasInternas", i, "custo", e.target.value)} onBlur={e => { const v = parseBR(e.target.value); if (v > 0) editRow("despesasInternas", i, "custo", v.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')) }} style={INPUT} placeholder="ex: 800,00" /></Field>
                      <Field label={i === 0 ? "% Ref." : ""}>
                        <div style={{ ...INPUT, background: "#F8FAFC", color: "#475569", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600, fontSize: 13 }}>{percRef !== "—" ? `${percRef}%` : "—"}</div>
                      </Field>
                      <Field label={i === 0 ? "% Impacto" : ""}>
                        <div style={{ ...INPUT, background: "#FFF7ED", color: "#C2410C", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 600, fontSize: 13 }}>{percImpacto !== "—" ? `${percImpacto}%` : "—"}</div>
                      </Field>
                      <Field label={i === 0 ? "% Custo/Ref." : ""}>
                        {(() => {
                          const val = percCustoSobreRef !== "—" ? parseFloat(percCustoSobreRef) : null
                          const over = false // despesa interna não entra na regra dos 25% (decisão do Beto, 29/11/2026)
                          return (
                            <div title={over ? "Custo acima de 25% do valor de referência do item — não aceito pela metodologia PAR" : undefined}
                              style={{ ...INPUT, background: over ? "#FEF2F2" : "#F0FDF4", color: over ? "#DC2626" : "#15803D", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 13, border: over ? "1.5px solid #FECACA" : undefined }}>
                              {val !== null ? `${percCustoSobreRef}%${over ? " (acima do limite)" : ""}` : "—"}
                            </div>
                          )
                        })()}
                      </Field>
                      <button onClick={() => delRow("despesasInternas", i)} style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid #FECACA", background: "#FEF2F2", color: "#DC2626", cursor: "pointer", alignSelf: "end" }}><Trash2 size={14} /></button>
                    </div>
                  )
                })}
                {form.despesasInternas.length > 0 && (
                  <div style={{ display: "flex", gap: 24, padding: "8px 12px", background: "#F8FAFC", borderRadius: 8, border: "1px solid #E2E8F0", marginBottom: 8, fontSize: 12, fontWeight: 700, color: "#475569" }}>
                    <span>Total Custo: <span style={{ color: "#0F172A" }}>{fmt(par.totalDespesasInternas)}</span></span>
                  </div>
                )}
                <button onClick={() => addRow("despesasInternas", { servico: "", vinculo: "", valorRef: "", custo: "" })} style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 16px", borderRadius: 8, border: "1.5px dashed #DCD7EA", background: "#F1EFF6", color: "#4B3B74", fontWeight: 700, fontSize: 13, cursor: "pointer", marginTop: 4 }}>
                  <Plus size={14} /> Adicionar Despesa Interna
                </button>
              </div>
            </div>
          </Section>

          {/* Seção 6: Despesas */}
          <Section title={par.regras.despesasGeraisNoCustoDireto ? "Despesas Gerais" : "Reserva de Contingência (despesas gerais)"} open={sections.despesas} onToggle={() => toggle("despesas")} badge={`${form.despesas.length} · ${fmt(par.totalDespesas)}`} limitBadge={{ ok: despGeraisOk, label: `${fmtN(par.percDespesasGerais)}% de ${String(par.regras.tetoDespesasGerais).replace('.', ',')}% máx` }}>
            <div style={{ marginTop: 16 }}>
              {!par.regras.despesasGeraisNoCustoDireto && (() => {
                // Reserva de Contingência (Beto, 10/12/2026): 2% do contrato, sem aprovação da Diretoria; é onde entram as despesas gerais (ART exigida, viagem que o contrato não reembolsa).
                const reserva = par.V * (par.regras.tetoDespesasGerais / 100)
                const saldoRes = reserva - par.totalDespesas
                return (
                  <div style={{ marginBottom: 14, background: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: 10, padding: "12px 16px" }}>
                    <div style={{ fontSize: 11, color: "#64748B", marginBottom: 8 }}>Reserva de Contingência: {String(par.regras.tetoDespesasGerais).replace(".", ",")}% do valor do contrato, sem aprovação da Diretoria. É onde entram as despesas gerais, as que não têm item de referência no contrato (ex.: ART exigida, viagem que o contrato não reembolsa). Controle do PMO, do gerente comercial e do gerente financeiro.</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 24, fontSize: 13 }}>
                      <span>Reserva: <b>{fmt(reserva)}</b></span>
                      <span>Planejado nas despesas: <b>{fmt(par.totalDespesas)}</b></span>
                      <span style={{ color: saldoRes < -0.005 ? "#DC2626" : "#15803D" }}>Saldo da reserva: <b>{fmt(saldoRes)}</b></span>
                    </div>
                  </div>
                )
              })()}
              {(form.despesas || []).map((d, i) => (
                <div key={i} style={{ display: "grid", gridTemplateColumns: "3fr 1fr auto", gap: 8, marginBottom: 8, alignItems: "end" }}>
                  <Field label={i === 0 ? "Descrição" : ""}><input value={d.descricao || ""} onChange={e => editRow("despesas", i, "descricao", e.target.value)} style={INPUT} placeholder="ex: ART, transporte..." /></Field>
                  <Field label={i === 0 ? "Valor (R$)" : ""}><input type="text" inputMode="decimal" value={d.valor || ""} onChange={e => editRow("despesas", i, "valor", e.target.value)} style={INPUT} placeholder="ex: 350,00" /></Field>
                  <button onClick={() => delRow("despesas", i)} style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid #FECACA", background: "#FEF2F2", color: "#DC2626", cursor: "pointer", alignSelf: "end" }}><Trash2 size={14} /></button>
                </div>
              ))}
              <button onClick={() => addRow("despesas", { descricao: "", valor: "" })} style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 16px", borderRadius: 8, border: "1.5px dashed #E9D5FF", background: "#FDF4FF", color: "#7E22CE", fontWeight: 700, fontSize: 13, cursor: "pointer", marginTop: 4 }}>
                <Plus size={14} /> Adicionar Despesa
              </button>
            </div>
          </Section>

          {/* Justificativa */}
          <div style={{ background: T.card, borderRadius: 14, padding: "20px 24px", border: `1.5px solid ${T.border}` }}>
            <label style={SL}>Justificativa / Observações</label>
            <textarea value={form.justificativa} onChange={e => f("justificativa", e.target.value)} rows={3} style={{ ...INPUT, resize: "vertical" }} placeholder="Notas técnicas, justificativas, condicionantes contratuais..." />
          </div>

          {/* Botões de salvar */}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
            {planStatus === "Pendente Aprovação" ? (
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 13, color: "#92400E", background: "#FEF3C7", padding: "10px 18px", borderRadius: 10, fontWeight: 700, border: "1.5px solid #FDE68A" }}>
                  Aguardando aprovação da diretoria — edição bloqueada
                </span>
              </div>
            ) : planStatus === "Pendente Replanejamento" ? (
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <span style={{ fontSize: 13, color: "#92400E", background: "#FEF3C7", padding: "10px 18px", borderRadius: 10, fontWeight: 700, border: "1.5px solid #FDE68A" }}>
                    Aguardando aprovação da diretoria para replanejamento
                  </span>
                  {planJustificativaReplan && (
                    <span style={{ fontSize: 12, color: "#78350F", background: "#FEF9C3", padding: "6px 14px", borderRadius: 8, border: "1px solid #FDE68A" }}>
                      <strong>Justificativa:</strong> {planJustificativaReplan}
                    </span>
                  )}
                </div>
                {isDiretor && (
                  <>
                    <button onClick={aprovarReplanejamento} style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 18px", borderRadius: 10, border: "none", background: "#22C55E", color: "#fff", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
                      <CheckCircle size={15} /> Aprovar Replanejamento
                    </button>
                    <button onClick={rejeitarReplanejamento} style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 18px", borderRadius: 10, border: "1.5px solid #DC2626", background: "#FEE2E2", color: "#DC2626", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
                      Rejeitar
                    </button>
                  </>
                )}
              </div>
            ) : planStatus === "Aprovado" ? (
              podeReplanejar ? (
              <button onClick={solicitarReplanejamento}
                style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 20px", borderRadius: 10, border: "1.5px solid #7C3AED", background: "#EDE9FE", color: "#7C3AED", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
                <RefreshCw size={16} /> Replanejar
              </button>
              ) : null
            ) : (
              <>
                <button onClick={() => salvar("Rascunho")} disabled={saving}
                  style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 20px", borderRadius: 10, border: `1.5px solid ${T.border}`, background: T.cardAlt, color: T.text2, fontWeight: 700, fontSize: 13, cursor: saving ? "not-allowed" : "pointer" }}>
                  <Save size={16} /> {saving ? "Salvando..." : "Salvar Rascunho"}
                </button>
                <button onClick={() => {
                  const lista = [
                    !margemOk && `Margem (${fmtN(par.lucroPerc)}%) abaixo de ${par.regras.margemMinima}%`,
                    ...itensTerc25.map(t => {
                      const ref = parseBR(t.valorRef); const custo = parseBR(t.custo)
                      return `Terceirizado "${t.servico || 'sem nome'}": custo ${fmt(excessoSobreLimite(custo, ref))} acima do limite de 25% do valor de referência`
                    }),
                    !tercSomaOk && `Terceirizados (${fmtN(par.percTerceiros)}%) acima de 20% do valor do contrato`,
                    !prodOk && `Custo de produção (${fmtN(par.custoProducaoPerc)}%) acima de ${par.regras.tetoCustoProducao}%`,
                    !despGeraisOk && `${par.regras.despesasGeraisNoCustoDireto ? 'Despesas Gerais' : 'Reserva de Contingência'} (${fmtN(par.percDespesasGerais)}%) acima de ${String(par.regras.tetoDespesasGerais).replace('.', ',')}%`,
                  ].filter(Boolean)
                  if (lista.length > 0) {
                    setModalRessalva({ open: true, lista, justificativa: "" })
                  } else {
                    salvar("Pendente Aprovação")
                  }
                }} disabled={saving}
                  className="btn-primary" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <CheckCircle size={16} /> Encaminhar para Aprovação
                </button>
              </>
            )}
          </div>

        </div>)}

        {/* ══════════════════════════════════════════════════════════
            TAB: PLAN VS REAL
        ══════════════════════════════════════════════════════════ */}
        {tab === "real" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>

            {/* Toolbar */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ fontSize: 13, color: T.text2 }}>
                Dados de horas sincronizados automaticamente a cada 15 min via ClickUp.
              </div>
              <button onClick={() => carregarComparativo(true)} disabled={loadingComp}
                style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 16px", borderRadius: 9, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
                <RefreshCw size={14} className={loadingComp ? "animate-spin" : ""} />
                {loadingComp ? "Atualizando..." : "Atualizar Dados"}
              </button>
            </div>

            {loadingComp && <div style={{ textAlign: "center", padding: 60, color: "#94A3B8" }}>Carregando comparativo...</div>}

            {!loadingComp && !comparativo && (
              <div style={{ textAlign: "center", padding: 60, background: "#FFFBEB", borderRadius: 16, border: "1.5px solid #FDE68A" }}>
                <Lock size={36} color="#D97706" style={{ margin: "0 auto 12px" }} />
                <div style={{ fontWeight: 700, fontSize: 15, color: "#92400E" }}>Nenhum planejamento encontrado</div>
                <div style={{ fontSize: 13, color: "#B45309", marginTop: 6 }}>Salve o planejamento primeiro para visualizar o comparativo.</div>
              </div>
            )}

            {!loadingComp && comparativo && (
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>

              {/* Baseline status */}
              {comparativo.baseline ? (
                <div style={{ background: "#F0FDF4", border: "1.5px solid #86EFAC", borderRadius: 10, padding: "11px 18px", display: "flex", alignItems: "center", gap: 10 }}>
                  <Lock size={14} color="#15803D" />
                  <span style={{ fontWeight: 700, fontSize: 13, color: "#15803D" }}>Baseline travado</span>
                  <span style={{ fontSize: 12, color: "#16A34A" }}>por <strong>{comparativo.baseline.travadoPor}</strong> em {new Date(comparativo.baseline.travadoEm).toLocaleDateString("pt-BR")}</span>
                </div>
              ) : (
                <div style={{ background: "#FFFBEB", border: "1.5px solid #FCD34D", borderRadius: 10, padding: "11px 18px", display: "flex", alignItems: "center", gap: 10, justifyContent: "space-between" }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: "#92400E" }}>Nenhum baseline travado — o comparativo não tem referência congelada.</div>
                  {planId && (
                    <button onClick={travarBaseline} disabled={lockingBaseline}
                      style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 14px", borderRadius: 8, border: "none", background: "#D97706", color: "#fff", fontWeight: 700, fontSize: 12, cursor: "pointer", whiteSpace: "nowrap" }}>
                      <Lock size={12} /> {lockingBaseline ? "Travando..." : "Travar Baseline"}
                    </button>
                  )}
                </div>
              )}

              {/* ── HORAS ── */}
              <div style={{ background: T.card, borderRadius: 14, border: `1.5px solid ${T.border}`, overflow: "hidden" }}>
                <div style={{ padding: "14px 20px", borderBottom: `1px solid ${T.border}`, display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 11, fontWeight: 800, color: T.text3, textTransform: "uppercase", letterSpacing: "0.07em" }}>Horas — Planejado vs Rastreado</span>
                </div>
                <div style={{ padding: "18px 20px", display: "flex", flexDirection: "column", gap: 16 }}>
                  {/* KPI row */}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
                    {[
                      { label: "Estimadas", val: fmtH(comparativo.horas?.totalPlanejado), sub: "no baseline", color: "#7C3AED", bg: "#F5F3FF" },
                      { label: "Rastreadas", val: fmtH(comparativo.horas?.totalRastreado), sub: "logado no ClickUp", color: Math.abs(comparativo.horas?.desvioPerc || 0) < 15 ? "#15803D" : "#DC2626", bg: Math.abs(comparativo.horas?.desvioPerc || 0) < 15 ? "#F0FDF4" : "#FEF2F2" },
                      {
                        // Desvio tratado como Saldo: Estimado - Rastreado. Positivo = ainda
                        // dentro do estimado (sobrou horas); negativo = estourou o estimado.
                        label: "Desvio (Saldo)",
                        val: (() => { const s = (comparativo.horas?.totalPlanejado || 0) - (comparativo.horas?.totalRastreado || 0); return (s > 0 ? "+" : s < 0 ? "-" : "") + fmtH(Math.abs(s)) })(),
                        sub: ((comparativo.horas?.totalPlanejado || 0) - (comparativo.horas?.totalRastreado || 0)) < 0 ? "Acima do Estimado" : "Dentro do Estimado",
                        color: ((comparativo.horas?.totalPlanejado || 0) - (comparativo.horas?.totalRastreado || 0)) < 0 ? "#DC2626" : "#15803D",
                        bg: ((comparativo.horas?.totalPlanejado || 0) - (comparativo.horas?.totalRastreado || 0)) < 0 ? "#FEF2F2" : "#F0FDF4",
                      },
                    ].map(k => (
                      <div key={k.label} style={{ background: k.bg, borderRadius: 10, padding: "14px 16px" }}>
                        <div style={{ fontSize: 10, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.07em", marginBottom: 4 }}>{k.label}</div>
                        <div style={{ fontSize: 24, fontWeight: 900, color: k.color, lineHeight: 1.1 }}>{k.val}</div>
                        <div style={{ fontSize: 11, color: "#64748B", marginTop: 3 }}>{k.sub}</div>
                      </div>
                    ))}
                  </div>
                  {/* Barra geral */}
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
                      <span>Total do Projeto</span>
                      <span><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: "#C4B5FD", marginRight: 4 }} />Estimado&nbsp;&nbsp;<span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: "#6366F1", marginRight: 4 }} />Rastreado</span>
                    </div>
                    <BurnBar label="" planejado={comparativo.horas?.totalPlanejado || 0} real={comparativo.horas?.totalRastreado || 0} />
                  </div>
                </div>
              </div>

              {/* ── DATAS + MEDIÇÕES lado a lado ── */}
              <div style={{ display: "grid", gridTemplateColumns: comparativo.medicoes?.length > 0 ? "1fr 1fr" : "1fr", gap: 16 }}>
                {/* Datas */}
                {comparativo.datas && (
                  <div style={{ background: T.card, borderRadius: 14, border: `1.5px solid ${T.border}`, overflow: "hidden" }}>
                    <div style={{ padding: "14px 20px", borderBottom: `1px solid ${T.border}` }}>
                      <span style={{ fontSize: 11, fontWeight: 800, color: T.text3, textTransform: "uppercase", letterSpacing: "0.07em" }}>Datas — Planejado vs Atual</span>
                    </div>
                    <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: 10 }}>
                      {[
                        { label: rotuloInicioOS(comparativo.datas.planejado?.dataInicioOS || comparativo.datas.atual?.dataInicioOS), plan: comparativo.datas.planejado?.dataInicioOS, atual: comparativo.datas.atual?.dataInicioOS },
                        { label: "Entrega Contrato", plan: comparativo.datas.planejado?.dataEntregaContrato, atual: comparativo.datas.atual?.dataEntregaContrato },
                        { label: "Entrega Planejada", plan: comparativo.datas.planejado?.dataEntregaPlanejada, atual: comparativo.datas.atual?.dataEntregaPlanejada },
                      ].map(d => {
                        const diff = diasEntre(d.plan, d.atual)
                        return (
                          <div key={d.label} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", background: T.cardAlt, borderRadius: 8 }}>
                            <span style={{ fontSize: 12, fontWeight: 700, color: T.text2, minWidth: 130 }}>{d.label}</span>
                            <div style={{ textAlign: "center", flex: 1 }}>
                              <div style={{ fontSize: 11, color: T.text3 }}>Plan</div>
                              <div style={{ fontSize: 12, fontWeight: 600, color: T.text2 }}>{dataOuTexto(d.plan)}</div>
                            </div>
                            <div style={{ textAlign: "center", flex: 1 }}>
                              <div style={{ fontSize: 11, color: T.text3 }}>Atual</div>
                              <div style={{ fontSize: 12, fontWeight: 700, color: T.text1 }}>{dataOuTexto(d.atual)}</div>
                            </div>
                            <div style={{ minWidth: 90, textAlign: "right" }}>
                              {diff !== null && <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 6, background: diff > 0 ? "#FEE2E2" : diff < 0 ? "#DCFCE7" : "#F1F5F9", color: diff > 0 ? "#DC2626" : diff < 0 ? "#15803D" : "#64748B" }}>{diff > 0 ? `+${diff}d atraso` : diff < 0 ? `${Math.abs(diff)}d adiant.` : "No prazo"}</span>}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}

                {/* Medições */}
                {comparativo.medicoes?.length > 0 && (
                  <div style={{ background: T.card, borderRadius: 14, border: `1.5px solid ${T.border}`, overflow: "hidden" }}>
                    <div style={{ padding: "14px 20px", borderBottom: `1px solid ${T.border}` }}>
                      <span style={{ fontSize: 11, fontWeight: 800, color: T.text3, textTransform: "uppercase", letterSpacing: "0.07em" }}>Medições — Plan vs Realizado</span>
                    </div>
                    <TabelaMedicoesPVR medicoes={comparativo.medicoes} nomeProjeto={form.nomeProjeto} />
                  </div>
                )}
              </div>

              {/* ── DESPESAS OPP ── */}
              {comparativo.despesasOPP?.temDados ? (
                <DespesasOPPCard despesasOPP={comparativo.despesasOPP} fmt={fmt} />
              ) : (
                <div style={{ background: T.cardAlt, borderRadius: 14, border: `1.5px solid ${T.border}`, padding: "24px", color: T.text3, fontSize: 13, textAlign: "center" }}>
                  Nenhum lançamento OPP encontrado — preencha o campo "Nome do Centro de Custo" na aba Planejamento.
                </div>
              )}

              {/* ── TERCEIRIZADOS + DESPESAS INTERNAS lado a lado ── */}
              <div style={{
                display: "grid",
                gridTemplateColumns: (
                  ((comparativo.terceirizadosPlanejados?.total || 0) > 0 || (comparativo.despesasOPP?.totalGastoTerceirizados ?? comparativo.despesasOPP?.totalGasto ?? 0) > 0)
                  && (comparativo.despesasPlanejadas?.length || 0) > 0
                ) ? "1fr 1fr" : "1fr",
                gap: 16, alignItems: "start",
              }}>
                {/* ── TERCEIRIZADOS — Previsto vs Gasto ── */}
                {(() => {
                  const previsto = comparativo.terceirizadosPlanejados?.total || 0
                  // Só o gasto real nas categorias de terceiro/subcontratado da OPP (2.1.x +
                  // qualquer categoria "Terceirizado"/"Subcontratado"), não o gasto total do
                  // centro de custo — senão compara orçamento de terceiros com material,
                  // folha, viagem etc. misturados junto.
                  const gasto = comparativo.despesasOPP?.totalGastoTerceirizados ?? comparativo.despesasOPP?.totalGasto ?? 0
                  const saldo = previsto - gasto
                  const itens = comparativo.terceirizadosPlanejados?.itens || []
                  return (previsto > 0 || gasto > 0) ? (
                    <div style={{ background: T.card, borderRadius: 14, border: `1.5px solid ${T.border}`, overflow: "hidden" }}>
                      <div style={{ padding: "14px 20px", borderBottom: `1px solid ${T.border}`, display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                        <span style={{ fontSize: 11, fontWeight: 800, color: T.text3, textTransform: "uppercase", letterSpacing: "0.07em" }}>Terceirizados</span>
                        <div style={{ display: "flex", gap: 16 }}>
                          <div style={{ textAlign: "right" }}>
                            <div style={{ fontSize: 10, color: T.text3, fontWeight: 600, textTransform: "uppercase" }}>Previsto</div>
                            <div style={{ fontSize: 13, fontWeight: 800, color: "#7C3AED" }}>{fmt(previsto)}</div>
                          </div>
                          <div style={{ textAlign: "right" }}>
                            <div style={{ fontSize: 10, color: T.text3, fontWeight: 600, textTransform: "uppercase" }}>Gasto (Terceiros)</div>
                            <div style={{ fontSize: 13, fontWeight: 800, color: gasto > previsto ? "#DC2626" : T.text1 }}>{fmt(gasto)}</div>
                          </div>
                          <div style={{ textAlign: "right" }}>
                            <div style={{ fontSize: 10, color: T.text3, fontWeight: 600, textTransform: "uppercase" }}>Saldo</div>
                            <div style={{ fontSize: 13, fontWeight: 800, color: saldo < 0 ? "#DC2626" : "#15803D" }}>{fmt(saldo)}</div>
                          </div>
                        </div>
                      </div>
                      {itens.length > 0 && (
                        <div style={{ padding: "12px 20px", display: "flex", flexDirection: "column", gap: 6 }}>
                          {itens.map((t, i) => (
                            <div key={i} style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "8px 10px", background: T.cardAlt, borderRadius: 8 }}>
                              <span style={{ fontSize: 12, fontWeight: 600, color: T.text1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.descricao || "—"}</span>
                              <span style={{ flex: 1, minWidth: 12, borderBottom: `1px dotted ${T.border}`, transform: "translateY(-3px)" }} />
                              <span style={{ fontSize: 12, fontWeight: 700, color: T.text2, whiteSpace: "nowrap" }}>{fmt(t.custo)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : null
                })()}

                {/* ── DESPESAS INTERNAS ── */}
                {comparativo.despesasPlanejadas?.length > 0 && (() => {
                  const total = comparativo.despesasPlanejadas.reduce((s, d) => s + d.valor, 0)
                  return (
                    <div style={{ background: T.card, borderRadius: 14, border: `1.5px solid ${T.border}`, overflow: "hidden" }}>
                      <div style={{ padding: "14px 20px", borderBottom: `1px solid ${T.border}`, display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                        <span style={{ fontSize: 11, fontWeight: 800, color: T.text3, textTransform: "uppercase", letterSpacing: "0.07em" }}>Despesas Internas</span>
                        <div style={{ textAlign: "right" }}>
                          <div style={{ fontSize: 10, color: T.text3, fontWeight: 600, textTransform: "uppercase" }}>Total Planejado</div>
                          <div style={{ fontSize: 13, fontWeight: 800, color: T.text1 }}>{fmt(total)}</div>
                        </div>
                      </div>
                      <div style={{ padding: "12px 20px", display: "flex", flexDirection: "column", gap: 6 }}>
                        {comparativo.despesasPlanejadas.map((d, i) => (
                          <div key={i} style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "8px 10px", background: T.cardAlt, borderRadius: 8 }}>
                            <span style={{ fontSize: 12, fontWeight: 600, color: T.text1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{d.descricao || "—"}</span>
                            <span style={{ flex: 1, minWidth: 12, borderBottom: `1px dotted ${T.border}`, transform: "translateY(-3px)" }} />
                            <span style={{ fontSize: 12, fontWeight: 700, color: T.text2, whiteSpace: "nowrap" }}>{fmt(d.valor)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                })()}
              </div>

              {/* ── EQUIPE INTERNA ── */}
              {comparativo.equipePlanejada?.length > 0 && (() => {
                const totalPlan = comparativo.equipePlanejada.reduce((s, e) => s + e.custoPlan, 0)
                const totalReal = comparativo.equipePlanejada.reduce((s, e) => s + e.custoReal, 0)
                // Desvio tratado como Saldo: Planejado - Real. Positivo = ainda dentro do
                // estimado (sobrou orçamento); negativo = estourou o estimado.
                const saldo = totalPlan - totalReal
                return (
                  <div style={{ background: T.card, borderRadius: 14, border: `1.5px solid ${T.border}`, overflow: "hidden" }}>
                    <div style={{ padding: "14px 20px", borderBottom: `1px solid ${T.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: 11, fontWeight: 800, color: T.text3, textTransform: "uppercase", letterSpacing: "0.07em" }}>Equipe Interna</span>
                      <div style={{ display: "flex", gap: 20 }}>
                        <div style={{ textAlign: "right" }}>
                          <div style={{ fontSize: 10, color: T.text3, fontWeight: 600, textTransform: "uppercase" }}>Planejado</div>
                          <div style={{ fontSize: 13, fontWeight: 800, color: "#7C3AED" }}>{fmt(totalPlan)}</div>
                        </div>
                        <div style={{ textAlign: "right" }}>
                          <div style={{ fontSize: 10, color: T.text3, fontWeight: 600, textTransform: "uppercase" }}>Real</div>
                          <div style={{ fontSize: 13, fontWeight: 800, color: saldo < 0 ? "#DC2626" : "#15803D" }}>{fmt(totalReal)}</div>
                        </div>
                        <div style={{ textAlign: "right" }}>
                          <div style={{ fontSize: 10, color: T.text3, fontWeight: 600, textTransform: "uppercase" }}>Desvio (Saldo)</div>
                          <div style={{ fontSize: 13, fontWeight: 800, color: saldo < 0 ? "#DC2626" : saldo > 0 ? "#15803D" : T.text2 }}>{saldo >= 0 ? "+" : ""}{fmt(saldo)}</div>
                          <div style={{ fontSize: 10, color: T.text3, marginTop: 1 }}>{saldo < 0 ? "Acima do Estimado" : "Dentro do Estimado"}</div>
                        </div>
                      </div>
                    </div>
                    <div style={{ padding: "12px 20px", display: "flex", flexDirection: "column", gap: 6 }}>
                      {comparativo.equipePlanejada.map((e, i) => (
                        <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 10px", background: T.cardAlt, borderRadius: 8 }}>
                          <div style={{ width: 26, height: 26, borderRadius: "50%", background: "#EDE9FE", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 11, color: "#7C3AED", flexShrink: 0 }}>
                            {(e.nome || "?")[0].toUpperCase()}
                          </div>
                          <span style={{ flex: 1, fontSize: 12, fontWeight: 600, color: T.text1 }}>{e.nome || "—"}</span>
                          <span style={{ fontSize: 11, color: T.text2 }}>{e.horasPlan}h plan.</span>
                          <span style={{ fontSize: 11, color: T.text1, fontWeight: 700 }}>{e.horasReal}h real</span>
                          <span style={{ fontSize: 11, color: T.text3 }}>@ {fmt(e.valorHora)}/h</span>
                          <div style={{ textAlign: "right", minWidth: 80 }}>
                            <div style={{ fontSize: 11, color: T.text2 }}>{fmt(e.custoPlan)}</div>
                            <div style={{ fontSize: 12, fontWeight: 700, color: e.custoReal > e.custoPlan ? "#DC2626" : "#15803D" }}>{fmt(e.custoReal)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )
              })()}

              </div>
            )}
          </div>
        )}

      </>)}

      {/* ── Modal de estorno ── */}
      {showEstornoModal && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}
          onClick={() => !estornando && setShowEstornoModal(false)}>
          <div style={{ background: T.card, borderRadius: 16, padding: 28, maxWidth: 480, width: "100%", boxShadow: "0 20px 60px rgba(0,0,0,0.2)" }}
            onClick={e => e.stopPropagation()}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
              <ArrowLeft size={22} />
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: T.text1 }}>Estornar Planejamento</h3>
            </div>
            <p style={{ margin: "0 0 16px", fontSize: 13, color: T.text2, lineHeight: 1.6 }}>
              Esta ação vai <strong>destravar</strong> o planejamento aprovado para permitir edições e geração de nova baseline.<br />
              Informe o motivo para registrar o histórico.
            </p>
            <label style={{ fontSize: 12, fontWeight: 700, color: T.label, display: "block", marginBottom: 6, textTransform: "uppercase" }}>Motivo do estorno *</label>
            <textarea
              value={motivoEstorno}
              onChange={e => setMotivoEstorno(e.target.value)}
              placeholder="Ex: Ajuste no valor do contrato solicitado pelo cliente..."
              rows={4}
              style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: `1.5px solid ${T.border}`, fontSize: 13, fontFamily: "inherit", outline: "none", resize: "vertical", boxSizing: "border-box", color: T.text1, background: T.inputBg }}
            />
            <div style={{ display: "flex", gap: 10, marginTop: 18, justifyContent: "flex-end" }}>
              <button onClick={() => setShowEstornoModal(false)} disabled={estornando}
                style={{ padding: "9px 18px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
                Cancelar
              </button>
              <button onClick={confirmarEstorno} disabled={estornando || !motivoEstorno.trim()}
                style={{ padding: "9px 18px", borderRadius: 8, border: "none", background: motivoEstorno.trim() ? "#B45309" : "#E2E8F0", color: motivoEstorno.trim() ? "#fff" : "#94A3B8", fontWeight: 700, fontSize: 13, cursor: motivoEstorno.trim() ? "pointer" : "not-allowed" }}>
                {estornando ? "Estornando..." : "Confirmar Estorno"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal de visualização de baseline ── */}
      {baselineViewing && (
        <div onClick={() => setBaselineViewing(null)} style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.45)", zIndex: 1000,
          display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
        }}>
          <div onClick={e => e.stopPropagation()} style={{
            background: T.card, borderRadius: 18, width: "100%", maxWidth: 680,
            maxHeight: "85vh", overflow: "auto", boxShadow: "0 24px 64px rgba(0,0,0,0.2)",
          }}>
            {/* Header */}
            <div style={{ padding: "20px 24px", borderBottom: `1px solid ${T.border}`, display: "flex", justifyContent: "space-between", alignItems: "center", position: "sticky", top: 0, background: T.card, zIndex: 1 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Lock size={16} color="#7C3AED" />
                <span style={{ fontWeight: 800, fontSize: 16, color: T.text1 }}>
                  Baseline {baselineViewing.versaoLabel}
                </span>
                <span style={{ fontSize: 11, color: T.text2, fontWeight: 600 }}>
                  Travado em {new Date(baselineViewing.travadoEm).toLocaleDateString("pt-BR")} por {baselineViewing.travadoPor}
                </span>
              </div>
              <button onClick={() => setBaselineViewing(null)} style={{ background: "none", border: "none", cursor: "pointer", color: "#94A3B8", fontSize: 20, lineHeight: 1 }}>×</button>
            </div>

            <div style={{ padding: "20px 24px", display: "flex", flexDirection: "column", gap: 20 }}>
              {/* Financeiro */}
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: T.text3, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 10 }}>Financeiro</div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
                  {[
                    { label: "Valor do Contrato", val: fmtCur(baselineViewing.valorContrato) },
                    { label: "Impostos", val: `${baselineViewing.impostosPerc}%` },
                    { label: "Taxa Adm", val: `${baselineViewing.taxaAdmPerc}%` },
                  ].map(i => (
                    <div key={i.label} style={{ background: T.cardAlt, borderRadius: 10, padding: "12px 14px", border: `1px solid ${T.border}` }}>
                      <div style={{ fontSize: 11, color: T.text3, fontWeight: 600 }}>{i.label}</div>
                      <div style={{ fontSize: 15, fontWeight: 800, color: T.text1, marginTop: 4 }}>{i.val}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Datas */}
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: T.text3, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 10 }}>Datas Planejadas</div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
                  {[
                    { label: rotuloInicioOS(baselineViewing.dataInicioOS), val: dataOuTexto(baselineViewing.dataInicioOS) },
                    { label: "Entrega Contrato", val: baselineViewing.dataEntregaContrato ? new Date(baselineViewing.dataEntregaContrato).toLocaleDateString("pt-BR") : "—" },
                    { label: "Entrega Planejada", val: baselineViewing.dataEntregaPlanejada ? new Date(baselineViewing.dataEntregaPlanejada).toLocaleDateString("pt-BR") : "—" },
                  ].map(i => (
                    <div key={i.label} style={{ background: T.cardAlt, borderRadius: 10, padding: "12px 14px", border: `1px solid ${T.border}` }}>
                      <div style={{ fontSize: 11, color: T.text3, fontWeight: 600 }}>{i.label}</div>
                      <div style={{ fontSize: 14, fontWeight: 700, color: T.text1, marginTop: 4 }}>{i.val}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Equipe */}
              {baselineViewing.horasPorColaborador?.length > 0 && (
                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: T.text3, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 10 }}>
                    Equipe — {Number(baselineViewing.totalHorasEstimadas || 0).toFixed(0)}h estimadas
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {baselineViewing.horasPorColaborador.map((c, i) => (
                      <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", background: T.cardAlt, borderRadius: 8, border: `1px solid ${T.border}` }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: T.text1 }}>{c.colaborador || "—"}</span>
                        <div style={{ display: "flex", gap: 16, fontSize: 12, color: T.text2 }}>
                          <span>{Number(c.horasEstimadas || 0).toFixed(0)}h</span>
                          <span style={{ fontWeight: 700, color: "#7C3AED" }}>{fmtCur(c.custoEstimado)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Medições */}
              {baselineViewing.medicoes?.length > 0 && (
                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: T.text3, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 10 }}>Medições Planejadas</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {baselineViewing.medicoes.map((m, i) => (
                      <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", background: T.cardAlt, borderRadius: 8, border: `1px solid ${T.border}` }}>
                        <span style={{ fontSize: 13, fontWeight: 600, color: T.text1 }}>{m.etapa || `Medição ${i+1}`}</span>
                        <div style={{ display: "flex", gap: 16, fontSize: 12, color: T.text2 }}>
                          <span>{m.percentual}%</span>
                          {m.dataPrevisao && <span>{new Date(m.dataPrevisao).toLocaleDateString("pt-BR")}</span>}
                          <span style={{ fontWeight: 700, color: "#15803D" }}>{fmtCur(m.valor)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════
          TAB: DESPESAS OPP
      ══════════════════════════════════════════════════════════ */}
      {tab === "despesas" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {!form.nrContratoOS ? (
            <div style={{ background: "#FFFBEB", border: "1px solid #FDE68A", borderRadius: 12, padding: 20, color: "#92400E", fontSize: 13 }}>
              Preencha o campo <strong>Nome do Centro de Custo</strong> na aba Planejamento para vincular as despesas do OPP.
            </div>
          ) : loadingDespesas ? (
            <div style={{ textAlign: "center", padding: 40, color: "#94A3B8", fontSize: 13 }}>Buscando despesas no OPP...</div>
          ) : !despesasOPP ? (
            <div style={{ background: "#FEF2F2", border: "1px solid #FECACA", borderRadius: 12, padding: 20, color: "#991B1B", fontSize: 13 }}>
              Erro ao buscar despesas. Verifique a conexão com o OPP.
            </div>
          ) : !despesasOPP.centroCustoEncontrado ? (
            <div style={{ background: "#FFF7ED", border: "1px solid #FED7AA", borderRadius: 12, padding: 20, color: "#9A3412", fontSize: 13 }}>
              Centro de custo <strong>"{form.nrContratoOS}"</strong> não encontrado no OPP. Verifique o nome exato.
            </div>
          ) : (
            <>
              <TabelaLancamentosOPP lancamentos={despesasOPP.lancamentos} centroCusto={despesasOPP.centroCusto} nomeProjeto={form.nomeProjeto} />
            </>
          )}

          <button onClick={carregarDespesasOPP} disabled={loadingDespesas} style={{ alignSelf: "flex-start", display: "flex", alignItems: "center", gap: 6, padding: "9px 16px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
            <RefreshCw size={13} style={{ animation: loadingDespesas ? "spin 1s linear infinite" : "none" }} /> Atualizar
          </button>
        </div>
      )}

      {/* ── Modal Enviar com Ressalva ── */}
      {modalRessalva.open && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <div style={{ background: T.card, borderRadius: 16, padding: "28px 32px", maxWidth: 480, width: "90%", boxShadow: "0 24px 64px rgba(0,0,0,0.35)", border: `1.5px solid #FECACA` }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
              <AlertTriangle size={22} color="#DC2626" />
              <span style={{ fontWeight: 800, fontSize: 16, color: "#DC2626" }}>Enviar com Ressalva</span>
            </div>
            <div style={{ marginBottom: 14, padding: "12px 14px", background: isDark ? "#2a0f0f" : "#FEF2F2", borderRadius: 10, border: "1px solid #FECACA" }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "#991B1B", marginBottom: 6 }}>Requisitos PAR não cumpridos:</div>
              {modalRessalva.lista.map((r, i) => (
                <div key={i} style={{ fontSize: 12, color: "#B91C1C", marginTop: 3 }}>• {r}</div>
              ))}
            </div>
            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: T.text3, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 6, display: "block" }}>Justificativa obrigatória *</label>
              <textarea
                value={modalRessalva.justificativa}
                onChange={e => setModalRessalva(m => ({ ...m, justificativa: e.target.value }))}
                rows={4} placeholder="Descreva a justificativa para o não cumprimento do requisito PAR..."
                style={{ width: "100%", padding: "10px 12px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.inputBg || T.cardAlt, color: T.text1, fontSize: 12, fontFamily: "inherit", resize: "vertical", outline: "none", boxSizing: "border-box" }}
              />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button onClick={() => setModalRessalva({ open: false, lista: [], justificativa: "" })}
                style={{ padding: "9px 20px", borderRadius: 9, border: `1.5px solid ${T.border}`, background: T.cardAlt, color: T.text2, fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
                Cancelar
              </button>
              <button
                disabled={!modalRessalva.justificativa.trim() || saving}
                onClick={() => {
                  const extras = { temRessalva: true, justificativaRessalva: modalRessalva.justificativa.trim(), ressalvasPAR: modalRessalva.lista }
                  setModalRessalva({ open: false, lista: [], justificativa: "" })
                  salvar("Pendente Aprovação", extras)
                }}
                style={{ padding: "9px 20px", borderRadius: 9, border: "none", background: !modalRessalva.justificativa.trim() ? "#94A3B8" : "#DC2626", color: "#fff", fontWeight: 700, fontSize: 13, cursor: !modalRessalva.justificativa.trim() ? "not-allowed" : "pointer", display: "flex", alignItems: "center", gap: 6 }}>
                <CheckCircle size={15} /> Enviar com ressalva
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal REL. MED ── */}
      {showRelMed && (() => {
        const hoje = new Date(); hoje.setHours(0,0,0,0)
        const setores = ['Todos', ...Array.from(new Set(relMedData.map(p => p.setor).filter(Boolean))).sort()]
        const lista = relMedSetor === 'Todos' ? relMedData : relMedData.filter(p => p.setor === relMedSetor)
        const maxMed = Math.max(...lista.map(p => (p.cronograma || []).length), 0)

        function statusMed(m, totalRecebido, acumulado) {
          if (!m) return null
          const statusReal = m.statusReal || ''
          const coberto = totalRecebido > 0 && acumulado <= totalRecebido + 0.5
          if (statusReal === 'Recebido' || coberto) return 'Recebido'
          if (m.dataPrevista && new Date(m.dataPrevista) < hoje) return 'Atrasada'
          return 'Pendente'
        }

        const badgeMed = { Recebido: { bg: '#DCFCE7', color: '#15803D' }, Atrasada: { bg: '#FEE2E2', color: '#DC2626' }, Pendente: { bg: '#FEF9C3', color: '#92400E' } }

        return (
          <div style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: 40, overflowY: 'auto' }}
            onClick={e => { if (e.target === e.currentTarget) setShowRelMed(false) }}>
            <div style={{ background: isDark ? '#0F172A' : '#fff', borderRadius: 14, width: '97vw', maxWidth: 1400, padding: '24px 28px 32px', boxShadow: '0 8px 48px rgba(0,0,0,0.3)', marginBottom: 40 }}>
              {/* header modal */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
                <TrendingUp size={20} color="#5B4B8A" />
                <span style={{ fontWeight: 900, fontSize: 17, color: T.text1 }}>Relatório de Medições</span>
                <span style={{ fontSize: 11, color: '#4B3B74', background: '#F1EFF6', padding: '3px 8px', borderRadius: 6, fontWeight: 700 }}>Dados ao vivo do OPP</span>
                <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
                  {setores.map(s => (
                    <button key={s} onClick={() => setRelMedSetor(s)}
                      style={{ padding: '5px 12px', borderRadius: 7, border: '1.5px solid', borderColor: relMedSetor === s ? '#5B4B8A' : T.border, background: relMedSetor === s ? '#F1EFF6' : T.cardAlt, color: relMedSetor === s ? '#4B3B74' : T.text2, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                      {s}
                    </button>
                  ))}
                  <button onClick={() => { setRelMedData([]); setRelMedLoading(true); api.get('/baseline-real').then(r => setRelMedData(r.data?.projetos || [])).catch(() => toast.error('Erro ao atualizar')).finally(() => setRelMedLoading(false)) }}
                    style={{ padding: '5px 12px', borderRadius: 7, border: '1.5px solid #5B4B8A', background: '#F1EFF6', color: '#4B3B74', fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5 }}>
                    Atualizar
                  </button>
                  <button onClick={() => exportarRelMed(lista, maxMed)}
                    style={{ padding: '5px 14px', borderRadius: 7, border: '1.5px solid #16A34A', background: '#DCFCE7', color: '#15803D', fontWeight: 700, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <FileSpreadsheet size={14} /> Exportar Excel
                  </button>
                  <button onClick={() => exportarRelMedPDF(lista, maxMed, relMedSetor, statusMed, badgeMed, fmt)}
                    style={{ padding: '5px 14px', borderRadius: 7, border: '1.5px solid #DC2626', background: '#FEE2E2', color: '#DC2626', fontWeight: 700, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
                    Exportar PDF
                  </button>
                  <button onClick={() => setShowRelMed(false)}
                    style={{ padding: '5px 14px', borderRadius: 7, border: '1.5px solid #E2E8F0', background: '#F1F5F9', color: '#64748B', fontWeight: 700, fontSize: 13, cursor: 'pointer', marginLeft: 4 }}>
                    Fechar
                  </button>
                </div>
              </div>

              {relMedLoading ? (
                <div style={{ textAlign: 'center', padding: 60, color: T.text2 }}>Carregando...</div>
              ) : lista.length === 0 ? (
                <div style={{ textAlign: 'center', padding: 60, color: T.text2 }}>Nenhum projeto aprovado encontrado.</div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr style={{ background: isDark ? '#1E293B' : '#F8FAFC' }}>
                        <th style={{ padding: '10px 12px', textAlign: 'left', fontWeight: 700, color: T.text2, whiteSpace: 'nowrap', borderBottom: `2px solid ${T.border}` }}>Projeto</th>
                        <th style={{ padding: '10px 12px', textAlign: 'left', fontWeight: 700, color: T.text2, whiteSpace: 'nowrap', borderBottom: `2px solid ${T.border}` }}>Cliente</th>
                        <th style={{ padding: '10px 12px', textAlign: 'left', fontWeight: 700, color: T.text2, whiteSpace: 'nowrap', borderBottom: `2px solid ${T.border}` }}>Setor</th>
                        <th style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: T.text2, whiteSpace: 'nowrap', borderBottom: `2px solid ${T.border}` }}>Vl. Contrato</th>
                        <th style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: T.text2, whiteSpace: 'nowrap', borderBottom: `2px solid ${T.border}` }}>Total Recebido</th>
                        <th style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: T.text2, whiteSpace: 'nowrap', borderBottom: `2px solid ${T.border}` }}>Saldo a Receber</th>
                        {Array.from({ length: maxMed }, (_, i) => (
                          <th key={i} colSpan={2} style={{ padding: '10px 8px', textAlign: 'center', fontWeight: 700, color: T.text2, borderBottom: `2px solid ${T.border}`, borderLeft: `1px solid ${T.border}` }}>
                            {i + 1}ª Medição
                          </th>
                        ))}
                      </tr>
                      <tr style={{ background: isDark ? '#1E293B' : '#F8FAFC' }}>
                        <th colSpan={6} style={{ borderBottom: `1px solid ${T.border}` }} />
                        {Array.from({ length: maxMed }, (_, i) => (
                          <>
                            <th key={`v${i}`} style={{ padding: '4px 8px', textAlign: 'right', fontWeight: 600, color: T.text2, fontSize: 11, borderLeft: `1px solid ${T.border}` }}>Valor / Data</th>
                            <th key={`s${i}`} style={{ padding: '4px 8px', textAlign: 'center', fontWeight: 600, color: T.text2, fontSize: 11 }}>Status</th>
                          </>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {lista.map((p, idx) => {
                        let acumulado = 0
                        return (
                          <tr key={p.id || idx} style={{ borderBottom: `1px solid ${T.border}`, background: idx % 2 === 0 ? 'transparent' : (isDark ? 'rgba(255,255,255,0.02)' : '#F8FAFC') }}>
                            <td style={{ padding: '10px 12px', fontWeight: 600, color: T.text1, maxWidth: 260, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={p.nome}>{p.nome}</td>
                            <td style={{ padding: '10px 12px', color: T.text2, whiteSpace: 'nowrap' }}>{p.cliente || '—'}</td>
                            <td style={{ padding: '10px 12px', color: T.text2 }}>{p.setor || '—'}</td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: T.text1, whiteSpace: 'nowrap' }}>{fmt(p.valorContrato)}</td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: '#15803D', whiteSpace: 'nowrap' }}>{fmt(p.totalRecebido)}</td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: (p.saldoReceber || 0) > 0 ? '#DC2626' : '#15803D', whiteSpace: 'nowrap' }}>{fmt(p.saldoReceber || Math.max(0, (p.valorContrato || 0) - (p.totalRecebido || 0)))}</td>
                            {Array.from({ length: maxMed }, (_, i) => {
                              const m = (p.cronograma || [])[i] || null
                              if (m) acumulado += (m.valorPlan || 0)
                              const st = statusMed(m, p.totalRecebido, acumulado)
                              const bc = st ? badgeMed[st] : null
                              return (
                                <>
                                  <td key={`v${i}`} style={{ padding: '8px', textAlign: 'right', color: T.text2, whiteSpace: 'nowrap', borderLeft: `1px solid ${T.border}`, fontSize: 11 }}>
                                    {m ? (<><div style={{ fontWeight: 600, color: T.text1 }}>{fmt(m.valorPlan)}</div><div style={{ color: T.text2 }}>{m.dataPrevista ? new Date(m.dataPrevista + 'T00:00:00').toLocaleDateString('pt-BR') : '—'}</div></>) : <span style={{ color: '#CBD5E1' }}>—</span>}
                                  </td>
                                  <td key={`s${i}`} style={{ padding: '8px', textAlign: 'center' }}>
                                    {st ? <span style={{ padding: '2px 8px', borderRadius: 5, background: bc.bg, color: bc.color, fontWeight: 700, fontSize: 10, whiteSpace: 'nowrap' }}>{st}</span> : <span style={{ color: '#CBD5E1' }}>—</span>}
                                  </td>
                                </>
                              )
                            })}
                          </tr>
                        )
                      })}
                      {/* Linha de totais por status */}
                      {(() => {
                        let totPendente = 0, totAtrasada = 0, totContrato = 0, totRecOPP = 0
                        lista.forEach(p => {
                          totContrato += p.valorContrato || 0
                          totRecOPP += p.totalRecebido || 0
                          let acum = 0
                          ;(p.cronograma || []).forEach(m => {
                            acum += (m.valorPlan || 0)
                            const st = statusMed(m, p.totalRecebido, acum)
                            if (st === 'Atrasada') totAtrasada += (m.valorPlan || 0)
                            else if (st === 'Pendente') totPendente += (m.valorPlan || 0)
                          })
                        })
                        const totMedicoes = totRecOPP + totPendente + totAtrasada
                        return (
                          <tr style={{ borderTop: `2px solid ${T.border}`, background: isDark ? '#1E293B' : '#F1F5F9' }}>
                            <td colSpan={3} style={{ padding: '10px 12px', fontWeight: 800, color: T.text1, fontSize: 12 }}>TOTAIS ({lista.length} projetos)</td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 800, color: T.text1, whiteSpace: 'nowrap' }}>
                              <div style={{ fontSize: 9, color: T.text2, fontWeight: 600, marginBottom: 2 }}>TOTAL CONTRATOS</div>
                              {fmt(totContrato)}
                            </td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 800, color: '#15803D', whiteSpace: 'nowrap' }}>
                              <div style={{ fontSize: 9, color: T.text2, fontWeight: 600, marginBottom: 2 }}>REC. OPP</div>
                              {fmt(totRecOPP)}
                            </td>
                            <td colSpan={maxMed * 2} style={{ padding: '10px 16px' }}>
                              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                                <span style={{ padding: '3px 10px', borderRadius: 6, background: isDark?'#14532D':'#DCFCE7', color: '#4ADE80', fontWeight: 800, fontSize: 12 }}>Recebido: {fmt(totRecOPP)}</span>
                                <span style={{ padding: '3px 10px', borderRadius: 6, background: isDark?'#78350F':'#FEF9C3', color: '#FCD34D', fontWeight: 800, fontSize: 12 }}>A Faturar: {fmt(totPendente)}</span>
                                <span style={{ padding: '3px 10px', borderRadius: 6, background: isDark?'#7F1D1D':'#FEE2E2', color: '#F87171', fontWeight: 800, fontSize: 12 }}>Atrasada: {fmt(totAtrasada)}</span>
                                <span style={{ padding: '3px 10px', borderRadius: 6, background: isDark?'#2A1C47':'#F1EFF6', color: '#5B4B8A', fontWeight: 800, fontSize: 12, borderLeft: `2px solid #5B4B8A` }}>
                                  Total Medições: {fmt(totMedicoes)}
                                </span>
                              </div>
                            </td>
                          </tr>
                        )
                      })()}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )
      })()}

      {/* ── Modal Solicitar Replanejamento ── */}
      {modalReplan.open && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ background: isDark ? '#1E293B' : '#fff', borderRadius: 14, padding: '28px 32px', width: 480, maxWidth: '95vw', boxShadow: '0 8px 48px rgba(0,0,0,0.3)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
              <RefreshCw size={18} color="#7C3AED" />
              <span style={{ fontWeight: 800, fontSize: 16, color: T.text1 }}>Replanejar</span>
            </div>
            <p style={{ fontSize: 13, color: T.text2, marginBottom: 14, lineHeight: 1.5 }}>
              Descreva o motivo do replanejamento. A edição é liberada na hora — a diretoria só precisa aprovar quando você encaminhar o planejamento editado.
            </p>
            <textarea
              value={modalReplan.justificativa}
              onChange={e => setModalReplan(m => ({ ...m, justificativa: e.target.value }))}
              placeholder="Justificativa (obrigatório)..."
              rows={4}
              style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.cardAlt, color: T.text1, fontSize: 13, fontFamily: 'inherit', resize: 'vertical', outline: 'none', boxSizing: 'border-box' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
              <button onClick={() => setModalReplan({ open: false, justificativa: "" })}
                style={{ padding: '9px 18px', borderRadius: 9, border: `1.5px solid ${T.border}`, background: T.cardAlt, color: T.text2, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                Cancelar
              </button>
              <button onClick={enviarSolicitacaoReplanejamento} disabled={!modalReplan.justificativa.trim()}
                style={{ padding: '9px 20px', borderRadius: 9, border: 'none', background: !modalReplan.justificativa.trim() ? '#94A3B8' : '#7C3AED', color: '#fff', fontWeight: 700, fontSize: 13, cursor: !modalReplan.justificativa.trim() ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
                <RefreshCw size={14} /> Liberar Edição
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
