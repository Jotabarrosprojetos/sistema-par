import { useState, useEffect, useCallback, useMemo } from 'react'
import { toast } from 'react-hot-toast'
import { ScaleIcon, ArrowDownTrayIcon, PrinterIcon, ArrowPathIcon } from '@heroicons/react/24/outline'
import * as XLSX from 'xlsx'
import api from '../utils/api'
import { useTheme } from '../contexts/ThemeContext'
import { formatDate } from '../utils/formatters'

// Previsto × recebido (antigo Baseline x Real). Só recebimento: o que o plano previu por medição contra o que o OPP
// mostra como recebido e a data da baixa. Despesas ficam no Extrato por Projeto.

const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const fD = (s) => (s ? formatDate(s) : '—')
const fDias = (n) => (n === null || n === undefined ? '—' : `${n > 0 ? '+' : ''}${n} d`)
const esc = (x) => String(x ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const SITUACOES = {
  recebida: { rotulo: 'Recebida', bg: '#DCFCE7', cor: '#15803D' },
  a_receber: { rotulo: 'A receber', bg: '#DBEAFE', cor: '#1D4ED8' },
  atrasada: { rotulo: 'Atrasada', bg: '#FEE2E2', cor: '#DC2626' },
  sem_titulo: { rotulo: 'Sem título no OPP', bg: '#F1F5F9', cor: '#64748B' },
  sem_titulo_vencida: { rotulo: 'Vencida sem título', bg: '#FEF3C7', cor: '#B45309' },
  sem_vinculo: { rotulo: 'Sem centro de custo', bg: '#F1F5F9', cor: '#64748B' },
}
// Agrupa as situações no filtro
const GRUPO = { recebida: 'recebida', a_receber: 'a_receber', atrasada: 'atrasada', sem_titulo: 'sem_titulo', sem_titulo_vencida: 'atrasada', sem_vinculo: 'sem_titulo' }

export default function BaselineReal() {
  const { isDark } = useTheme()
  const T = {
    card: isDark ? '#1E293B' : '#ffffff', cardAlt: isDark ? '#162032' : '#F8FAFC', border: isDark ? '#334155' : '#E2E8F0',
    text1: isDark ? '#F1F5F9' : '#0F172A', text2: isDark ? '#94A3B8' : '#64748B', inputBg: isDark ? '#0F172A' : '#ffffff',
  }
  const inp = { padding: '8px 10px', borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.inputBg, color: T.text1, fontSize: 13, fontFamily: 'inherit', outline: 'none' }
  const btn = { padding: '8px 14px', borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.card, color: T.text2, fontWeight: 700, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }

  const [projetos, setProjetos] = useState([])
  const [loading, setLoading] = useState(true)
  const [oppIndisponivel, setOppIndisponivel] = useState(false)
  const [idSel, setIdSel] = useState('')
  const [fCliente, setFCliente] = useState('')
  const [fSetor, setFSetor] = useState('')
  const [fResp, setFResp] = useState('')
  const [fSituacao, setFSituacao] = useState('')
  const [prevDe, setPrevDe] = useState('')
  const [prevAte, setPrevAte] = useState('')
  const [recDe, setRecDe] = useState('')
  const [recAte, setRecAte] = useState('')

  const carregar = useCallback(async () => {
    setLoading(true)
    try {
      const r = await api.get('/baseline-real')
      setProjetos(r.data?.projetos || [])
      setOppIndisponivel(!!r.data?.oppIndisponivel)
    } catch { toast.error('Erro ao carregar dados') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { carregar() }, [carregar])

  const opcoes = (campo) => [...new Set(projetos.map(p => p[campo]).filter(Boolean))].sort()
  const porProjeto = useMemo(() => projetos.filter(p =>
    (!fCliente || p.cliente === fCliente) && (!fSetor || p.setor === fSetor) && (!fResp || p.responsavel === fResp)
  ), [projetos, fCliente, fSetor, fResp])

  const foraDoPeriodo = (data, de, ate) => {
    if (!de && !ate) return false
    if (!data) return true
    return (de && data < de) || (ate && data > ate)
  }
  const filtraLinha = (l) => {
    if (fSituacao && GRUPO[l.situacao] !== fSituacao) return false
    if (foraDoPeriodo(l.dataPrevista, prevDe, prevAte)) return false
    if (foraDoPeriodo(l.dataRecebimento, recDe, recAte)) return false
    return true
  }

  const p = projetos.find(x => x.id === idSel) || null
  const linhas = useMemo(() => (p ? p.recebimentos.linhas.filter(filtraLinha) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p, fSituacao, prevDe, prevAte, recDe, recAte])
  const totais = useMemo(() => ({
    previsto: linhas.reduce((s, l) => s + (l.valorPrevisto || 0), 0),
    recebido: linhas.reduce((s, l) => s + (l.valorRecebido || 0), 0),
  }), [linhas])
  const temFiltroLinha = !!(fSituacao || prevDe || prevAte || recDe || recAte)

  function limpar() { setFCliente(''); setFSetor(''); setFResp(''); setFSituacao(''); setPrevDe(''); setPrevAte(''); setRecDe(''); setRecAte('') }

  function linhasExport() {
    return linhas.map(l => ({
      'Medição': l.etapa, '% previsto': l.percentualPrevisto ?? '', 'Valor previsto': l.valorPrevisto, 'Data prevista': fD(l.dataPrevista),
      'Vencimento (OPP)': fD(l.vencimentoOPP), 'Valor recebido': l.valorRecebido ?? '', 'Data do recebimento': fD(l.dataRecebimento),
      'Diferença de valor (título − plano)': l.diferencaValor ?? '', 'Dias após a previsão': l.diasAposPrevisao ?? '', 'Dias após o vencimento': l.diasAposVencimento ?? '',
      'Situação': (SITUACOES[l.situacao] || {}).rotulo || l.situacao,
    }))
  }
  function exportarExcel() {
    const ws = XLSX.utils.json_to_sheet(linhasExport())
    ws['!cols'] = [24, 12, 16, 14, 16, 16, 18, 22, 18, 20, 22].map(wch => ({ wch }))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Previsto x recebido')
    const nome = String(p.nome || 'projeto').replace(/[^\w\- ]+/g, '').slice(0, 40).trim()
    XLSX.writeFile(wb, `Previsto_x_recebido_${nome}.xlsx`)
  }
  function exportarPdf() {
    const dados = linhasExport()
    const cols = Object.keys(dados[0] || { 'Medição': '' })
    const corpo = dados.map(d => `<tr>${cols.map(c => `<td${typeof d[c] === 'number' ? ' class="n"' : ''}>${typeof d[c] === 'number' && /[Vv]alor/.test(c) ? esc(fmt(d[c])) : esc(d[c])}</td>`).join('')}</tr>`).join('')
    const r = p.recebimentos.resumo
    const w = window.open('', '_blank')
    if (!w) { toast.error('O navegador bloqueou a janela. Libere pop-ups para este site.'); return }
    w.document.write(`<html><head><meta charset="utf-8"><title>Previsto x recebido</title><style>
      body{font-family:Arial,sans-serif;font-size:10px;margin:18px;color:#0F172A}h1{font-size:15px;margin:0 0 4px}p{margin:0 0 6px;color:#475569}
      table{border-collapse:collapse;width:100%;margin-top:8px}th,td{border:1px solid #CBD5E1;padding:3px 5px;text-align:left}th{background:#F1F5F9}td.n{text-align:right;white-space:nowrap}
      tfoot td{font-weight:700;background:#F1F5F9}@page{size:A4 landscape;margin:10mm}</style></head><body>
      <h1>Previsto × recebido: ${esc(p.nome)}</h1>
      <p>${esc(p.cliente)} · ${esc(p.setor || '')} · Responsável: ${esc(p.responsavel || '—')} · ${new Date().toLocaleDateString('pt-BR')}</p>
      <p>Contrato ${esc(fmt(p.valorContrato))} · Recebido (OPP) ${esc(fmt(p.totalRecebido))} · A receber ${esc(fmt(p.saldoReceber))} · Prazo médio após a previsão: ${r.prazoMedioAposPrevisaoDias ?? '—'} dias · após o vencimento: ${r.prazoMedioAposVencimentoDias ?? '—'} dias</p>
      <table><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${corpo}</tbody>
      <tfoot><tr><td>${temFiltroLinha ? 'TOTAL (filtrado)' : 'TOTAL'}</td><td></td><td class="n">${esc(fmt(totais.previsto))}</td><td></td><td></td><td class="n">${esc(fmt(totais.recebido))}</td><td colspan="5"></td></tr></tfoot></table>
      <script>window.onload=function(){window.print()}<\/script></body></html>`)
    w.document.close()
  }

  const Kpi = ({ rotulo, valor, sub, cor }) => (
    <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 12, padding: '12px 16px', minWidth: 150, flex: 1 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: T.text2, textTransform: 'uppercase', letterSpacing: 0.4 }}>{rotulo}</div>
      <div style={{ fontSize: 20, fontWeight: 900, color: cor || T.text1, marginTop: 4 }}>{valor}</div>
      {sub && <div style={{ fontSize: 11, color: T.text2, marginTop: 2 }}>{sub}</div>}
    </div>
  )
  const Th = ({ children, right }) => <th style={{ padding: '10px 12px', fontSize: 11, fontWeight: 700, color: T.text2, textTransform: 'uppercase', textAlign: right ? 'right' : 'left', borderBottom: `1px solid ${T.border}`, whiteSpace: 'nowrap' }}>{children}</th>
  const Td = ({ children, right, bold, cor }) => <td style={{ padding: '10px 12px', fontSize: 13, textAlign: right ? 'right' : 'left', fontWeight: bold ? 800 : 500, color: cor || T.text1, whiteSpace: 'nowrap' }}>{children}</td>
  const Selo = ({ s }) => { const x = SITUACOES[s] || { rotulo: s, bg: '#F1F5F9', cor: '#64748B' }; return <span style={{ padding: '3px 10px', borderRadius: 20, fontSize: 11, fontWeight: 700, background: x.bg, color: x.cor, whiteSpace: 'nowrap' }}>{x.rotulo}</span> }

  return (
    <div className="space-y-4 fade-in">
      {oppIndisponivel && (
        <div style={{ background: '#FEF3C7', border: '1.5px solid #F59E0B', color: '#92400E', borderRadius: 10, padding: '10px 14px', fontSize: 13, fontWeight: 600 }}>
          Não foi possível ler o OPP agora. Os valores recebidos abaixo estão zerados por falha de leitura, e não porque nada foi recebido. Tente de novo em alguns minutos.
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <ScaleIcon style={{ width: 24, height: 24, color: '#7C3AED' }} />
        <h1 className="page-title">Previsto × recebido</h1>
        <span style={{ fontSize: 12, color: T.text2 }}>o que o plano previu por medição contra o que o OPP mostra como recebido</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <button style={btn} onClick={carregar}><ArrowPathIcon style={{ width: 15, height: 15 }} /> Atualizar</button>
          {p && <button style={btn} onClick={exportarExcel} disabled={!linhas.length || oppIndisponivel} title={oppIndisponivel ? 'Indisponível: o OPP não respondeu' : undefined}><ArrowDownTrayIcon style={{ width: 15, height: 15 }} /> Excel</button>}
          {p && <button style={btn} onClick={exportarPdf} disabled={!linhas.length || oppIndisponivel} title={oppIndisponivel ? 'Indisponível: o OPP não respondeu' : undefined}><PrinterIcon style={{ width: 15, height: 15 }} /> PDF</button>}
        </div>
      </div>

      {/* Filtros */}
      <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 12, padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select style={{ ...inp, minWidth: 260, fontWeight: 700 }} value={idSel} onChange={e => setIdSel(e.target.value)}>
          <option value="">Projeto: ver a carteira inteira</option>
          {porProjeto.map(x => <option key={x.id} value={x.id}>{x.nome}</option>)}
        </select>
        <select style={inp} value={fCliente} onChange={e => { setFCliente(e.target.value); setIdSel('') }}><option value="">Cliente: todos</option>{opcoes('cliente').map(o => <option key={o}>{o}</option>)}</select>
        <select style={inp} value={fSetor} onChange={e => { setFSetor(e.target.value); setIdSel('') }}><option value="">Setor: todos</option>{opcoes('setor').map(o => <option key={o}>{o}</option>)}</select>
        <select style={inp} value={fResp} onChange={e => { setFResp(e.target.value); setIdSel('') }}><option value="">Responsável: todos</option>{opcoes('responsavel').map(o => <option key={o}>{o}</option>)}</select>
        {p && <>
        <select style={inp} value={fSituacao} onChange={e => setFSituacao(e.target.value)}>
          <option value="">Situação: todas</option><option value="recebida">Recebida</option><option value="a_receber">A receber</option><option value="atrasada">Atrasada</option><option value="sem_titulo">Sem título no OPP</option>
        </select>
        <span style={{ fontSize: 12, color: T.text2 }}>Prevista de</span><input type="date" style={inp} value={prevDe} onChange={e => setPrevDe(e.target.value)} />
        <span style={{ fontSize: 12, color: T.text2 }}>até</span><input type="date" style={inp} value={prevAte} onChange={e => setPrevAte(e.target.value)} />
        <span style={{ fontSize: 12, color: T.text2 }}>Recebida de</span><input type="date" style={inp} value={recDe} onChange={e => setRecDe(e.target.value)} />
        <span style={{ fontSize: 12, color: T.text2 }}>até</span><input type="date" style={inp} value={recAte} onChange={e => setRecAte(e.target.value)} />
        </>}
        {(fCliente || fSetor || fResp || temFiltroLinha) && <button onClick={limpar} style={{ ...btn, color: '#DC2626', borderColor: '#FEE2E2' }}>Limpar filtros</button>}
      </div>

      {loading ? <div style={{ padding: 40, textAlign: 'center', color: T.text2 }}>Carregando...</div> : !p ? (
        /* Carteira: uma linha por projeto */
        <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 12, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ background: T.cardAlt }}><Th>Projeto</Th><Th>Cliente</Th><Th right>Contrato</Th><Th right>Recebido</Th><Th right>A receber</Th><Th right>% recebido</Th><Th right>Prazo médio após a previsão</Th><Th>Medições</Th></tr></thead>
            <tbody>
              {porProjeto.length === 0 && <tr><td colSpan={8} style={{ padding: 32, textAlign: 'center', color: T.text2 }}>Nenhum projeto com esses filtros</td></tr>}
              {porProjeto.map(x => (
                <tr key={x.id} onClick={() => setIdSel(x.id)} style={{ borderTop: `1px solid ${T.border}`, cursor: 'pointer' }}>
                  <Td bold>{x.nome}</Td><Td>{x.cliente || '—'}</Td><Td right>{fmt(x.valorContrato)}</Td>
                  <Td right cor="#15803D">{fmt(x.totalRecebido)}</Td><Td right>{fmt(x.saldoReceber)}</Td><Td right>{x.percRecebido}%</Td>
                  <Td right>{fDias(x.recebimentos.resumo.prazoMedioAposPrevisaoDias)}</Td>
                  <Td>{x.ccLigado ? `${x.recebimentos.resumo.recebidas} de ${x.recebimentos.resumo.previstas} recebidas` : <span style={{ color: T.text2 }}>sem centro de custo ligado</span>}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        /* Relatório do projeto */
        <div style={{ display: 'grid', gap: 14 }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 900, color: T.text1 }}>{p.nome}</div>
            <div style={{ fontSize: 12, color: T.text2 }}>{[p.cliente, p.setor, p.responsavel && `Responsável: ${p.responsavel}`, p.ccLigado ? 'centro de custo ligado' : 'sem centro de custo ligado'].filter(Boolean).join(' · ')}</div>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <Kpi rotulo="Contrato" valor={fmt(p.valorContrato)} />
            <Kpi rotulo="Recebido (OPP)" valor={fmt(p.totalRecebido)} sub={`${p.percRecebido}% do contrato`} cor="#15803D" />
            <Kpi rotulo="A receber" valor={fmt(p.saldoReceber)} />
            <Kpi rotulo="Prazo médio após a previsão" valor={fDias(p.recebimentos.resumo.prazoMedioAposPrevisaoDias)} sub="entre a data prevista e a baixa" />
            <Kpi rotulo="Prazo médio após o vencimento" valor={fDias(p.recebimentos.resumo.prazoMedioAposVencimentoDias)} sub="entre o vencimento no OPP e a baixa" />
          </div>
          {!p.ccLigado && <div style={{ background: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', borderRadius: 10, padding: '10px 14px', fontSize: 13 }}>Este projeto não tem centro de custo do OPP ligado, então não há como mostrar o que foi recebido por medição.</div>}
          <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 12, overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ background: T.cardAlt }}>
                <Th>Medição</Th><Th right>% prev.</Th><Th right>Valor previsto</Th><Th>Data prevista</Th><Th>Vencimento (OPP)</Th>
                <Th right>Valor recebido</Th><Th>Data do recebimento</Th><Th right>Dias após a previsão</Th><Th right>Dias após o vencimento</Th><Th>Situação</Th>
              </tr></thead>
              <tbody>
                {linhas.length === 0 && <tr><td colSpan={10} style={{ padding: 28, textAlign: 'center', color: T.text2 }}>Nenhuma medição com esses filtros</td></tr>}
                {linhas.map(l => (
                  <tr key={l.ordem} style={{ borderTop: `1px solid ${T.border}` }}>
                    <Td bold>{l.etapa}</Td><Td right>{l.percentualPrevisto ?? '—'}{l.percentualPrevisto != null ? '%' : ''}</Td><Td right>{fmt(l.valorPrevisto)}</Td>
                    <Td>{fD(l.dataPrevista)}</Td><Td>{fD(l.vencimentoOPP)}</Td>
                    <Td right cor="#15803D">{l.valorRecebido != null ? fmt(l.valorRecebido) : '—'}</Td><Td>{fD(l.dataRecebimento)}</Td>
                    <Td right>{fDias(l.diasAposPrevisao)}</Td><Td right>{fDias(l.diasAposVencimento)}</Td>
                    <td style={{ padding: '10px 12px' }}><Selo s={l.situacao} />{l.diferencaValor ? <span title="O valor do título no OPP é diferente do valor previsto no plano" style={{ fontSize: 11, color: '#B45309', marginLeft: 6 }}>título {l.diferencaValor > 0 ? '+' : ''}{fmt(l.diferencaValor)} vs. plano</span> : null}{l.diasEmAtraso ? <span style={{ fontSize: 11, color: '#DC2626', marginLeft: 6 }}>{l.diasEmAtraso} d em atraso</span> : null}</td>
                  </tr>
                ))}
              </tbody>
              {linhas.length > 0 && (
                <tfoot><tr style={{ background: T.cardAlt, borderTop: `2px solid ${T.border}` }}>
                  <Td bold>{temFiltroLinha ? 'Total (filtrado)' : 'Total'}</Td><Td /><Td right bold>{fmt(totais.previsto)}</Td><Td /><Td />
                  <Td right bold cor="#15803D">{fmt(totais.recebido)}</Td><Td /><Td /><Td /><Td />
                </tr></tfoot>
              )}
            </table>
          </div>
          {p.recebimentos.semMedicaoPrevista.length > 0 && (
            <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 12, overflowX: 'auto' }}>
              <div style={{ padding: '10px 12px', fontSize: 12, fontWeight: 800, color: T.text2, textTransform: 'uppercase' }}>Títulos do OPP que não casam com nenhuma medição prevista</div>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr style={{ background: T.cardAlt }}><Th>Descrição no OPP</Th><Th right>Valor</Th><Th>Vencimento</Th><Th>Data do recebimento</Th><Th>Situação</Th></tr></thead>
                <tbody>{p.recebimentos.semMedicaoPrevista.map(t => (
                  <tr key={t.tituloId} style={{ borderTop: `1px solid ${T.border}` }}>
                    <Td>{String(t.descricao).slice(0, 80) || '—'}</Td><Td right>{fmt(t.valor)}</Td><Td>{fD(t.vencimentoOPP)}</Td><Td>{fD(t.dataRecebimento)}</Td><td style={{ padding: '10px 12px' }}><Selo s={t.situacao} /></td>
                  </tr>))}</tbody>
              </table>
            </div>
          )}
          <div style={{ fontSize: 11, color: T.text2 }}>A ligação entre a medição e o título do OPP usa o centro de custo e o valor (tolerância de R$ 1). Conferir os casos em que o valor mudou desde o plano. A data prevista do plano ora é a da medição, ora já é o vencimento; por isso a tela mostra os dois prazos.</div>
        </div>
      )}
    </div>
  )
}
