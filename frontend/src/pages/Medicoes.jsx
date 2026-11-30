import { useEffect, useState, useCallback, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'react-hot-toast'
import { ArrowPathIcon, ChartBarIcon, ArrowDownTrayIcon, PrinterIcon } from '@heroicons/react/24/outline'
import * as XLSX from 'xlsx'
import api from '../utils/api'
import { formatDate, formatBRL } from '../utils/formatters'
import LoadingSpinner from '../components/common/LoadingSpinner'
import { useTheme } from '../contexts/ThemeContext'
import {
  MOMENTOS, momentoDaMedicao, marcaDeAtraso, dataPrevista, dataParaPeriodo, valoresDaMedicao, somarMedicoes,
  mesRelativo, intervaloDoMes, dentroDoPeriodo,
} from '../utils/medicoesMomentos'

const SETORES_PAR = ['Arquitetura', 'Saneamento', 'Infraestrutura', 'Administrativo']
const MOMENTO_COR = {
  medicao: { bg: '#F1F5F9', color: '#475569' },
  a_faturar: { bg: '#FEF3C7', color: '#92400E' },
  faturado: { bg: '#DBEAFE', color: '#1D4ED8' },
  recebido: { bg: '#DCFCE7', color: '#15803D' },
}
const MARCA = {
  vencida_sem_faturar: 'Medição vencida sem faturar',
  faturado_vencido: 'Faturado vencido sem receber',
}
const esc = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }

