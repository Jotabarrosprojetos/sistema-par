import { Link } from "react-router-dom"
import { comEmissor } from '../utils/emissor'
import { carimboEmissao } from '../utils/carimbo'
import { esc } from "../utils/escapeHtml"
import ListaPadrao from "../components/tabelaPar/ListaPadrao"
import { useState, useEffect } from "react"
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend,
} from "recharts"
import { TrendingUp, Download, RefreshCw, AlertTriangle, DollarSign, Clock, CheckCircle } from "lucide-react"
import api from "../utils/api"
import { useTheme } from "../contexts/ThemeContext"

const fmtR = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 })
const fmtN = (v, d = 1) => Number(v || 0).toFixed(d)
const mesCurto = (ym) => {
  if (!ym) return ""
  const [y, m] = ym.split("-")
  return `${["Jan","Fev","Mar","Abr","Mai","Jun","Jul","Ago","Set","Out","Nov","Dez"][parseInt(m)-1]}/${y.slice(2)}`
}

function KPI({ label, value, sub, icon: Icon, cor = "#7C3AED", ok = true }) {
  const { isDark } = useTheme()
  const T = { card: isDark ? "#1E293B" : "#fff", border: isDark ? "#334155" : "#E2E8F0", text1: isDark ? "#F1F5F9" : "#0F172A", text2: isDark ? "#94A3B8" : "#64748B" }
  return (
    <div style={{ background: T.card, borderRadius: 14, padding: "18px 20px", border: `1.5px solid ${T.border}`, flex: 1, minWidth: 180 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10 }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: T.text2, textTransform: "uppercase", letterSpacing: "0.06em" }}>{label}</span>
        <div style={{ padding: 8, borderRadius: 10, background: `${cor}18` }}>
          <Icon size={16} color={cor} />
        </div>
      </div>
      <div style={{ fontSize: 22, fontWeight: 900, color: ok ? T.text1 : "#DC2626" }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: T.text2, marginTop: 4 }}>{sub}</div>}
    </div>
  )
}

function Secao({ titulo, children, T }) {
  return (
    <div style={{ background: T.card, borderRadius: 14, padding: "20px 24px", border: `1.5px solid ${T.border}` }}>
      <div style={{ fontSize: 11, fontWeight: 800, color: T.text2, textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 16, borderBottom: `1px solid ${T.border}`, paddingBottom: 10 }}>
        {titulo}
      </div>
      {children}
    </div>
  )
}

