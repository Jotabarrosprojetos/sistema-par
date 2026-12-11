import { useState, useEffect, useCallback } from 'react'
import { toast } from 'react-hot-toast'
import api from '../utils/api'
import { useTheme } from '../contexts/ThemeContext'
import { Link } from 'react-router-dom'
import { reais, dataBR, mesBR } from '../utils/reuniaoFormat'

// Reunião da diretoria (Beto, 01/12/2026): os blocos que a diretoria olha toda semana, lidos do OPP e do Par.
// Diretoria e Financeiro abrem (o Financeiro só lê e imprime). Nenhum número é estimado: se o OPP falhar, o aviso aparece no topo e o bloco fica vazio.

function cores(isDark) {
  return {
    bg: isDark ? '#0F172A' : '#F8FAFC', card: isDark ? '#1E293B' : '#ffffff', borda: isDark ? '#334155' : '#E2E8F0',
    texto: isDark ? '#F1F5F9' : '#0F172A', suave: isDark ? '#94A3B8' : '#475569', fraco: isDark ? '#64748B' : '#94A3B8',
    ok: '#15803D', ruim: '#B91C1C', alerta: '#B45309', destaque: '#7C3AED',
  }
}

// Blocos 1 a 4 recolhem com um clique (começam abertos); o balanço do mês seguinte não recolhe.
function Bloco({ titulo, subtitulo, c, children, fixo = false }) {
  const [aberto, setAberto] = useState(true)
  const mostra = fixo || aberto
  return (
    <section style={{ background: c.card, border: `1px solid ${c.borda}`, borderRadius: 14, marginBottom: 18, overflow: 'hidden' }}>
      <div onClick={fixo ? undefined : () => setAberto((a) => !a)} style={{ padding: '14px 20px', borderBottom: mostra ? `1px solid ${c.borda}` : 'none', cursor: fixo ? 'default' : 'pointer' }}>
        <div style={{ fontWeight: 800, fontSize: 15, color: c.texto }}>{!fixo && <span style={{ color: c.suave, marginRight: 8 }}>{aberto ? '▾' : '▸'}</span>}{titulo}</div>
        {subtitulo && <div style={{ fontSize: 12, color: c.suave, marginTop: 2 }}>{subtitulo}</div>}
      </div>
      {mostra && <div style={{ padding: '14px 20px' }}>{children}</div>}
    </section>
  )
}