export default function Medicoes() {
  const { isDark } = useTheme()
  const T = {
    card: isDark ? '#1E293B' : '#ffffff', cardAlt: isDark ? '#0F172A' : '#F8FAFC', border: isDark ? '#334155' : '#E2E8F0',
    text1: isDark ? '#F1F5F9' : '#0F172A', text2: isDark ? '#94A3B8' : '#64748B', inputBg: isDark ? '#0F172A' : '#F8FAFC',
  }
  const inp = { padding: '9px 12px', borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.inputBg, color: T.text1, fontSize: 13, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }
  const btn = { padding: '9px 16px', borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 700, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }

  const [medicoes, setMedicoes] = useState([])
  const [loading, setLoading] = useState(true)
  const [projetos, setProjetos] = useState([])
  const [filtroSetor, setFiltroSetor] = useState('')
  const [filtroMomento, setFiltroMomento] = useState('')
  const [filtroProjeto, setFiltroProjeto] = useState('')
  const [filtroCliente, setFiltroCliente] = useState('')
  const [filtroBusca, setFiltroBusca] = useState('')
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [incluirRecebidos, setIncluirRecebidos] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      // O backend devolve as medições reais e, para projeto aprovado sem medição real, uma prévia do cronograma
      // planejado (_doPlanejamento), com o mesmo cálculo de Nº NF, Nº OS e recebido do OPP.
      const [medRes, projRes] = await Promise.all([api.get('/medicoes'), api.get('/projetos?incluirTodos=true')])
      setMedicoes(medRes.data.medicoes || medRes.data || [])
      setProjetos(projRes.data.projetos || [])
    } catch { toast.error('Erro ao carregar medições') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const projetoMap = useMemo(() => Object.fromEntries(projetos.map(p => [p.ID_Projeto, p])), [projetos])
  const setorDe = (m) => m.setor || projetoMap[m.ID_Projeto]?.Setor || ''

  // Listas de projeto e cliente montadas das próprias medições (toda opção tem ao menos uma linha)
  const doSetor = useMemo(() => (filtroSetor ? medicoes.filter(m => setorDe(m).toLowerCase().includes(filtroSetor.toLowerCase())) : medicoes),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [medicoes, filtroSetor, projetoMap])
  const projetosComDados = useMemo(() => {
    const mapa = new Map()
    for (const m of doSetor) if (m.ID_Projeto && !mapa.has(m.ID_Projeto)) mapa.set(m.ID_Projeto, m.nomeProjeto || projetoMap[m.ID_Projeto]?.Nome || m.ID_Projeto)
    return [...mapa.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [doSetor, projetoMap])
  const clientesComDados = useMemo(() => [...new Set(doSetor.map(m => (m.cliente || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [doSetor])

  const comMomento = useMemo(() => medicoes.map(m => ({ m, momento: momentoDaMedicao(m), marca: marcaDeAtraso(m) })), [medicoes])
  const contagemMomento = useMemo(() => comMomento.reduce((a, x) => ({ ...a, [x.momento]: (a[x.momento] || 0) + 1 }), {}), [comMomento])

  const filtradas = useMemo(() => comMomento.filter(({ m, momento }) => {
    if (filtroSetor && !setorDe(m).toLowerCase().includes(filtroSetor.toLowerCase())) return false
    if (filtroMomento && momento !== filtroMomento) return false
    // Recebidas ficam escondidas por padrão; aparecem ao escolher o momento "Recebido" ou o botão "Incluir recebidos"
    if (!incluirRecebidos && filtroMomento !== 'recebido' && momento === 'recebido') return false
    if (filtroProjeto && m.ID_Projeto !== filtroProjeto) return false
    if (filtroCliente && (m.cliente || '') !== filtroCliente) return false
    if (!dentroDoPeriodo(m, de, ate)) return false
    if (filtroBusca) {
      const b = filtroBusca.toLowerCase()
      if (!(m.nomeProjeto || '').toLowerCase().includes(b) && !(m.Descricao || m.Etapa || '').toLowerCase().includes(b) &&
          !(m.cliente || '').toLowerCase().includes(b) && !(m.Nr_NF || '').toLowerCase().includes(b)) return false
    }
    return true
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [comMomento, filtroSetor, filtroMomento, incluirRecebidos, filtroProjeto, filtroCliente, de, ate, filtroBusca, projetoMap])

  const totais = useMemo(() => somarMedicoes(filtradas.map(x => x.m)), [filtradas])
  const semDataForaDoPeriodo = useMemo(() => (de || ate)
    ? comMomento.filter(({ m }) => !dataParaPeriodo(m)).length : 0, [comMomento, de, ate])
  const recebidasOcultas = !incluirRecebidos && filtroMomento !== 'recebido' ? (contagemMomento.recebido || 0) : 0
  const temFiltro = !!(filtroSetor || filtroMomento || filtroProjeto || filtroCliente || filtroBusca || de || ate)
  const descricaoFiltro = [
    filtroSetor, filtroMomento && MOMENTOS[filtroMomento], filtroProjeto && (projetosComDados.find(([id]) => id === filtroProjeto)?.[1]), filtroCliente,
    (de || ate) && `período ${de ? formatDate(de) : '…'} a ${ate ? formatDate(ate) : '…'}`, !incluirRecebidos && filtroMomento !== 'recebido' && 'sem recebidas',
  ].filter(Boolean).join(' · ') || 'sem filtro'

  function limpar() { setFiltroSetor(''); setFiltroMomento(''); setFiltroProjeto(''); setFiltroCliente(''); setFiltroBusca(''); setDe(''); setAte('') }
  function atalho(tipo, valorMes) {
    if (tipo === 'este') [setDe, setAte].forEach((f, i) => f(mesRelativo(new Date(), 0)[i]))
    else if (tipo === 'proximo') [setDe, setAte].forEach((f, i) => f(mesRelativo(new Date(), 1)[i]))
    else if (tipo === 'mes' && valorMes) { const [a, ms] = valorMes.split('-').map(Number); const r = intervaloDoMes(a, ms); setDe(r[0]); setAte(r[1]) }
  }

  function linhasExport() {
    return filtradas.map(({ m, momento, marca }) => {
      const v = valoresDaMedicao(m)
      return {
        'Setor': setorDe(m), 'Projeto': m.nomeProjeto || '', 'Cliente': m.cliente || '',
        'Medição': m.Nr_Medicao || m.Etapa || m.Descricao || '', 'Data prevista': dataPrevista(m) ? formatDate(dataPrevista(m)) : '',
        'Nº OS (OPP)': m.Nr_OS_OPP || m.OC || '', 'Valor total': v.total, 'Valor recebido': v.recebido, 'Saldo a receber': v.saldo,
        'Nº NF': m.Nr_NF || '', 'Vencimento': m.Data_Vencimento ? formatDate(m.Data_Vencimento) : '',
        'Data do recebimento': m.Data_Recebimento ? formatDate(m.Data_Recebimento) : '', 'Momento': MOMENTOS[momento], 'Atraso': marca ? MARCA[marca] : '',
      }
    })
  }
  function exportarExcel() {
    const dados = linhasExport()
    const ws = XLSX.utils.json_to_sheet([...dados, { 'Projeto': temFiltro ? 'TOTAL (filtrado)' : 'TOTAL', 'Valor total': totais.total, 'Valor recebido': totais.recebido, 'Saldo a receber': totais.saldo }])
    ws['!cols'] = [14, 34, 26, 24, 14, 12, 16, 16, 16, 10, 14, 18, 26, 30].map(wch => ({ wch }))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Medicoes')
    XLSX.writeFile(wb, `Medicoes_e_faturamento_${new Date().toLocaleDateString('pt-BR').replace(/\//g, '-')}.xlsx`)
  }
  function exportarPdf() {
    const dados = linhasExport()
    const cols = Object.keys(dados[0] || { Projeto: '' })
    const linhas = dados.map(d => `<tr>${cols.map(c => `<td${typeof d[c] === 'number' ? ' class="n"' : ''}>${typeof d[c] === 'number' ? esc(formatBRL(d[c])) : esc(d[c])}</td>`).join('')}</tr>`).join('')
    const w = window.open('', '_blank')
    if (!w) { toast.error('O navegador bloqueou a janela. Libere pop-ups para este site.'); return }
    w.document.write(`<html><head><meta charset="utf-8"><title>Medições e faturamento</title><style>
      body{font-family:Arial,sans-serif;font-size:9px;margin:16px;color:#0F172A}h1{font-size:15px;margin:0 0 4px}p{margin:0 0 8px;color:#475569}
      table{border-collapse:collapse;width:100%}th,td{border:1px solid #CBD5E1;padding:3px 4px;text-align:left}th{background:#F1F5F9}td.n{text-align:right;white-space:nowrap}
      tfoot td{font-weight:700;background:#F1F5F9}@page{size:A4 landscape;margin:8mm}</style></head><body>
      <h1>Medições e faturamento</h1><p>${esc(descricaoFiltro)} · ${dados.length} registros · ${new Date().toLocaleDateString('pt-BR')}</p>
      <table><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${linhas}</tbody>
      <tfoot><tr><td colspan="6">${temFiltro ? 'TOTAL (filtrado)' : 'TOTAL'}</td><td class="n">${esc(formatBRL(totais.total))}</td><td class="n">${esc(formatBRL(totais.recebido))}</td><td class="n">${esc(formatBRL(totais.saldo))}</td><td colspan="5"></td></tr></tfoot></table>
      <script>window.onload=function(){window.print()}<\/script></body></html>`)
    w.document.close()
  }

  const Chip = ({ ativo, onClick, children }) => (
    <button onClick={onClick} style={{ padding: '5px 14px', borderRadius: 20, border: `1.5px solid ${ativo ? '#00B5CC' : T.border}`, background: ativo ? 'rgba(0,181,204,0.08)' : T.card, color: ativo ? '#007A8A' : T.text2, fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>{children}</button>
  )
  const Total = ({ rotulo, valor, cor }) => (
    <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 12, padding: '10px 16px', minWidth: 150 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: T.text2, textTransform: 'uppercase' }}>{rotulo}</div>
      <div style={{ fontSize: 19, fontWeight: 900, color: cor || T.text1 }}>{valor}</div>
    </div>
  )

  return (
    <div style={{ padding: '28px 32px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
            <ChartBarIcon style={{ width: 22, height: 22, color: '#00B5CC' }} />
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: T.text1 }}>Medições & Faturamento</h1>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: T.text2 }}>{filtradas.length} de {medicoes.length} registros{recebidasOcultas ? ` · ${recebidasOcultas} recebidas escondidas` : ''}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button style={{ ...btn, background: incluirRecebidos ? '#ECFDF5' : T.card }} onClick={() => setIncluirRecebidos(v => !v)}>{incluirRecebidos ? 'Esconder recebidas' : 'Incluir recebidas'}</button>
          <button style={btn} onClick={exportarExcel} disabled={!filtradas.length}><ArrowDownTrayIcon style={{ width: 15, height: 15 }} /> Excel</button>
          <button style={btn} onClick={exportarPdf} disabled={!filtradas.length}><PrinterIcon style={{ width: 15, height: 15 }} /> PDF</button>
          <button style={btn} onClick={load}><ArrowPathIcon style={{ width: 15, height: 15 }} /> Atualizar</button>
        </div>
      </div>

      {/* Momentos */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        <Chip ativo={!filtroMomento} onClick={() => setFiltroMomento('')}>Todos os momentos</Chip>
        {Object.entries(MOMENTOS).map(([k, r]) => <Chip key={k} ativo={filtroMomento === k} onClick={() => setFiltroMomento(filtroMomento === k ? '' : k)}>{r} · {contagemMomento[k] || 0}</Chip>)}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        {SETORES_PAR.map(s => <Chip key={s} ativo={filtroSetor === s} onClick={() => setFiltroSetor(filtroSetor === s ? '' : s)}>{s}</Chip>)}
      </div>

      {/* Filtros */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12, alignItems: 'center' }}>
        <select value={filtroProjeto} onChange={e => setFiltroProjeto(e.target.value)} style={inp}>
          <option value="">Projeto: todos</option>{projetosComDados.map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
        </select>
        <select value={filtroCliente} onChange={e => setFiltroCliente(e.target.value)} style={inp}>
          <option value="">Cliente: todos</option>{clientesComDados.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <input value={filtroBusca} onChange={e => setFiltroBusca(e.target.value)} placeholder="Buscar projeto, cliente, NF..." style={{ ...inp, width: 220 }} />
        <span style={{ fontSize: 12, color: T.text2 }}>Período</span>
        <button style={{ ...btn, padding: '8px 12px' }} onClick={() => atalho('este')}>Este mês</button>
        <button style={{ ...btn, padding: '8px 12px' }} onClick={() => atalho('proximo')}>Próximo mês</button>
        <input type="month" defaultValue={hojeIso()} onChange={e => atalho('mes', e.target.value)} style={inp} title="Escolher um mês" />
        <input type="date" value={de} onChange={e => setDe(e.target.value)} style={inp} /><span style={{ fontSize: 12, color: T.text2 }}>até</span>
        <input type="date" value={ate} onChange={e => setAte(e.target.value)} style={inp} />
        {temFiltro && <button onClick={limpar} style={{ ...btn, color: '#DC2626', borderColor: '#FEE2E2', background: '#FFF5F5' }}>Limpar</button>}
      </div>
      {(de || ate) && (
        <div style={{ fontSize: 12, color: T.text2, marginBottom: 10 }}>
          O período vale pelo vencimento da nota nas faturadas e pela data prevista nas demais.{semDataForaDoPeriodo ? ` ${semDataForaDoPeriodo} linhas sem data ficam fora do período.` : ''}
        </div>
      )}

      {/* Somatórios do que está filtrado */}
      {!loading && (
        <div style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Total rotulo="Valor total" valor={formatBRL(totais.total)} />
            <Total rotulo="Recebido" valor={formatBRL(totais.recebido)} cor="#15803D" />
            <Total rotulo="A receber" valor={formatBRL(totais.saldo)} cor={totais.saldo > 0 ? '#DC2626' : undefined} />
            <Total rotulo="Linhas" valor={totais.linhas} />
          </div>
          <div style={{ fontSize: 11, color: T.text2, marginTop: 4 }}>{temFiltro || recebidasOcultas ? 'Filtrado: ' : 'Tudo: '}{descricaoFiltro}</div>
        </div>
      )}

      {loading ? (
        <div style={{ background: T.card, borderRadius: 12, border: `1px solid ${T.border}`, padding: 60, textAlign: 'center' }}><LoadingSpinner text="Buscando medições..." /></div>
      ) : (
        <div style={{ background: T.card, borderRadius: 12, border: `1px solid ${T.border}`, overflow: 'hidden' }}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', whiteSpace: 'nowrap' }}>
              <thead>
                <tr style={{ background: T.cardAlt }}>
                  {[['Setor', 'center'], ['Projeto / Cliente', 'left'], ['Data prevista', 'center'], ['Medição', 'center'], ['Nº OS', 'center'], ['Valor total', 'right'], ['Recebido', 'right'],
                    ['Saldo', 'right'], ['Nº NF', 'center'], ['Vencimento', 'center'], ['Data do recebimento', 'center'], ['Momento', 'center'], ['Origem', 'center']].map(([h, a]) => (
                    <th key={h} style={{ padding: '12px 14px', fontSize: 11, fontWeight: 700, color: T.text2, textAlign: a, letterSpacing: 0.5, textTransform: 'uppercase', borderBottom: `1px solid ${T.border}` }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtradas.length === 0 ? (
                  <tr><td colSpan={13} style={{ textAlign: 'center', padding: 48, color: T.text2, fontSize: 13 }}>Nenhuma medição encontrada</td></tr>
                ) : filtradas.map(({ m, momento, marca }) => {
                  const setor = setorDe(m)
                  const sigla = setor.startsWith('Arq') ? 'ARQ' : setor.startsWith('San') ? 'SAN' : setor.startsWith('Inf') ? 'INF' : setor.startsWith('Adm') ? 'ADM' : setor.slice(0, 3).toUpperCase() || '—'
                  const v = valoresDaMedicao(m)
                  const mc = MOMENTO_COR[momento]
                  const venc = m.Data_Vencimento || ''
                  const motivo = m.NF_Sem_Vencimento_Motivo || ''
                  const osNum = m.Nr_OS_OPP || m.OC || ''
                  const urlOS = m.ID_Ordem_OPP ? `https://erp.opportune.com.br/index.php?Secao=Servicos.Ordem&Modulo=Servicos#!editar/${m.ID_Ordem_OPP}` : 'https://erp.opportune.com.br/index.php?Secao=Servicos.Ordem&Modulo=Servicos'
                  const urlFin = m.ID_Conta_Receber_OPP ? `https://erp.opportune.com.br/index.php?Secao=Financeiro.Contas.Rec&Modulo=Financeiro#!editar/${m.ID_Conta_Receber_OPP}` : 'https://erp.opportune.com.br/index.php?Secao=Financeiro.Contas.Rec&Modulo=Financeiro'
                  const linkProduto = m.Link_Produto || m.Link_Contrato || ''
                  const lk = { fontSize: 11, fontWeight: 700, textDecoration: 'none', marginRight: 8 }
                  return (
                    <tr key={m.ID_Medicao} style={{ borderBottom: `1px solid ${T.border}` }}>
                      <td style={{ padding: '11px 14px', textAlign: 'center' }}><span style={{ padding: '2px 8px', borderRadius: 20, fontSize: 10, fontWeight: 800, background: '#F0F9FF', color: '#0369A1' }}>{sigla}</span></td>
                      <td style={{ padding: '11px 14px' }}>
                        <div style={{ fontWeight: 700, fontSize: 13, color: T.text1, maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis' }} title={m.nomeProjeto}>{m.nomeProjeto || '(projeto não encontrado)'}</div>
                        <div style={{ fontSize: 11, color: T.text2, marginTop: 2 }}>{m.cliente || '—'}</div>
                      </td>
                      <td style={{ padding: '11px 14px', textAlign: 'center', fontSize: 12, color: T.text2 }}>{dataPrevista(m) ? formatDate(dataPrevista(m)) : '—'}</td>
                      <td style={{ padding: '11px 14px', textAlign: 'center', fontSize: 12, color: '#7C3AED', fontWeight: 700, maxWidth: 170, overflow: 'hidden', textOverflow: 'ellipsis' }} title={m.Etapa || m.Descricao}>{m.Nr_Medicao || m.Etapa || m.Descricao || '—'}</td>
                      <td style={{ padding: '11px 14px', textAlign: 'center', fontSize: 12, fontWeight: 700, color: '#DC2626' }}>{osNum || '—'}</td>
                      <td style={{ padding: '11px 14px', textAlign: 'right', fontSize: 13, fontWeight: 700, color: T.text1 }}>{v.total > 0 ? formatBRL(v.total) : '—'}</td>
                      <td style={{ padding: '11px 14px', textAlign: 'right', fontSize: 13, fontWeight: 700, color: v.recebido > 0 ? '#15803D' : '#CBD5E1' }}>{v.recebido > 0 ? formatBRL(v.recebido) : '—'}</td>
                      <td style={{ padding: '11px 14px', textAlign: 'right', fontSize: 13, fontWeight: 700, color: v.saldo > 0.5 ? '#DC2626' : '#CBD5E1' }}>{v.total > 0 && v.saldo > 0.5 ? formatBRL(v.saldo) : '—'}</td>
                      <td style={{ padding: '11px 14px', textAlign: 'center', fontSize: 12, fontWeight: 700, color: '#1D4ED8' }}>{m.Nr_NF || '—'}</td>
                      <td style={{ padding: '11px 14px', textAlign: 'center', fontSize: 12, fontWeight: marca === 'faturado_vencido' ? 700 : 400, color: marca === 'faturado_vencido' ? '#DC2626' : T.text2 }}>
                        {venc ? formatDate(venc) : motivo === 'nao_encontrado' ? <span style={{ fontSize: 10, fontStyle: 'italic', color: '#B45309' }} title="Essa NF ainda não foi lançada no Contas a Receber do OPP">não lançada no OPP</span>
                          : motivo === 'ambiguo' ? <span style={{ fontSize: 10, fontStyle: 'italic', color: '#B45309' }} title="Há mais de uma parcela com esse número de NF no OPP; confira lá qual é a certa">conferir no OPP</span>
                          : m.Nr_NF ? <span style={{ fontSize: 10, fontStyle: 'italic', color: '#B45309' }}>sem vencimento</span> : '—'}
                      </td>
                      <td style={{ padding: '11px 14px', textAlign: 'center', fontSize: 12, color: m.Data_Recebimento ? '#15803D' : T.text2, fontWeight: m.Data_Recebimento ? 700 : 400 }}>{m.Data_Recebimento ? formatDate(m.Data_Recebimento) : '—'}</td>
                      <td style={{ padding: '11px 14px', textAlign: 'center' }}>
                        <span style={{ display: 'inline-block', padding: '3px 10px', borderRadius: 20, fontSize: 11, fontWeight: 700, background: mc.bg, color: mc.color }}>{MOMENTOS[momento]}</span>
                        {marca && <div style={{ fontSize: 10, fontWeight: 700, color: '#DC2626', marginTop: 3 }}>{MARCA[marca]}</div>}
                        {m._doPlanejamento && <div style={{ fontSize: 9, color: '#94A3B8', marginTop: 2 }}>do planejamento</div>}
                      </td>
                      <td style={{ padding: '11px 14px', textAlign: 'center' }}>
                        {m.Nr_NF && <a href={urlFin} target="_blank" rel="noopener noreferrer" style={{ ...lk, color: '#1D4ED8' }} title={`Abrir o título da NF ${m.Nr_NF} no OPP (só leitura)`}>Título OPP</a>}
                        {osNum && <a href={urlOS} target="_blank" rel="noopener noreferrer" style={{ ...lk, color: '#7C3AED' }} title={`Abrir a O.S. ${osNum} no OPP (só leitura)`}>O.S. OPP</a>}
                        {linkProduto && <a href={linkProduto} target="_blank" rel="noopener noreferrer" style={{ ...lk, color: '#0F766E' }} title="Abrir o produto ou documento">Produto</a>}
                        {m.ID_Projeto && <Link to={`/planejamento/${m.ID_Projeto}`} style={{ ...lk, color: '#475569', marginRight: 0 }} title="Abrir o planejamento no Par">Plano</Link>}
                        {!m.Nr_NF && !osNum && !linkProduto && !m.ID_Projeto && <span style={{ color: '#CBD5E1' }}>—</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              {filtradas.length > 0 && (
                <tfoot><tr style={{ background: T.cardAlt, borderTop: `2px solid ${T.border}` }}>
                  <td colSpan={5} style={{ padding: '12px 14px', fontSize: 12, fontWeight: 800, color: T.text1 }}>{temFiltro ? 'Total (filtrado)' : 'Total'} · {totais.linhas} registros</td>
                  <td style={{ padding: '12px 14px', textAlign: 'right', fontSize: 13, fontWeight: 800 }}>{formatBRL(totais.total)}</td>
                  <td style={{ padding: '12px 14px', textAlign: 'right', fontSize: 13, fontWeight: 800, color: '#15803D' }}>{formatBRL(totais.recebido)}</td>
                  <td style={{ padding: '12px 14px', textAlign: 'right', fontSize: 13, fontWeight: 800 }}>{formatBRL(totais.saldo)}</td>
                  <td colSpan={5} />
                </tr></tfoot>
              )}
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