function gerarRelatorio(dados) {
  if (!dados) return
  const { kpis, receitaMensal, rentabilidade, aging, fluxoCaixa90, setores } = dados
  const fV = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
  const fN = (v, d = 1) => Number(v || 0).toFixed(d)
  const mL = (ym) => { if (!ym) return ''; const [y, m] = ym.split('-'); return ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'][parseInt(m)-1]+'/'+y.slice(2) }
  const emissao = new Date().toLocaleString('pt-BR')

  const pBar = (perc, cor) =>
    '<div style="height:8px;background:#E2E8F0;border-radius:99px;overflow:hidden;margin-top:4px"><div style="height:100%;width:'+Math.min(perc,100)+'%;background:'+cor+';border-radius:99px"></div></div>'

  const kpiCard = (label, value, cor, sub) =>
    '<div style="flex:1;min-width:130px;background:#fff;border:1.5px solid #E2E8F0;border-radius:10px;padding:16px 18px;border-top:4px solid '+cor+'">'+
    '<div style="font-size:9px;font-weight:700;color:#94A3B8;text-transform:uppercase;letter-spacing:.08em;margin-bottom:6px">'+label+'</div>'+
    '<div style="font-size:20px;font-weight:900;color:'+cor+'">'+value+'</div>'+
    (sub ? '<div style="font-size:10px;color:#64748B;margin-top:3px">'+sub+'</div>' : '')+
    '</div>'

  const section = (title, acento, body) =>
    '<div style="margin-bottom:24px;background:#fff;border-radius:12px;border:1px solid #E2E8F0;overflow:hidden">'+
    '<div style="background:'+acento+';padding:10px 18px">'+
    '<span style="font-size:10px;font-weight:800;color:#fff;text-transform:uppercase;letter-spacing:.08em">'+title+'</span></div>'+
    '<div style="padding:18px">'+body+'</div></div>'

  const barSVG = (items, keyVal, keyLabel, cor) => {
    const max = Math.max(...items.map(i => i[keyVal]), 1)
    const W = 500, H = 90, bw = Math.max(6, Math.floor((W-40)/items.length)-6)
    const bars = items.map((item, i) => {
      const x = 20 + i * ((W-40)/items.length) + 2
      const h = Math.max(2, (item[keyVal]/max)*(H-16))
      const y = H - h - 12
      return '<rect x="'+x+'" y="'+y+'" width="'+bw+'" height="'+h+'" rx="3" fill="'+cor+'"/>'+
             '<text x="'+(x+bw/2)+'" y="'+H+'" text-anchor="middle" font-size="8" fill="#66667A">'+mL(item[keyLabel])+'</text>'
    }).join('')
    return '<svg viewBox="0 0 '+W+' '+(H+4)+'" style="width:100%;overflow:visible">'+bars+'</svg>'
  }

  const percRecebido = kpis.totalCarteira > 0 ? (kpis.totalRecebido / kpis.totalCarteira * 100) : 0

  const agingRows = [
    { label: 'Até 30 dias',      valor: aging.ate30,   cor: '#F59E0B' },
    { label: '31 a 60 dias',     valor: aging.de31a60, cor: '#A4262C' },
    { label: '61 a 90 dias',     valor: aging.de61a90, cor: '#A4262C' },
    { label: 'Acima de 90 dias', valor: aging.acima90, cor: '#7F1D1D' },
  ].map(a =>
    '<div style="margin-bottom:10px">'+
    '<div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:3px">'+
    '<span style="color:#66667A">'+a.label+'</span>'+
    '<strong style="color:'+(a.valor>0?a.cor:'#66667A')+'">'+fV(a.valor)+'</strong></div>'+
    pBar((a.valor/(aging.total||1))*100, a.cor)+'</div>'
  ).join('')

  const setoresHtml = setores.map(s => {
    const ok = s.margemMedia >= 23
    return '<div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:#F1EFF6;border-radius:8px;border:1px solid #E6E3EE;margin-bottom:8px">'+
      '<div><div style="font-weight:800;font-size:12px;color:#1E1B2B">'+s.setor+'</div>'+
      '<div style="font-size:10px;color:#66667A;margin-top:2px">'+s.qtd+' projeto(s) · '+fV(s.carteira)+'</div></div>'+
      '<div style="text-align:right"><div style="font-size:18px;font-weight:900;color:'+(ok?'#2F7D4F':'#A4262C')+'">'+fN(s.margemMedia)+'%</div>'+
      '<div style="font-size:9px;color:#66667A">margem média</div></div></div>'
  }).join('')

  const fluxoCards = fluxoCaixa90.map(f =>
    '<div style="flex:1;min-width:90px;background:#F1EFF6;border:1.5px solid #DCD7EA;border-radius:10px;padding:12px;text-align:center">'+
    '<div style="font-size:10px;font-weight:700;color:#4B3B74;margin-bottom:4px">'+mL(f.mes)+'</div>'+
    '<div style="font-size:15px;font-weight:900;color:#4B3B74">'+fV(f.valor)+'</div>'+
    '<div style="font-size:9px;color:#5B4B8A;margin-top:2px">'+f.qtd+' medição(ões)</div></div>'
  ).join('')

  const tabelaRows = rentabilidade.map((r, i) => {
    const ok = r.margemPerc >= 23
    return '<tr style="background:'+(i%2===0?'#fff':'#F1EFF6')+'">'+
      '<td style="padding:7px 10px;font-weight:600;font-size:10px;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+esc(r.nome)+'</td>'+
      '<td style="padding:7px 10px"><span style="background:#F1EFF6;color:#5B4B8A;padding:2px 8px;border-radius:20px;font-weight:700;font-size:9px">'+esc(r.setor)+'</span></td>'+
      '<td style="padding:7px 10px;font-size:10px;font-weight:600">'+fV(r.valorContrato)+'</td>'+
      '<td style="padding:7px 10px;font-size:10px">'+fV(r.lucroEstimado)+'</td>'+
      '<td style="padding:7px 10px;font-size:10px;font-weight:700;color:'+(ok?'#2F7D4F':'#A4262C')+'">'+fN(r.margemPerc)+'%</td>'+
      '<td style="padding:7px 10px;font-size:10px">'+fV(r.recebido)+'</td>'+
      '<td style="padding:7px 10px;font-size:10px;color:#66667A">'+fN(r.percRecebido)+'%</td></tr>'
  }).join('')

  const somaRent = (k) => rentabilidade.reduce((a, r) => a + (Number(r[k]) || 0), 0)
  const tfootRent = rentabilidade.length > 1
    ? '<tfoot><tr style="background:#F1EFF6;font-weight:800"><td style="padding:7px 10px;font-size:10px">TOTAL GERAL ('+rentabilidade.length+' projetos)</td><td></td>'+
      '<td style="padding:7px 10px;font-size:10px">'+fV(somaRent('valorContrato'))+'</td><td style="padding:7px 10px;font-size:10px">'+fV(somaRent('lucroEstimado'))+'</td><td></td>'+
      '<td style="padding:7px 10px;font-size:10px">'+fV(somaRent('recebido'))+'</td><td></td></tr></tfoot>'
    : ''
  const origem = window.location.origin
  const html = '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">'+
    '<title>Relatório Financeiro — Jota Barros Projetos '+carimboEmissao().titulo+'</title>'+
    '<style>*{-webkit-print-color-adjust:exact;print-color-adjust:exact}*{box-sizing:border-box;margin:0;padding:0}body{font-family:Arial,sans-serif;font-size:11px;color:#1E1B2B;background:#fff}.page{max-width:900px;margin:0 auto;padding:28px}table{width:100%;border-collapse:collapse}th{background:#1E1B2B;color:#fff;padding:8px 10px;text-align:left;font-size:9px;text-transform:uppercase;letter-spacing:.06em}td{border-bottom:1px solid #F1EFF6}@page{size:A4;margin:10mm}@media print{body{background:#fff}}</style></head>'+
    '<body><div class="page">'+

    '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2.5px solid #2A1C47;padding-bottom:10px;margin-bottom:18px">'+
    '<img src="'+origem+'/image.png" alt="Jota Barros" style="height:68px;object-fit:contain" onerror="this.style.display=\'none\'"/>'+
    '<div style="text-align:right;font-size:9px;color:#2A1C47;line-height:1.6">'+
    '<strong style="font-size:10.5px">Jota Barros Projetos e Assessoria Técnica LTDA - EPP</strong><br/>'+
    'CNPJ: 07.279.410/0001-62 – Insc. Estadual: 06.179.720-0<br/>'+
    'Matriz: Rua João Barbosa, 281, Bairro Centro, Maranguape, Ceará – CEP: 61.940-025<br/>'+
    '(Escritório: Rua Tabelião Joaquim Coelho, 622, Sapiranga, Fortaleza, Ceará – CEP: 60.833-261)<br/>'+
    '</div></div>'+

    '<div style="margin-bottom:18px">'+
    '<div style="font-size:17px;font-weight:900;color:#2A1C47">Relatório Financeiro Gerencial</div>'+
    '<div style="font-size:10px;color:#66667A;margin-top:3px">Emitido em '+emissao+'</div></div>'+

    '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:24px">'+
    kpiCard('Carteira Aprovada', fV(kpis.totalCarteira), '#5B4B8A', kpis.qtdAprovados+' projeto(s) ativo(s) com plano aprovado')+
    kpiCard('Total Recebido', fV(kpis.totalRecebido), '#2F7D4F', fN(percRecebido)+'% da carteira')+
    kpiCard('Saldo da carteira', fV(kpis.saldoCarteira != null ? kpis.saldoCarteira : (kpis.totalCarteira - kpis.totalRecebido)), '#5B4B8A', 'carteira aprovada menos o recebido')+
    kpiCard('A Receber (previsto)', fV(kpis.totalAReceber), '#5B4B8A', 'planejamento menos o recebido do OPP')+
    (dados.lancadoOPP != null ? kpiCard('A Receber lançado no OPP', fV(dados.lancadoOPP), '#5B4B8A', 'títulos em aberto no OPP, por projeto') : '')+
    kpiCard('Em Atraso', fV(kpis.totalAtrasado), kpis.totalAtrasado>0?'#A4262C':'#2F7D4F', kpis.totalAtrasado>0?'Medições vencidas':'Sem inadimplência')+
    '</div>'+

    '<div style="margin-bottom:24px;padding:14px 18px;background:#fff;border-radius:10px;border:1px solid #E6E3EE">'+
    '<div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:8px">'+
    '<span style="color:#66667A;font-weight:600">Progresso de Recebimento da Carteira</span>'+
    '<strong style="color:#5B4B8A">'+fN(percRecebido)+'% recebido</strong></div>'+
    pBar(percRecebido, 'linear-gradient(90deg,#5B4B8A,#5B4B8A)')+'</div>'+

    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">'+
    section('Projeção de Caixa — Próximos 90 Dias', '#4B3B74',
      fluxoCaixa90.length===0
        ? '<div style="color:#66667A;font-size:12px;padding:8px 0">Nenhuma medição prevista nos próximos 90 dias</div>'
        : '<div style="margin-bottom:12px">'+barSVG(fluxoCaixa90,'valor','mes','#5B4B8A')+'</div><div style="display:flex;gap:8px;flex-wrap:wrap">'+fluxoCards+'</div>'
    )+
    section('Rentabilidade por Setor', '#2F7D4F', setoresHtml || '<div style="color:#66667A">Nenhum planejamento aprovado</div>')+
    '</div>'+

    (aging.total>0
      ? section('Inadimplência — Valores em Atraso', '#A4262C',
          agingRows+'<div style="margin-top:12px;padding:10px 14px;background:#F8E5E6;border-radius:8px;border:1px solid #FECACA;display:flex;justify-content:space-between">'+
          '<span style="font-weight:700;color:#A4262C">Total em atraso</span>'+
          '<strong style="font-size:14px;color:#A4262C">'+fV(aging.total)+'</strong></div>')
      : '<div style="margin-bottom:24px;padding:14px 18px;background:#E3F1E8;border-radius:10px;border:1px solid #86EFAC;display:flex;align-items:center;gap:10px">'+
        '<span style="font-size:18px"></span><span style="font-weight:700;color:#2F7D4F">Nenhum valor em atraso — carteira em dia!</span></div>'
    )+

    section('Rentabilidade por Projeto ('+rentabilidade.length+' projetos)', '#5B4B8A',
      '<table><thead><tr><th>Projeto</th><th>Setor</th><th>Contrato</th><th>Lucro Est.</th><th>Margem</th><th>Recebido</th><th>% Rec.</th></tr></thead>'+
      '<tbody>'+tabelaRows+'</tbody>'+tfootRent+'</table>'
    )+

    '<div style="height:1px;background:linear-gradient(90deg,#5B4B8A,#5B4B8A,transparent);margin:20px 0"></div>'+
    '<div style="display:flex;justify-content:space-between;font-size:9px;color:#66667A">'+
    '<span>Sistema PAR · Jota Barros Projetos · Confidencial</span><span>Emitido em '+emissao+'</span></div>'+
    '</div></body></html>'

  const janela = window.open('', '_blank')
  janela.document.write(comEmissor(html))
  janela.document.close()
  janela.focus()
  setTimeout(() => janela.print(), 700)
}


export default function DashboardFinanceiro() {
  const { isDark } = useTheme()
  const T = {
    bg:      isDark ? "#0F172A" : "#F8FAFC",
    card:    isDark ? "#1E293B" : "#ffffff",
    cardAlt: isDark ? "#0F172A" : "#F8FAFC",
    border:  isDark ? "#334155" : "#E2E8F0",
    text1:   isDark ? "#F1F5F9" : "#0F172A",
    text2:   isDark ? "#94A3B8" : "#64748B",
    text3:   isDark ? "#475569" : "#94A3B8",
    grid:    isDark ? "#1E293B" : "#F1F5F9",
  }

  const [dados, setDados] = useState(null)
  const [lancadoOPP, setLancadoOPP] = useState(null)
  const [concluidoPar, setConcluidoPar] = useState(null)
  const [loading, setLoading] = useState(true)

  async function carregar() {
    setLoading(true)
    try {
      const { data } = await api.get("/dashboard-financeiro")
      setDados(data)
      // Simulação do "concluído do Par" (chave CONCLUIDO_DO_PAR no servidor); falha ou desligada: nada aparece
      api.get("/concluido-do-par").then(r => setConcluidoPar(r.data?.ativo ? r.data : null)).catch(() => setConcluidoPar(null))
      // A receber lançado no OPP: mesma conta da tela inicial (Baseline x Real, títulos em aberto do OPP, só dos projetos da carteira aprovada)
      api.get("/baseline-real")
        .then(r => { const daCarteira = Array.isArray(data?.idsDaCarteira) ? new Set(data.idsDaCarteira) : null; setLancadoOPP((r.data?.projetos || []).filter(p => !daCarteira || daCarteira.has(p.idProjeto)).reduce((s, p) => s + (p.totalPendente || 0), 0)) })
        .catch(() => setLancadoOPP(null))
    } catch (e) {
      console.error(e)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { carregar() }, [])

  const tooltipStyle = { background: T.card, border: `1px solid ${T.border}`, borderRadius: 8, fontSize: 12, color: T.text1 }

  if (loading) return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: 300, color: T.text2, fontSize: 14 }}>
      Carregando dados financeiros...
    </div>
  )

  if (!dados) return null

  const { kpis, receitaMensal, fluxoCaixa90, aging, rentabilidade, setores } = dados
  const colunasCaixa = [
    { chave: "mes", titulo: "Mês", largura: 140, fixa: true, valor: (r) => r.mes, render: (r) => <b>{mesCurto(r.mes)}</b>, exportar: (r) => mesCurto(r.mes) },
    { chave: "recebido", soma: true, titulo: "Recebido", largura: 150, alinhar: "right", valor: (r) => r.recebido || 0, render: (r) => fmtR(r.recebido), exportar: (r) => fmtR(r.recebido) },
    { chave: "aReceber", soma: true, titulo: "A receber", largura: 150, alinhar: "right", valor: (r) => r.aReceber || 0, render: (r) => fmtR(r.aReceber), exportar: (r) => fmtR(r.aReceber) },
    { chave: "aPagar", soma: true, titulo: "A pagar", largura: 150, alinhar: "right", valor: (r) => r.aPagar || 0, render: (r) => fmtR(r.aPagar), exportar: (r) => fmtR(r.aPagar) },
    { chave: "saldo", soma: true, titulo: "Saldo previsto (a receber − a pagar)", largura: 190, alinhar: "right", valor: (r) => (r.aReceber || 0) - (r.aPagar || 0), render: (r) => { const v = (r.aReceber || 0) - (r.aPagar || 0); return <b style={{ color: v < 0 ? "#DC2626" : "#16A34A" }}>{fmtR(v)}</b> }, exportar: (r) => fmtR((r.aReceber || 0) - (r.aPagar || 0)) },
  ]

  const colunasRent = [
    { chave: "nome", titulo: "Projeto", largura: 320, fixa: true, valor: (r) => r.nome || "", render: (r) => <b>{r.nome}</b> },
    { chave: "setor", titulo: "Setor", largura: 130, valor: (r) => r.setor || "" },
    { chave: "contrato", soma: true, titulo: "Contrato", largura: 150, alinhar: "right", valor: (r) => r.valorContrato || 0, render: (r) => <b>{fmtR(r.valorContrato)}</b>, exportar: (r) => fmtR(r.valorContrato) },
    { chave: "lucro", soma: true, titulo: "Lucro estimado", largura: 150, alinhar: "right", valor: (r) => r.lucroEstimado || 0, render: (r) => fmtR(r.lucroEstimado), exportar: (r) => fmtR(r.lucroEstimado) },
    { chave: "margem", titulo: "Margem", largura: 110, alinhar: "right", valor: (r) => r.margemPerc || 0, render: (r) => <b style={{ color: r.margemPerc >= 23 ? "#16A34A" : "#DC2626" }}>{fmtN(r.margemPerc)}%</b>, exportar: (r) => fmtN(r.margemPerc) + "%" },
    { chave: "recebido", soma: true, titulo: "Recebido", largura: 150, alinhar: "right", valor: (r) => r.recebido || 0, render: (r) => fmtR(r.recebido), exportar: (r) => fmtR(r.recebido) },
    { chave: "perc", titulo: "% recebido", largura: 150, alinhar: "right", valor: (r) => r.percRecebido || 0, render: (r) => fmtN(r.percRecebido) + "%", exportar: (r) => fmtN(r.percRecebido) + "%" },
  ]

  return (
    <div style={{ paddingBottom: 60 }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 24, flexWrap: "wrap" }}>
        <TrendingUp size={22} color="#7C3AED" />
        <span style={{ fontWeight: 900, fontSize: 18, color: T.text1, textTransform: "uppercase", letterSpacing: "0.06em", flex: 1 }}>
          Dashboard Financeiro
        </span>
        <button className="press-feedback" onClick={() => gerarRelatorio({ ...dados, lancadoOPP })}
          style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 14px", borderRadius: 8, border: "1.5px solid #C4B5FD", background: "#F5F3FF", color: "#7C3AED", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
          <Download size={14} /> Gerar Relatório PDF
        </button>
        <button className="press-feedback" onClick={carregar}
          style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 14px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 600, fontSize: 13, cursor: "pointer" }}>
          <RefreshCw size={14} /> Atualizar
        </button>
      </div>

      {/* KPIs */}
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 24 }}>
        <KPI label="Carteira Aprovada"  value={fmtR(kpis.totalCarteira)}  icon={DollarSign}    cor="#7C3AED" sub={`${kpis.qtdAprovados} projeto(s) ativo(s) com plano aprovado`} />
        <KPI label="Total Recebido"     value={fmtR(kpis.totalRecebido)}  icon={CheckCircle}   cor="#16A34A" sub={`${kpis.totalCarteira > 0 ? fmtN(kpis.totalRecebido / kpis.totalCarteira * 100) : 0}% da carteira`} />
        <KPI label="Saldo da carteira"  value={fmtR(kpis.saldoCarteira ?? (kpis.totalCarteira - kpis.totalRecebido))} icon={DollarSign} cor="#0F766E" sub="carteira aprovada menos o recebido" />
        <KPI label="A Receber (previsto)" value={fmtR(kpis.totalAReceber)}  icon={Clock}         cor="#2563EB" sub="planejamento menos o recebido do OPP" />
        {lancadoOPP !== null && <KPI label="A Receber lançado no OPP" value={fmtR(lancadoOPP)} icon={Clock} cor="#0EA5E9" sub="títulos em aberto no OPP, por projeto" />}
        <KPI label="Em Atraso"          value={fmtR(kpis.totalAtrasado)}  icon={AlertTriangle} cor="#DC2626" ok={kpis.totalAtrasado === 0} sub={kpis.totalAtrasado > 0 ? "Medições vencidas não recebidas" : "Sem inadimplência"} />
      </div>

      {/* Conciliação da carteira: contrato x recebido x lançado no OPP (resumo; o detalhe está na tela própria) */}
      {dados.conciliacao && (
        <div style={{ background: dados.conciliacao.naoBatem > 0 ? "#FEF3C7" : "#DCFCE7", border: `1px solid ${dados.conciliacao.naoBatem > 0 ? "#F59E0B" : "#86EFAC"}`, color: dados.conciliacao.naoBatem > 0 ? "#92400E" : "#166534", borderRadius: 12, padding: "10px 14px", fontSize: 13, fontWeight: 600, marginBottom: 20 }}>
          Conciliação da carteira: {dados.conciliacao.naoBatem > 0
            ? `${dados.conciliacao.naoBatem} de ${dados.conciliacao.projetos} projetos não batem com o OPP (${fmtR(dados.conciliacao.faltaLancar)} de contrato sem título lançado; ${dados.conciliacao.semConferencia.projetos} sem conferência). `
            : "todos os projetos batem com o OPP. "}
          <Link to="/conciliacao-carteira" style={{ color: "inherit", textDecoration: "underline" }}>Ver projeto a projeto e o porquê</Link>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 20 }}>
        {/* A Receber vs A Pagar */}
        <Secao titulo="A Receber vs. A Pagar — mês atual + 6 meses futuros" T={T}>
          <div style={{ fontSize: 10, color: T.text3, marginBottom: 8 }}>
            Mês atual acumula tudo dos meses anteriores · A Receber = medições pendentes · A Pagar = todas despesas previstas (imp. + taxa adm. + comissão + terceirizados + despesas)
          </div>
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={receitaMensal} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="gradRec" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%"  stopColor="#7C3AED" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="#7C3AED" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="gradPag" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%"  stopColor="#EF4444" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#EF4444" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="gradRecebido" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%"  stopColor="#22C55E" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#22C55E" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={T.grid} />
              <XAxis dataKey="mes" type="category" tickFormatter={mesCurto} tick={{ fill: T.text2, fontSize: 9 }} interval={1} />
              <YAxis tickFormatter={v => v >= 1000 ? `${(v/1000).toFixed(0)}k` : v} tick={{ fill: T.text2, fontSize: 10 }} />
              <Tooltip contentStyle={tooltipStyle}
                formatter={(v, n) => [fmtR(v), n === "aReceber" ? "A Receber" : n === "aPagar" ? "A Pagar" : "Recebido"]}
                labelFormatter={mesCurto} />
              <Legend formatter={v => v === "aReceber" ? "A Receber" : v === "aPagar" ? "A Pagar" : "Recebido"} wrapperStyle={{ fontSize: 11, color: T.text2 }} />
              <Area type="monotone" dataKey="recebido" stroke="#22C55E" fill="url(#gradRecebido)" strokeWidth={2} dot={false} />
              <Area type="monotone" dataKey="aReceber" stroke="#7C3AED" fill="url(#gradRec)" strokeWidth={2} dot={false} strokeDasharray="4 2" />
              <Area type="monotone" dataKey="aPagar"   stroke="#EF4444" fill="url(#gradPag)"  strokeWidth={2} dot={false} strokeDasharray="4 2" />
            </AreaChart>
          </ResponsiveContainer>
        </Secao>

        {/* Fluxo de caixa 90 dias */}
        <Secao titulo="Projeção de Caixa — Próximos 90 Dias" T={T}>
          {fluxoCaixa90.length === 0 ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: 240, color: T.text3, fontSize: 13 }}>
              Nenhuma medição prevista nos próximos 90 dias
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={fluxoCaixa90} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={T.grid} />
                <XAxis dataKey="mes" tickFormatter={mesCurto} tick={{ fill: T.text2, fontSize: 10 }} />
                <YAxis tickFormatter={v => `${(v/1000).toFixed(0)}k`} tick={{ fill: T.text2, fontSize: 10 }} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v, n) => [fmtR(v), "A Receber"]} labelFormatter={mesCurto} />
                <Bar dataKey="valor" fill="#3B82F6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
          <div style={{ display: "flex", gap: 12, marginTop: 12, flexWrap: "wrap" }}>
            {fluxoCaixa90.map(f => (
              <div key={f.mes} style={{ flex: 1, minWidth: 100, padding: "8px 12px", background: T.cardAlt, borderRadius: 8, border: `1px solid ${T.border}` }}>
                <div style={{ fontSize: 10, color: T.text2, fontWeight: 700 }}>{mesCurto(f.mes)}</div>
                <div style={{ fontSize: 14, fontWeight: 800, color: "#3B82F6" }}>{fmtR(f.valor)}</div>
                <div style={{ fontSize: 10, color: T.text3 }}>{f.qtd} medição(ões)</div>
              </div>
            ))}
          </div>
        </Secao>
      </div>

      {/* Relatório 3: projeção de caixa, mês atual + 6 meses (mesma série do gráfico acima) */}
      <Secao titulo="Projeção de caixa por mês — mês atual + 6 meses futuros" T={T}>
        <div style={{ fontSize: 10, color: T.text3, marginBottom: 8 }}>
          O mês atual acumula tudo dos meses anteriores · Saldo previsto = a receber menos a pagar · Números em conferência pela auditoria: não levar à diretoria antes
        </div>
        <ListaPadrao idTela="dashboard-financeiro-projecao-caixa" titulo="Projeção de caixa por mês" nomeArquivo="Projecao_de_caixa_por_mes" linhas={receitaMensal} colunas={colunasCaixa}
          chaveLinha={(r) => r.mes} />
      </Secao>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 20 }}>
        {/* Inadimplência / Aging */}
        <Secao titulo="Inadimplência — Valores em Atraso" T={T}>
          {aging.total === 0 ? (
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "20px 0", color: "#16A34A" }}>
              <CheckCircle size={20} />
              <span style={{ fontWeight: 700 }}>Nenhum valor em atraso</span>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {[
                { label: "Até 30 dias",       valor: aging.ate30,   cor: "#F59E0B" },
                { label: "31 a 60 dias",       valor: aging.de31a60, cor: "#EF4444" },
                { label: "61 a 90 dias",       valor: aging.de61a90, cor: "#DC2626" },
                { label: "Acima de 90 dias",   valor: aging.acima90, cor: "#7F1D1D" },
              ].map(({ label, valor, cor }) => {
                const perc = aging.total > 0 ? (valor / aging.total) * 100 : 0
                return (
                  <div key={label}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4, fontSize: 12 }}>
                      <span style={{ color: T.text2 }}>{label}</span>
                      <span style={{ fontWeight: 700, color: valor > 0 ? cor : T.text3 }}>{fmtR(valor)}</span>
                    </div>
                    <div style={{ height: 8, background: T.grid, borderRadius: 99 }}>
                      <div style={{ height: "100%", width: `${perc}%`, background: cor, borderRadius: 99 }} />
                    </div>
                  </div>
                )
              })}
              <div style={{ marginTop: 8, padding: "8px 12px", background: "#FEF2F2", borderRadius: 8, border: "1px solid #FECACA", fontSize: 12, fontWeight: 700, color: "#DC2626" }}>
                Total em atraso: {fmtR(aging.total)}
              </div>
            </div>
          )}
        </Secao>

        {/* Rentabilidade por setor */}
        <Secao titulo="Rentabilidade por Setor" T={T}>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {setores.length === 0 && <div style={{ color: T.text3, fontSize: 13 }}>Nenhum planejamento aprovado</div>}
            {setores.map(s => {
              const margemOk = s.margemMedia >= 23
              return (
                <div key={s.setor} style={{ padding: "12px 16px", background: T.cardAlt, borderRadius: 10, border: `1px solid ${T.border}` }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <span style={{ fontWeight: 800, fontSize: 13, color: T.text1 }}>{s.setor}</span>
                    <span style={{ fontSize: 10, fontWeight: 700, color: "#7C3AED", background: "#EDE9FE", padding: "2px 8px", borderRadius: 20 }}>
                      {s.qtd} projeto(s)
                    </span>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, fontSize: 11 }}>
                    <div>
                      <div style={{ color: T.text3, marginBottom: 2 }}>Carteira</div>
                      <div style={{ fontWeight: 700, color: T.text1 }}>{fmtR(s.carteira)}</div>
                    </div>
                    <div>
                      <div style={{ color: T.text3, marginBottom: 2 }}>Lucro Est.</div>
                      <div style={{ fontWeight: 700, color: T.text1 }}>{fmtR(s.lucro)}</div>
                    </div>
                    <div>
                      <div style={{ color: T.text3, marginBottom: 2 }}>Margem</div>
                      <div style={{ fontWeight: 700, color: margemOk ? "#16A34A" : "#DC2626" }}>{fmtN(s.margemMedia)}%</div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </Secao>
      </div>

      {/* Rentabilidade por projeto */}
      <Secao titulo={`Rentabilidade por Projeto (${rentabilidade.length} projetos aprovados)`} T={T}>
        <ListaPadrao idTela="dashboard-financeiro-rentabilidade" titulo="Rentabilidade por projeto" nomeArquivo="Rentabilidade_por_projeto" linhas={rentabilidade} colunas={colunasRent}
          chaveLinha={(r) => r.id} busca={(r) => r.nome} textoBusca="Buscar projeto" setorGet={(r) => r.setor}
          agrupar={[{ rotulo: "Setor", get: (r) => r.setor || "Sem setor" }]}
          cards={(ls) => [
            { rotulo: "Projetos no filtro", valor: ls.length },
            { rotulo: "Contratos", valor: fmtR(ls.reduce((a, r) => a + (r.valorContrato || 0), 0)) },
            { rotulo: "Lucro estimado", valor: fmtR(ls.reduce((a, r) => a + (r.lucroEstimado || 0), 0)) },
            { rotulo: "Recebido", valor: fmtR(ls.reduce((a, r) => a + (r.recebido || 0), 0)), tom: "ok" },
            { rotulo: "Margem abaixo de 23%", valor: ls.filter((r) => r.margemPerc < 23).length, tom: ls.some((r) => r.margemPerc < 23) ? "critico" : undefined, filtro: (r) => r.margemPerc < 23 },
          ]} />
      </Secao>

      {/* Auditoria de setor: sigla do nome do projeto x setor gravado no projeto e no plano (só leitura) */}
      {dados.auditoriaSetor && dados.auditoriaSetor.divergencias.length > 0 && (
        <div style={{ marginBottom: 20 }}>
          <Secao titulo={`Auditoria de setor — ${dados.auditoriaSetor.divergencias.length} de ${dados.auditoriaSetor.conferidos} projetos ativos (todos os ativos da lista, com ou sem plano aprovado; ${(dados.idsDaCarteira || []).length} com plano aprovado) com setor diferente da sigla do nome`} T={T}>
            <div style={{ fontSize: 12, color: T.text2, marginBottom: 8 }}>A lista do Planejamento Financeiro filtra pela sigla do nome (ARQ, INF, SAN); os painéis filtram pelo setor gravado no plano. Nestes projetos os dois diferem, e os números por setor podem não bater. Nada é corrigido sozinho.</div>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead><tr style={{ textAlign: "left", color: T.text2 }}><th style={{ padding: "4px 6px" }}>Projeto</th><th style={{ padding: "4px 6px" }}>Pela sigla</th><th style={{ padding: "4px 6px" }}>No projeto</th><th style={{ padding: "4px 6px" }}>No plano</th><th style={{ padding: "4px 6px" }}>O que diverge</th></tr></thead>
              <tbody>
                {dados.auditoriaSetor.divergencias.map(d => (
                  <tr key={d.idProjeto} style={{ borderTop: `1px solid ${T.grid}` }}>
                    <td style={{ padding: "4px 6px" }}>{d.nome}</td>
                    <td style={{ padding: "4px 6px" }}>{d.setorPeloNome || "—"}</td>
                    <td style={{ padding: "4px 6px" }}>{d.setorDoProjeto || "—"}</td>
                    <td style={{ padding: "4px 6px" }}>{d.setorDoPlano === null ? "sem plano" : (d.setorDoPlano || "—")}</td>
                    <td style={{ padding: "4px 6px" }}>{d.motivos.join("; ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Secao>
        </div>
      )}

      {/* Simulação do "concluído do Par": recebeu tudo e sem conta a pagar. Só mostra a situação; nenhum cartão muda */}
      {concluidoPar && (
        <div style={{ marginBottom: 20 }}>
          <Secao titulo="Concluídos no ClickUp — simulação do “concluído do Par”" T={T}>
            <div style={{ fontSize: 12, color: T.text2, marginBottom: 8 }}>
              Simulação, para conferir antes de valer: o projeto só está concluído para o Par quando recebeu todo o valor do contrato e não tem conta a pagar em aberto. Os cartões acima seguem a carteira de hoje ({concluidoPar.carteira.hoje.projetos} projetos, {fmtR(concluidoPar.carteira.hoje.valor)}); com a regra nova seriam {concluidoPar.carteira.simulada.projetos} projetos, {fmtR(concluidoPar.carteira.simulada.valor)}.
              {!concluidoPar.oppDisponivel && " O OPP não respondeu: os recebidos não puderam ser conferidos."}
            </div>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead><tr style={{ textAlign: "left", color: T.text2 }}><th style={{ padding: "4px 6px" }}>Projeto</th><th style={{ padding: "4px 6px" }}>Situação no Par</th><th style={{ padding: "4px 6px" }}>Contrato</th><th style={{ padding: "4px 6px" }}>Recebido</th><th style={{ padding: "4px 6px" }}>A receber</th><th style={{ padding: "4px 6px" }}>Por que</th></tr></thead>
              <tbody>
                {concluidoPar.concluidosComPlano.map(l => (
                  <tr key={l.idProjeto} style={{ borderTop: `1px solid ${T.grid}` }}>
                    <td style={{ padding: "4px 6px" }}>{l.nome}</td>
                    <td style={{ padding: "4px 6px", fontWeight: 600 }}>{l.situacao}</td>
                    <td style={{ padding: "4px 6px" }}>{fmtR(l.valor)}</td>
                    <td style={{ padding: "4px 6px" }}>{l.recebido === null ? "—" : fmtR(l.recebido)}</td>
                    <td style={{ padding: "4px 6px" }}>{l.aReceber === null ? "—" : fmtR(l.aReceber)}</td>
                    <td style={{ padding: "4px 6px" }}>{l.motivos.join("; ") || "recebeu tudo e sem conta a pagar em aberto"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {concluidoPar.arquivadosComAviso.length > 0 && (
              <div style={{ fontSize: 12, color: T.text2, marginTop: 8 }}>
                Arquivados com saldo (ficam fora de tudo): {concluidoPar.arquivadosComAviso.map(l => `${l.nome} (${l.motivos.join("; ")})`).join(" · ")}
              </div>
            )}
          </Secao>
        </div>
      )}
    </div>
  )
}