function Kpi({ rotulo, valor, sub, cor, c }) {
  return (
    <div style={{ flex: '1 1 190px', background: c.card, border: `1px solid ${c.borda}`, borderRadius: 12, padding: '12px 16px' }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: c.fraco, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{rotulo}</div>
      <div style={{ fontSize: 22, fontWeight: 800, color: cor || c.texto, marginTop: 4 }}>{valor}</div>
      {sub && <div style={{ fontSize: 12, color: c.suave, marginTop: 2 }}>{sub}</div>}
    </div>
  )
}

function Tabela({ colunas, linhas, c, vazio = 'Nada neste bloco.' }) {
  if (!linhas.length) return <div style={{ fontSize: 13, color: c.suave }}>{vazio}</div>
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead><tr style={{ textAlign: 'left', color: c.fraco }}>{colunas.map((k) => <th key={k.t} style={{ padding: '6px 8px', textAlign: k.dir ? 'right' : 'left', whiteSpace: 'nowrap' }}>{k.t}</th>)}</tr></thead>
        <tbody>
          {linhas.map((l, i) => (
            <tr key={l.chave || i} style={{ borderTop: `1px solid ${c.borda}`, color: c.texto, background: l.destaque ? (c.bg) : 'transparent' }}>
              {colunas.map((k) => <td key={k.t} style={{ padding: '6px 8px', textAlign: k.dir ? 'right' : 'left', fontWeight: k.forte ? 700 : 400, color: k.cor ? k.cor(l) : undefined }}>{k.f(l)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function ReuniaoDiretoria() {
  const { isDark } = useTheme()
  const c = cores(isDark)
  const [painel, setPainel] = useState(null)
  const [carregando, setCarregando] = useState(true)
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [aba, setAba] = useState('periodo')
  const [aberto, setAberto] = useState({})

  const carregar = useCallback(async (opcoes = {}) => {
    setCarregando(true)
    try {
      const params = new URLSearchParams()
      if (opcoes.de ?? de) params.set('de', opcoes.de ?? de)
      if (opcoes.ate ?? ate) params.set('ate', opcoes.ate ?? ate)
      if (opcoes.atualizar) params.set('atualizar', '1')
      const r = await api.get(`/diretoria/reuniao?${params.toString()}`, { timeout: 120000 })
      setPainel(r.data)
      if (!de && !ate) { setDe(r.data.periodo.de); setAte(r.data.periodo.ate) }
    } catch (e) {
      toast.error(e.response?.data?.error || 'Erro ao montar o painel da reunião')
    } finally { setCarregando(false) }
  }, [de, ate])

  useEffect(() => { carregar() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function periodoDias(n) {
    if (!painel) return
    const base = new Date(painel.hoje + 'T00:00:00Z')
    const fim = new Date(base.getTime() + (n - 1) * 86400000).toISOString().slice(0, 10)
    setDe(painel.hoje); setAte(fim)
    carregar({ de: painel.hoje, ate: fim })
  }

  return (
    <div style={{ maxWidth: 1180, margin: '0 auto', paddingBottom: 40 }}>
      <style>{'.so-imprime{display:none} @media print { .so-imprime{display:block !important} .nao-imprime{display:none !important} body{background:#fff !important} }'}</style>
      {painel && (
        <div className="so-imprime" style={{ marginBottom: 16, color: '#0F172A' }}>
          <div style={{ fontWeight: 900, fontSize: 18 }}>PAUTAS REUNIÃO ADM · {dataBR(painel.hoje)}</div>
          <div style={{ fontSize: 13, marginTop: 4 }}>Participantes: Paulo, Cláudio, Roberto. Período do relatório: {dataBR(painel.periodo.de)} a {dataBR(painel.periodo.ate)}.</div>
          <ol style={{ fontSize: 13, marginTop: 6 }}><li><b>Financeiro</b> (saldos, contas a pagar, contas a receber, entregas da semana{painel.ultimaReuniaoDoMes ? ', balanço do mês seguinte' : ''}).</li><li>Aprovação da lista de pagamentos (documento próprio, em Pagamentos da semana).</li></ol>
        </div>
      )}
      <div className="nao-imprime" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 14, marginBottom: 16 }}>
        <div>
          <h1 style={{ fontSize: 24, fontWeight: 900, color: c.texto, margin: 0, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Reunião da Diretoria</h1>
          <div style={{ fontSize: 13, color: c.suave, marginTop: 4 }}>
            {painel ? <>Hoje, {dataBR(painel.hoje)}. Lido do OPP às {new Date(painel.fonte?.opp?.lidoEm || painel.geradoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.</> : 'Carregando...'}
          </div>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <label style={{ fontSize: 12, color: c.suave }}>De <input type="date" value={de} onChange={(e) => setDe(e.target.value)} style={{ marginLeft: 4, padding: '6px 8px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto }} /></label>
          <label style={{ fontSize: 12, color: c.suave }}>até <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} style={{ marginLeft: 4, padding: '6px 8px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto }} /></label>
          <button onClick={() => carregar({ de, ate })} disabled={carregando} style={botao(c, true)}>Aplicar período</button>
          <button onClick={() => periodoDias(7)} disabled={carregando || !painel} style={botao(c)}>1 semana</button>
          <button onClick={() => periodoDias(14)} disabled={carregando || !painel} style={botao(c)}>2 semanas</button>
          <button onClick={() => carregar({ de, ate, atualizar: true })} disabled={carregando} style={botao(c)}>{carregando ? 'Lendo o OPP...' : 'Atualizar do OPP'}</button>
          <button onClick={() => window.print()} disabled={!painel} style={botao(c, true)}>Preparar reunião (imprimir / salvar PDF)</button>
          <Link to="/pagamentos" style={{ ...botao(c), textDecoration: 'none', display: 'inline-block' }}>Pagamentos para decisão</Link>
        </div>
      </div>

      {painel?.avisos?.map((a, i) => (
        <div key={i} style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B', borderRadius: 10, padding: '10px 14px', fontSize: 13, fontWeight: 600, marginBottom: 12 }}>{a}</div>
      ))}

      {carregando && !painel && <div style={{ color: c.suave, padding: 40, textAlign: 'center' }}>Lendo o OPP, pode levar alguns segundos...</div>}

      {painel && <PainelView painel={painel} c={c} aba={aba} setAba={setAba} aberto={aberto} setAberto={setAberto} de={de} ate={ate} carregar={carregar} />}
    </div>
  )
}

/** O painel em si, separado da página para poder ser desenhado em teste sem rede. */
export function PainelView({ painel, c, aba, setAba, aberto, setAberto, de, ate, carregar }) {
  const p = painel.pagar
  const rc = painel.receber
  const so = painel.saldosOpp
  const [filtroCliente, setFiltroCliente] = useState('')
  const [filtroNF, setFiltroNF] = useState('ambos') // com NF = o texto do título traz o número da NF (faturado); sem NF = a faturar. Validado com dado real em 10/12/2026: n_documento_rec do OPP é "OS - parcela", não a NF
  const [setorEntregas, setSetorEntregas] = useState('')
  const termo = filtroCliente.trim().toLowerCase()
  const casaCliente = (nome) => !termo || String(nome || '').toLowerCase().includes(termo)
  return (
    <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
            <Kpi c={c} rotulo={`A pagar ${dataBR(painel.periodo.de)} a ${dataBR(painel.periodo.ate)}`} valor={p ? reais(p.totais.noPeriodo) : '—'} sub={p ? `${p.totais.qtdNoPeriodo} título(s)` : ''} />
            <Kpi c={c} rotulo="Atrasado a pagar" valor={p ? reais(p.totais.atrasadas) : '—'} cor={p && p.totais.atrasadas > 0 ? c.ruim : undefined} sub={p ? `${p.totais.qtdAtrasadas} título(s)` : ''} />
            <Kpi c={c} rotulo="A pagar no mês inteiro" valor={p ? reais(p.totais.mesInteiro) : '—'} />
            <Kpi c={c} rotulo="A receber atrasado" valor={rc ? reais(rc.totais.atrasado) : '—'} cor={rc && rc.totais.atrasado > 0 ? c.ruim : undefined} sub={rc ? `${rc.totais.clientesAtrasados} cliente(s), ${rc.totais.qtdAtrasado} título(s)` : ''} />
            <Kpi c={c} rotulo="A receber no período" valor={rc ? reais(rc.totais.noPeriodo) : '—'} cor={c.ok} />
            <Kpi c={c} rotulo="Saldo das contas (OPP)" valor={so ? reais(so.totalCentavos) : '—'} cor={so && so.totalCentavos < 0 ? c.ruim : undefined} sub={so ? `${so.contas.filter((b) => !b.fora).length} conta(s) na soma (sem cartão, investimentos, Inter e Fundo Fixo), lido às ${new Date(so.lidoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Fortaleza' })}` : 'sem leitura do OPP'} />
          </div>

          <Bloco c={c} titulo="1. Saldos" subtitulo="Contas bancárias lidas direto do OPP (saldo = entradas menos saídas lançadas). A aplicação aparece aqui quando o Financeiro a mantém atualizada no app do OPP (todo dia). Ninguém lança saldo no Par.">
            {so ? (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, marginBottom: 14 }}>
                <thead><tr><th style={{ textAlign: 'left', padding: 6 }}>Conta</th><th style={{ textAlign: 'right', padding: 6 }}>Saldo</th></tr></thead>
                <tbody>
                  {so.contas.filter((b) => !b.fora).map((b) => <tr key={b.id || b.nome}><td style={{ padding: 6 }}>{b.nome}</td><td style={{ padding: 6, textAlign: 'right', color: b.saldoCentavos < 0 ? c.ruim : undefined }}>{reais(b.saldoCentavos)}</td></tr>)}
                  <tr><td style={{ padding: 6, fontWeight: 700 }}>Total que conta (sem cartão, investimentos, Inter e Fundo Fixo)</td><td style={{ padding: 6, textAlign: 'right', fontWeight: 700 }}>{reais(so.totalCentavos)}</td></tr>
                  {so.contas.filter((b) => b.fora).map((b) => <tr key={b.id || b.nome}><td style={{ padding: 6, fontStyle: 'italic' }}>{b.nome} (fora da soma: {b.motivoFora || 'a fatura já está nas contas a pagar'})</td><td style={{ padding: 6, textAlign: 'right', fontStyle: 'italic', color: b.saldoCentavos < 0 ? c.ruim : undefined }}>{reais(b.saldoCentavos)}</td></tr>)}
                </tbody>
              </table>
            ) : <div style={{ color: c.ruim, fontSize: 13, marginBottom: 12 }}>Sem leitura dos saldos no OPP agora. Confira no OPP; nada foi estimado.</div>}
          </Bloco>

          <Bloco c={c} titulo="2. Contas a pagar" subtitulo={`Fora da lista: ${painel.fonte?.opp?.ignorados?.join(', ') || 'nada'}. Valor em aberto (baixa parcial já descontada).`}>
            {!p ? <div style={{ color: c.ruim, fontSize: 13 }}>Sem leitura do OPP.</div> : (
              <>
                <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                  <button onClick={() => setAba('periodo')} style={botao(c, aba === 'periodo')}>No período ({p.totais.qtdNoPeriodo})</button>
                  <button onClick={() => setAba('atrasadas')} style={botao(c, aba === 'atrasadas')}>Atrasadas ({p.totais.qtdAtrasadas})</button>
                  {p.totais.qtdAntesDoPeriodo > 0 && <button onClick={() => setAba('antes')} style={botao(c, aba === 'antes')}>Vencem antes do período ({p.totais.qtdAntesDoPeriodo})</button>}
                </div>
                {aba === 'antes' ? (
                  <>
                    <div style={{ fontSize: 12, color: c.suave, marginBottom: 6 }}>O período escolhido começa depois de hoje. Estes vencem entre hoje e o início dele ({reais(p.totais.antesDoPeriodo)}).</div>
                    <Tabela c={c} linhas={p.antesDoPeriodo} colunas={COLUNAS_PAGAR} />
                  </>
                ) : aba === 'periodo' ? (
                  p.porDia.length === 0 ? <div style={{ fontSize: 13, color: c.suave }}>Nada vence neste período.</div> :
                  p.porDia.map((g) => (
                    <div key={g.data} style={{ marginBottom: 14 }}>
                      <div style={{ fontWeight: 700, fontSize: 13, color: c.texto, marginBottom: 4 }}>{dataBR(g.data)} <span style={{ color: c.suave, fontWeight: 600 }}>· subtotal {reais(g.total)}</span></div>
                      <Tabela c={c} linhas={g.itens} colunas={COLUNAS_PAGAR} />
                    </div>
                  ))
                ) : (
                  <Tabela c={c} linhas={p.atrasadas} colunas={[...COLUNAS_PAGAR, { t: 'Dias de atraso', f: (t) => `${t.diasAtraso} dias`, dir: true, cor: () => c.ruim }]} vazio="Nada atrasado a pagar." />
                )}
              </>
            )}
          </Bloco>

          <Bloco c={c} titulo="3. Contas a receber" subtitulo="O período na frente, com a soma no fim; depois o atrasado agrupado por cliente (clique para abrir os títulos).">
            <input value={filtroCliente} onChange={(e) => setFiltroCliente(e.target.value)} placeholder="Filtrar por cliente" style={{ padding: '7px 12px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto, fontSize: 13, width: 260, marginBottom: 10 }} />
            <select value={filtroNF} onChange={(e) => setFiltroNF(e.target.value)} title="Faturado = o texto do título traz o número da nota (ex.: NF_Nº 417). A faturar = sem número de nota (ex.: MEDIÇÃO*, ou NF_Nº sem número)." style={{ padding: '7px 12px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto, fontSize: 13, marginLeft: 8, marginBottom: 10 }}>
              <option value="ambos">Todos</option><option value="com">Faturado</option><option value="sem">A faturar</option>
            </select>
            {!rc ? <div style={{ color: c.ruim, fontSize: 13 }}>Sem leitura do OPP.</div> : (() => {
              const casaNF = (t) => filtroNF === 'ambos' || (filtroNF === 'com') === !!String(t.nrNF || '').trim()
              // Faturado = o texto do título traz o número da NF (mesma regra do filtro); a faturar = sem número. Pedido do Beto, 11/12/2026.
              const divide = (itens) => itens.reduce((r, t) => (String(t.nrNF || '').trim() ? { ...r, fat: r.fat + t.aberto, qFat: r.qFat + 1 } : { ...r, afat: r.afat + t.aberto, qAfat: r.qAfat + 1 }), { fat: 0, afat: 0, qFat: 0, qAfat: 0 })
              const Divisao = ({ d, tam = 12 }) => <span style={{ fontSize: tam, color: c.suave }}>Faturado <b style={{ color: '#15803D' }}>{reais(d.fat)}</b> ({d.qFat}) · A faturar <b style={{ color: '#B45309' }}>{reais(d.afat)}</b> ({d.qAfat})</span>
              const grupos = rc.atrasadoPorCliente.map((g) => { const itens = g.itens.filter(casaNF); return { ...g, itens, qtd: itens.length, total: itens.reduce((t, x) => t + x.aberto, 0) } }).filter((g) => g.qtd > 0 && casaCliente(g.cliente)).sort((x, y) => y.total - x.total)
              const totalAtrasado = grupos.reduce((t, g) => t + g.total, 0)
              const noPeriodo = rc.noPeriodo.filter((t) => casaNF(t) && casaCliente(t.parte))
              const totalPeriodo = noPeriodo.reduce((t, x) => t + x.aberto, 0)
              return (
                <>
                  <div style={{ fontWeight: 700, fontSize: 13, color: c.texto, margin: '6px 0' }}>A vencer no período ({dataBR(painel.periodo.de)} a {dataBR(painel.periodo.ate)})</div>
                  <Tabela c={c} linhas={noPeriodo} colunas={COLUNAS_RECEBER} vazio="Nada vence neste período." />
                  <div style={{ textAlign: 'right', fontWeight: 800, color: c.texto, margin: '8px 0 4px' }}>Soma do período: {reais(totalPeriodo)} ({noPeriodo.length} título(s))<div><Divisao d={divide(noPeriodo)} tam={13} /></div></div>

                  <div style={{ fontWeight: 700, fontSize: 13, color: c.texto, margin: '20px 0 8px' }}>Atrasado, por cliente</div>
                  <div style={{ display: 'inline-block', border: `1px solid ${c.borda}`, borderRadius: 10, padding: '8px 14px', marginBottom: 8 }}>
                    <div style={{ fontSize: 12, color: c.suave }}>Total atrasado no filtro</div>
                    <div style={{ fontSize: 20, fontWeight: 800, color: c.ruim }}>{reais(totalAtrasado)}</div>
                    <div style={{ fontSize: 12, color: c.suave }}>{grupos.reduce((t, g) => t + g.qtd, 0)} título(s) · {grupos.length} cliente(s)</div>
                    <div style={{ marginTop: 4 }}><Divisao d={divide(grupos.flatMap((g) => g.itens))} /></div>
                  </div>
                  {grupos.length === 0 ? <div style={{ fontSize: 13, color: c.suave }}>Nada atrasado{termo ? ' para este cliente' : ''}.</div> : grupos.map((g) => (
                    <div key={g.cliente} style={{ borderTop: `1px solid ${c.borda}`, padding: '8px 0' }}>
                      <div onClick={() => setAberto((a) => ({ ...a, [g.cliente]: !a[g.cliente] }))} style={{ display: 'flex', gap: 12, cursor: 'pointer', alignItems: 'center', color: c.texto }}>
                        <span style={{ fontWeight: 700, flex: 1 }}>{aberto[g.cliente] ? '▾' : '▸'} {g.cliente}</span>
                        <span style={{ fontSize: 12, color: c.suave }}>{g.qtd} título(s) · mais antigo há {Math.max(...g.itens.map((x) => x.diasAtraso || 0))} dias</span>
                        <span style={{ fontWeight: 800, color: c.ruim, minWidth: 120, textAlign: 'right' }}>{reais(g.total)}</span>
                      </div>
                      <div style={{ marginTop: 2, paddingLeft: 16 }}><Divisao d={divide(g.itens)} /></div>
                      {aberto[g.cliente] && <div style={{ marginTop: 8 }}><Tabela c={c} linhas={g.itens} colunas={COLUNAS_RECEBER} /></div>}
                    </div>
                  ))}
                  <div style={{ fontWeight: 700, fontSize: 13, color: c.texto, margin: '16px 0 6px' }}>Próximos meses (a vencer, sem o filtro de NF)</div>
                  <Tabela c={c} linhas={rc.proximosMeses.map((m) => ({ chave: m.mes, mes: m.mes, total: m.total }))} colunas={[{ t: 'Mês', f: (m) => mesBR(m.mes) }, { t: 'A receber', f: (m) => reais(m.total), dir: true, forte: true }]} />
                </>
              )
            })()}
          </Bloco>

          <Bloco c={c} titulo="4. Empréstimos e financiamentos" subtitulo="Contas a pagar em aberto das categorias de empréstimo e financiamento no OPP: parcelas que faltam e saldo da dívida (soma do que falta pagar).">
            {!painel.financiamentos ? <div style={{ color: c.ruim, fontSize: 13 }}>Sem leitura do OPP.</div> : (() => {
              const f = painel.financiamentos
              return (
                <>
                  <div style={{ display: 'inline-block', border: `1px solid ${c.borda}`, borderRadius: 10, padding: '8px 14px', marginBottom: 8 }}>
                    <div style={{ fontSize: 12, color: c.suave }}>Saldo total da dívida</div>
                    <div style={{ fontSize: 20, fontWeight: 800, color: c.texto }}>{reais(f.totais.saldo)}</div>
                    <div style={{ fontSize: 12, color: c.suave }}>{f.totais.parcelasFaltando} parcela(s) · {f.totais.dividas} dívida(s)</div>
                  </div>
                  <Tabela c={c} linhas={f.lista.map((g) => ({ ...g, chave: `${g.credor}|${g.categoria}` }))} vazio={`Nenhuma conta em aberto com categoria que tenha: ${f.termos.join(', ') || '(nenhum termo)'}.`} colunas={[
                    { t: 'Credor', f: (g) => g.credor },
                    { t: 'Categoria', f: (g) => g.categoria },
                    { t: 'Parcelas que faltam', f: (g) => g.parcelasFaltando + (g.atrasadas ? ` (${g.atrasadas} atrasada(s))` : ''), dir: true },
                    { t: 'Próxima', f: (g) => `${dataBR(g.proximoVencimento)} · ${reais(g.valorProximaParcela)}` },
                    { t: 'Última parcela', f: (g) => dataBR(g.ultimoVencimento) },
                    { t: 'Saldo da dívida', f: (g) => reais(g.saldo), dir: true, forte: true },
                  ]} />
                  <details style={{ marginTop: 10, fontSize: 12, color: c.suave }}>
                    <summary style={{ cursor: 'pointer' }}>Conferir as categorias lidas do OPP (para ver se alguma dívida ficou de fora)</summary>
                    <div style={{ marginTop: 6 }}>Entram as categorias que contêm: {f.termos.join(', ')}.</div>
                    <Tabela c={c} linhas={f.categoriasVistas.map((x) => ({ ...x, chave: x.categoria }))} colunas={[{ t: 'Categoria', f: (x) => x.categoria }, { t: 'Títulos', f: (x) => x.qtd, dir: true }, { t: 'Em aberto', f: (x) => reais(x.total), dir: true }]} />
                  </details>
                </>
              )
            })()}
          </Bloco>

          <Bloco c={c} titulo="5. Entregas e medições da semana" subtitulo="Do cronograma do Par e do ClickUp: para cada setor intensificar o que tem a entregar e a cobrar.">
            {!painel.entregas ? <div style={{ color: c.ruim, fontSize: 13 }}>Sem leitura das medições.</div> : <EntregasPorSetor c={c} entregas={painel.entregas} setor={setorEntregas} setSetor={setSetorEntregas} />}
          </Bloco>

          {painel.proximoMes && (
            <Bloco fixo c={c} titulo={`6. Balanço do mês seguinte (${mesBR(painel.proximoMes.mes)})`} subtitulo={painel.ultimaReuniaoDoMes ? 'Última reunião do mês: planejamento do mês que vem.' : 'Adiantado: a última reunião do mês traz este balanço em destaque.'}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                <Kpi c={c} rotulo="A pagar" valor={reais(painel.proximoMes.pagar)} sub={`${painel.proximoMes.qtdPagar} título(s)`} />
                <Kpi c={c} rotulo="A receber" valor={reais(painel.proximoMes.receber)} sub={`${painel.proximoMes.qtdReceber} título(s)`} cor={c.ok} />
                <Kpi c={c} rotulo="Saldo previsto do mês" valor={reais(painel.proximoMes.saldo)} cor={painel.proximoMes.saldo < 0 ? c.ruim : c.ok} />
              </div>
            </Bloco>
          )}
          <div style={{ fontSize: 11, color: c.fraco }}>
            Fonte OPP: {painel.fonte?.opp ? `${painel.fonte.opp.aPagarLidos} a pagar e ${painel.fonte.opp.aReceberLidos} a receber lidos (janelas ${painel.fonte.opp.janelas.pagar[0]} a ${painel.fonte.opp.janelas.pagar[1]} e ${painel.fonte.opp.janelas.receber[0]} a ${painel.fonte.opp.janelas.receber[1]}).` : 'indisponível.'} Só Diretoria e Financeiro veem esta tela.
          </div>
    </>
  )
}

const SEM_SETOR = 'Sem setor cadastrado'
/** Agrupa as linhas por setor (ordem alfabética, "sem setor" por último). */
export function agruparPorSetor(linhas) {
  const mapa = new Map()
  for (const l of linhas) { const k = l.setor || SEM_SETOR; if (!mapa.has(k)) mapa.set(k, []); mapa.get(k).push(l) }
  return [...mapa.entries()].sort((a, b) => (a[0] === SEM_SETOR) - (b[0] === SEM_SETOR) || a[0].localeCompare(b[0])).map(([setor, itens]) => ({ setor, itens }))
}

// Entregas e medições da semana: por padrão agrupadas por setor, com as atrasadas e as da semana dentro de cada um.
function EntregasPorSetor({ c, entregas, setor, setSetor }) {
  const setores = agruparPorSetor([...entregas.naSemana, ...entregas.atrasadas]).map((g) => g.setor)
  const filtra = (l) => !setor || (l.setor || SEM_SETOR) === setor
  const semana = agruparPorSetor(entregas.naSemana.filter(filtra))
  const atrasadas = agruparPorSetor(entregas.atrasadas.filter(filtra))
  const nomes = [...new Set([...semana, ...atrasadas].map((g) => g.setor))].sort((a, b) => (a === SEM_SETOR) - (b === SEM_SETOR) || a.localeCompare(b))
  const colunasAtraso = [...COLUNAS_ENTREGAS, { t: 'Atraso', f: (m) => `${m.diasAtraso} dias`, dir: true, cor: () => c.ruim }]
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        <button onClick={() => setSetor('')} style={botao(c, !setor)}>Todos os setores</button>
        {setores.map((s) => <button key={s} onClick={() => setSetor(s)} style={botao(c, setor === s)}>{s}</button>)}
      </div>
      {nomes.length === 0 && <div style={{ fontSize: 13, color: c.suave }}>Nenhuma medição prevista neste período.</div>}
      {nomes.map((nome) => {
        const doSetor = (grupos) => (grupos.find((g) => g.setor === nome) || { itens: [] }).itens
        const sem = doSetor(semana); const atr = doSetor(atrasadas)
        return (
          <div key={nome} style={{ marginBottom: 16 }}>
            <div style={{ fontWeight: 800, fontSize: 14, color: c.texto, borderBottom: `1px solid ${c.borda}`, paddingBottom: 4, marginBottom: 8 }}>{nome} <span style={{ fontWeight: 500, fontSize: 12, color: c.suave }}>· {sem.length} na semana · {atr.length} atrasada(s)</span></div>
            {sem.length > 0 && <Tabela c={c} linhas={sem} colunas={COLUNAS_ENTREGAS} />}
            {atr.length > 0 && (
              <>
                <div style={{ fontWeight: 700, fontSize: 13, color: c.ruim, margin: '10px 0 6px' }}>Atrasadas ({atr.length})</div>
                <Tabela c={c} linhas={atr} colunas={colunasAtraso} />
              </>
            )}
          </div>
        )
      })}
    </>
  )
}

function botao(c, ativo) {
  return { padding: '7px 14px', borderRadius: 8, border: `1.5px solid ${ativo ? c.destaque : c.borda}`, background: ativo ? '#EDE9FE' : c.card, color: ativo ? c.destaque : c.texto, fontWeight: 700, fontSize: 12, cursor: 'pointer' }
}
const COLUNAS_PAGAR = [
  { t: 'Vencimento', f: (t) => dataBR(t.vencimento) },
  { t: 'Fornecedor', f: (t) => t.parte, forte: true },
  { t: 'Descrição', f: (t) => [t.descricao, t.observacao].filter(Boolean).join(' · ') },
  { t: 'Em aberto', f: (t) => reais(t.aberto), dir: true, forte: true },
]
const COLUNAS_RECEBER = [
  { t: 'Vencimento', f: (t) => dataBR(t.vencimento) },
  { t: 'Cliente', f: (t) => t.parte },
  { t: 'Título', f: (t) => [t.descricao, t.observacao].filter(Boolean).join(' · ') },
  { t: 'Atraso', f: (t) => (t.diasAtraso ? `${t.diasAtraso} dias` : '—'), dir: true },
  { t: 'Em aberto', f: (t) => reais(t.aberto), dir: true, forte: true },
]
const COLUNAS_ENTREGAS = [
  { t: 'Previsão', f: (m) => dataBR(m.previsao) },
  { t: 'Projeto', f: (m) => m.projeto, forte: true },
  { t: 'Medição', f: (m) => m.etapa },
  { t: 'Físico', f: (m) => m.statusFisico || '—' },
  { t: 'Valor', f: (m) => reais(m.valorCentavos), dir: true, forte: true },
]
