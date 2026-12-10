import { useState, useEffect, useCallback, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'react-hot-toast'
import api from '../utils/api'
import { useTheme } from '../contexts/ThemeContext'
import { reais, dataBR, somaCentavos } from '../utils/reuniaoFormat'
import ListaPadrao from '../components/tabelaPar/ListaPadrao'
import SomasSelecao from '../components/SomasSelecao'

// Pagamentos da semana (Beto, 01/12/2026): quem tem a permissão de encaminhar marca o que vai para a aprovação; todos os envolvidos
// veem as listas a que têm direito. A decisão e o documento final estão em ListaPagamento.jsx.

export default function Pagamentos() {
  const { isDark } = useTheme()
  const navigate = useNavigate()
  const c = { card: isDark ? '#1E293B' : '#ffffff', borda: isDark ? '#334155' : '#E2E8F0', texto: isDark ? '#F1F5F9' : '#0F172A', suave: isDark ? '#94A3B8' : '#475569', fraco: isDark ? '#64748B' : '#94A3B8', ruim: '#B91C1C' }
  const [dados, setDados] = useState(null)
  const [cand, setCand] = useState(null)
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [marcados, setMarcados] = useState({}) // id -> { parte, aberto, vencimento }: guarda o título para a soma valer mesmo fora do filtro atual
  const [verListas, setVerListas] = useState('vigentes')
  const [obs, setObs] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const enviando = useRef(false) // trava imediata contra duplo clique (o estado só muda no próximo desenho)

  const carregarListas = useCallback(() => api.get('/pagamentos/listas').then((r) => setDados(r.data)).catch(() => setDados({ listas: [], permissoes: {} })), [])
  const carregarCand = useCallback(async (o = {}) => {
    try {
      const p = new URLSearchParams(); if (o.de ?? de) p.set('de', o.de ?? de); if (o.ate ?? ate) p.set('ate', o.ate ?? ate); if (o.atualizar) p.set('atualizar', '1')
      const r = await api.get(`/pagamentos/candidatos?${p}`, { timeout: 120000 })
      setCand(r.data); if (!de && !ate) { setDe(r.data.periodo.de); setAte(r.data.periodo.ate) }
    } catch (e) { toast.error(e.response?.data?.error || 'Erro ao ler os pagamentos do OPP') }
  }, [de, ate])
  useEffect(() => { carregarListas() }, [carregarListas])
  useEffect(() => { if (dados?.permissoes?.encaminha) carregarCand() }, [dados?.permissoes?.encaminha]) // eslint-disable-line react-hooks/exhaustive-deps

  const todos = cand ? [...cand.pagar.noPeriodo, ...cand.pagar.atrasadas] : []
  const ids = Object.keys(marcados).filter((k) => marcados[k])
  const totalMarcado = somaCentavos(ids.map((k) => marcados[k].aberto || 0))
  const idsVisiveis = new Set(todos.map((t) => String(t.id)))
  const foraDoFiltro = ids.filter((k) => !idsVisiveis.has(String(k)))
  const totalFora = somaCentavos(foraDoFiltro.map((k) => marcados[k].aberto || 0))
  const dadosMarca = (t) => ({ parte: t.parte, aberto: t.aberto, vencimento: t.vencimento })
  function aplicarFiltro(o) {
    // a seleção NÃO se perde ao mudar o filtro; avisa quando há marcados que saem da tela
    if (ids.length) toast(`${ids.length} pagamento(s) continuam marcados (${reais(totalMarcado)}), mesmo os que saírem da tela com o novo filtro.`, { icon: 'ℹ️', duration: 6000 })
    carregarCand(o)
  }

  async function encaminhar() {
    if (!ids.length) return toast.error('Marque ao menos um pagamento.')
    if (!window.confirm(`Encaminhar ${ids.length} pagamento(s), ${reais(totalMarcado)}, para a aprovação da diretoria?`)) return
    if (enviando.current) return
    enviando.current = true
    setOcupado(true)
    try {
      let confirma = false
      for (let tentativa = 0; tentativa < 2; tentativa++) {
        try {
          const r = await api.post('/pagamentos/listas', { de: cand.periodo.de, ate: cand.periodo.ate, ids, observacao: obs, confirmaReaparecidos: confirma })
          toast.success('Lista encaminhada.'); navigate(`/pagamentos/${r.data.id}`); return
        } catch (e) {
          const d = e.response?.data
          if (d?.codigo === 'REAPARECE' && !confirma) {
            const linhas = d.itens.map((i) => `• ${i.fornecedor} (${reais(i.valorCentavos)})`).join(', ')
            const texto = `ATENÇÃO: estes pagamentos já foram autorizados numa lista anterior e continuam em aberto no OPP:

${linhas}

Confirme com o Financeiro se a baixa ficou pendente. Encaminhar mesmo assim?`
            if (!window.confirm(texto)) return
            confirma = true
          } else { toast.error(d?.error || 'Erro ao encaminhar'); return }
        }
      }
    } finally { enviando.current = false; setOcupado(false) }
  }

  const colunasCand = [
    { chave: 'marca', titulo: 'Marcar', largura: 80, ordenavel: false, semExportar: true, fixa: true,
      render: (t) => <input type="checkbox" aria-label="Marcar pagamento" checked={!!marcados[t.id]} onClick={(e) => e.stopPropagation()} onChange={(e) => setMarcados((m) => { const n = { ...m }; if (e.target.checked) n[t.id] = dadosMarca(t); else delete n[t.id]; return n })} /> },
    { chave: 'venc', titulo: 'Vencimento', largura: 190, valor: (t) => t.vencimento || '',
      render: (t) => <>{dataBR(t.vencimento)}{t.diasAtraso ? <span style={{ color: '#A4262C', fontSize: 11 }}> ({t.diasAtraso}d atraso)</span> : null}</>,
      exportar: (t) => dataBR(t.vencimento) + (t.diasAtraso ? ' (' + t.diasAtraso + 'd atraso)' : '') },
    { chave: 'parte', titulo: 'Fornecedor', largura: 260, fixa: true, valor: (t) => t.parte || '', render: (t) => <b>{t.parte}</b> },
    { chave: 'desc', titulo: 'Descrição', largura: 380, valor: (t) => [t.descricao, t.observacao].filter(Boolean).join(' · '),
      render: (t) => <>{[t.descricao, t.observacao].filter(Boolean).join(' · ')}{cand?.avisos?.[t.id] ? <span style={{ marginLeft: 6, fontSize: 11, fontWeight: 700, color: cand.avisos[t.id].tipo === 'REAPARECE_APROVADO' ? '#A4262C' : '#8A5A00' }}>{cand.avisos[t.id].texto}</span> : null}</> ,
      exportar: (t) => [t.descricao, t.observacao].filter(Boolean).join(' · ') },
    { chave: 'categoria', titulo: 'Categoria', largura: 170, valor: (t) => t.categoria || '' },
    { chave: 'centro', titulo: 'Centro de custo', largura: 230, valor: (t) => t.centroCusto || '' },
    { chave: 'cliente', titulo: 'Cliente', largura: 200, valor: (t) => t.cliente || '' },
    { chave: 'setor', titulo: 'Setor', largura: 140, valor: (t) => t.setor || '' },
    { chave: 'aberto', titulo: 'Valor em aberto', largura: 150, alinhar: 'right', valor: (t) => t.aberto || 0, render: (t) => <b>{reais(t.aberto)}</b>, exportar: (t) => reais(t.aberto) },
  ]
  const colunasListas = [
    { chave: 'periodo', titulo: 'Período', largura: 220, fixa: true, valor: (l) => l.periodo.de, render: (l) => dataBR(l.periodo.de) + ' a ' + dataBR(l.periodo.ate), exportar: (l) => dataBR(l.periodo.de) + ' a ' + dataBR(l.periodo.ate) },
    { chave: 'criada', titulo: 'Criada por', largura: 200, valor: (l) => l.criadaPor || '' },
    { chave: 'status', titulo: 'Status', largura: 200, valor: (l) => l.status || '', render: (l) => <b>{l.status}</b> },
    { chave: 'itens', titulo: 'Itens', largura: 90, alinhar: 'right', valor: (l) => l.qtdItens || 0 },
    { chave: 'aprov', titulo: 'Aprovado', largura: 160, alinhar: 'right', valor: (l) => l.totais.aprovadoCentavos || 0, render: (l) => <b>{reais(l.totais.aprovadoCentavos)}</b>, exportar: (l) => reais(l.totais.aprovadoCentavos) },
    { chave: 'abrir', titulo: 'Abrir', largura: 90, ordenavel: false, semExportar: true, render: (l) => <Link to={'/pagamentos/' + l.id} onClick={(e) => e.stopPropagation()} style={{ color: '#5B4B8A', fontWeight: 700 }}>Abrir</Link> },
  ]

  const botao = (ativo) => ({ padding: '7px 14px', borderRadius: 8, border: `1.5px solid ${ativo ? '#7C3AED' : c.borda}`, background: ativo ? '#EDE9FE' : c.card, color: ativo ? '#7C3AED' : c.texto, fontWeight: 700, fontSize: 12, cursor: 'pointer' })
  const perm = dados?.permissoes || {}

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto', paddingBottom: 40 }}>
      <h1 style={{ fontSize: 24, fontWeight: 900, color: c.texto, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Pagamentos da semana</h1>
      <p style={{ fontSize: 13, color: c.suave, marginBottom: 16 }}>Quem tem a permissão de encaminhar marca os pagamentos; a diretoria decide item a item. O Diretor Administrativo dá a ciência quando a lista vem do Financeiro.</p>

      {perm.encaminha && (
        <section style={{ background: c.card, border: `1px solid ${c.borda}`, borderRadius: 14, padding: 18, marginBottom: 20 }}>
          <div style={{ fontWeight: 800, color: c.texto, marginBottom: 10 }}>Encaminhar pagamentos para aprovação</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 12 }}>
            <label style={{ fontSize: 12, color: c.suave }}>De <input type="date" value={de} onChange={(e) => setDe(e.target.value)} style={{ marginLeft: 4, padding: '6px 8px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto }} /></label>
            <label style={{ fontSize: 12, color: c.suave }}>até <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} style={{ marginLeft: 4, padding: '6px 8px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto }} /></label>
            <button onClick={() => aplicarFiltro({ de, ate })} style={botao(true)}>Aplicar período</button>
            <button onClick={() => aplicarFiltro({ de, ate, atualizar: true })} style={botao()}>Atualizar do OPP</button>
          </div>
          {cand?.listaAberta && (
            <div style={{ background: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', borderRadius: 10, padding: '10px 14px', fontSize: 13, fontWeight: 600, marginBottom: 12 }}>
              Já existe uma lista aberta ({cand.listaAberta.status}), criada em {dataBR(String(cand.listaAberta.criadaEm || '').slice(0, 10))}. Só uma lista fica aberta por vez: <Link to={`/pagamentos/${cand.listaAberta.id}`} style={{ color: '#7C3AED' }}>abra essa lista</Link> e conclua ou cancele antes de montar outra.
            </div>
          )}
          {!cand ? <div style={{ color: c.suave, fontSize: 13 }}>Lendo o OPP...</div> : (
            <>
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <button onClick={() => setMarcados((m) => ({ ...m, ...Object.fromEntries(cand.pagar.noPeriodo.map((t) => [t.id, dadosMarca(t)])) }))} style={botao()}>Marcar tudo do período</button>
                <button onClick={() => setMarcados({})} style={botao()}>Limpar marcas</button>
              </div>
              <ListaPadrao idTela="pagamentos-candidatos" titulo="Pagamentos em aberto no OPP" nomeArquivo="Pagamentos_em_aberto" linhas={todos} colunas={colunasCand}
                chaveLinha={(t) => t.id} vazio="Nada em aberto neste período." alturaMax="420px" busca={(t) => [t.parte, t.descricao, t.observacao].join(' ')} textoBusca="Buscar fornecedor ou descrição"
                selecoes={[
                  { chave: 'forn', rotulo: 'Fornecedor', get: (t) => t.parte },
                  { chave: 'categoria', rotulo: 'Categoria', get: (t) => t.categoria },
                  { chave: 'centro', rotulo: 'Centro de custo', get: (t) => t.centroCusto },
                  { chave: 'cliente', rotulo: 'Cliente', get: (t) => t.cliente },
                  { chave: 'setor', rotulo: 'Setor', get: (t) => t.setor },
                ]}
                agrupar={[
                  { rotulo: 'Fornecedor', get: (t) => t.parte || 'Sem fornecedor' },
                  { rotulo: 'Categoria', get: (t) => t.categoria || 'Sem informação' },
                  { rotulo: 'Centro de custo', get: (t) => t.centroCusto || 'Sem informação' },
                  { rotulo: 'Cliente', get: (t) => t.cliente || 'Sem informação' },
                  { rotulo: 'Setor', get: (t) => t.setor || 'Sem informação' },
                ]}
                cards={(ls) => [
                  { rotulo: 'Em aberto no filtro', valor: ls.length, sub: reais(somaCentavos(ls.map((t) => t.aberto))) },
                  { rotulo: 'Atrasados', valor: ls.filter((t) => t.diasAtraso > 0).length, tom: ls.some((t) => t.diasAtraso > 0) ? 'critico' : undefined, sub: reais(somaCentavos(ls.filter((t) => t.diasAtraso > 0).map((t) => t.aberto))), filtro: (t) => t.diasAtraso > 0 },
                  { rotulo: 'Marcados para encaminhar', valor: ids.length, sub: reais(totalMarcado), filtro: (t) => !!marcados[t.id] },
                ]} />
              {foraDoFiltro.length > 0 && (
                <div style={{ background: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', borderRadius: 10, padding: '8px 12px', fontSize: 13, marginTop: 8 }}>
                  {foraDoFiltro.length} pagamento(s) marcado(s) estão fora do filtro atual e não aparecem na tabela ({reais(totalFora)}). Continuam na seleção e vão para a lista:{' '}
                  {foraDoFiltro.slice(0, 5).map((k) => `${marcados[k].parte} (${dataBR(marcados[k].vencimento)})`).join('; ')}{foraDoFiltro.length > 5 ? '…' : ''}.{' '}
                  <button onClick={() => setMarcados((m) => { const n = { ...m }; foraDoFiltro.forEach((k) => delete n[k]); return n })} style={{ ...botao(), padding: '3px 10px' }}>Desmarcar os que estão fora</button>
                </div>
              )}
              <SomasSelecao c={c} solicitadoCentavos={somaCentavos(todos.map((t) => t.aberto)) + totalFora} selecionadoCentavos={totalMarcado} qtdSolicitado={todos.length + foraDoFiltro.length} qtdSelecionado={ids.length} />
              <input value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Observação para a diretoria (opcional)" style={{ width: '100%', boxSizing: 'border-box', marginTop: 10, padding: '8px 10px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto }} />
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}>
                <button disabled={ocupado || !ids.length || !!cand.listaAberta} onClick={encaminhar} style={botao(true)}>{ocupado ? 'Enviando...' : `Encaminhar ${ids.length} pagamento(s)`}</button>
                <span style={{ fontSize: 13, color: c.suave }}>Marcado: <b style={{ color: c.texto }}>{reais(totalMarcado)}</b>. O que você não marcar aparece para a diretoria, à parte.</span>
              </div>
            </>
          )}
        </section>
      )}

      <section style={{ background: c.card, border: `1px solid ${c.borda}`, borderRadius: 14, padding: 18 }}>
        <div style={{ fontWeight: 800, color: c.texto, marginBottom: 10 }}>Listas</div>
        <div role="group" aria-label="Situação das listas" style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
          {[['vigentes', 'Vigentes'], ['canceladas', 'Canceladas'], ['todas', 'Ambas']].map(([k, r]) => <button key={k} onClick={() => setVerListas(k)} aria-pressed={verListas === k} style={botao(verListas === k)}>{r}</button>)}
        </div>
        {!dados ? <div style={{ color: c.suave, fontSize: 13 }}>Carregando...</div> : dados.listas.length === 0 ? <div style={{ color: c.suave, fontSize: 13 }}>Nenhuma lista para você ainda.</div> : (
          <ListaPadrao idTela="pagamentos-listas" titulo="Listas de pagamento" nomeArquivo="Listas_de_pagamento" linhas={dados.listas.filter((l) => verListas === 'todas' || (verListas === 'canceladas') === (l.status === 'Cancelada'))} colunas={colunasListas} chaveLinha={(l) => l.id}
            onLinhaClick={(l) => navigate('/pagamentos/' + l.id)} busca={(l) => [l.criadaPor, l.status].join(' ')} textoBusca="Buscar por quem criou ou status"
            selecoes={[{ chave: 'status', rotulo: 'Status', get: (l) => l.status }]}
            cards={(ls) => [
              { rotulo: 'Listas no filtro', valor: ls.length },
              { rotulo: 'Aprovado nas listas', valor: reais(somaCentavos(ls.map((l) => l.totais.aprovadoCentavos))), tom: 'ok' },
            ]} />
        )}
      </section>
    </div>
  )
}
