import { useState, useEffect, useCallback, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'react-hot-toast'
import api from '../utils/api'
import { useTheme } from '../contexts/ThemeContext'
import ListaPadrao from '../components/tabelaPar/ListaPadrao'
import { BotaoPar } from '../components/tabelaPar/ui'
import { reais, dataBR } from '../utils/reuniaoFormat'

// Autorizações de pagamento (excepcionais), Beto 02/12/2026: lista do que o usuário pode ver, pedido novo (quem tem a marca de
// encaminhar, só sem lista aberta) e a verificação do documento (número e código, exige login).

export default function Autorizacoes() {
  const { isDark } = useTheme()
  const navigate = useNavigate()
  const c = { card: isDark ? '#1E293B' : '#ffffff', borda: isDark ? '#334155' : '#E2E8F0', texto: isDark ? '#F1F5F9' : '#0F172A', suave: isDark ? '#94A3B8' : '#475569', ruim: '#B91C1C' }
  const [dados, setDados] = useState(null)
  const [cand, setCand] = useState(null)
  const [escolhido, setEscolhido] = useState('')
  const [motivo, setMotivo] = useState('')
  const [categoria, setCategoria] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [lendo, setLendo] = useState(false)
  const enviando = useRef(false)
  const [num, setNum] = useState('')
  const [cod, setCod] = useState('')
  const [verif, setVerif] = useState(null)

  const carregar = useCallback(() => api.get('/autorizacoes').then((r) => setDados(r.data)).catch(() => setDados({ autorizacoes: [], permissoes: {} })), [])
  useEffect(() => { carregar() }, [carregar])
  async function abrirPedido() {
    if (lendo) return
    setLendo(true)
    try { const r = await api.get('/autorizacoes/candidatos', { timeout: 120000 }); setCand(r.data) } catch (e) { toast.error(e.response?.data?.error || (e.code === 'ECONNABORTED' ? 'O OPP demorou demais para responder. Tente de novo em instantes.' : 'Erro ao ler os pagamentos do OPP')) } finally { setLendo(false) }
  }
  async function pedir() {
    if (enviando.current) return
    if (!escolhido) return toast.error('Escolha o pagamento.')
    if (!categoria) return toast.error('Escolha a categoria do motivo.')
    if (motivo.trim().length < 10) return toast.error('Complete com o texto livre explicando o motivo (mínimo 10 caracteres).')
    enviando.current = true; setOcupado(true)
    try {
      let confirma = false
      for (let tentativa = 0; tentativa < 2; tentativa++) {
        try {
          const r = await api.post('/autorizacoes', { idTitulo: escolhido, motivo, categoriaMotivo: categoria, confirmaReaparecido: confirma })
          toast.success('Autorização solicitada.'); navigate(`/autorizacoes/${r.data.id}`); return
        } catch (e) {
          const d = e.response?.data
          // a trava só solta no fim: o segundo envio, depois da confirmação, roda com o botão ainda travado
          if (d?.codigo === 'REAPARECE' && !confirma && window.confirm(`ATENÇÃO: ${d.aviso}

Solicitar mesmo assim?`)) { confirma = true; continue }
          if (d?.codigo !== 'REAPARECE') toast.error(d?.error || 'Erro ao solicitar')
          return
        }
      }
    } finally { enviando.current = false; setOcupado(false) }
  }
  async function verificar() {
    try { const r = await api.get('/autorizacoes/verificar', { params: { numero: num, codigo: cod } }); setVerif(r.data) } catch (e) { setVerif({ confere: false, motivo: e.response?.data?.error || 'Erro ao verificar' }) }
  }

  const colunasAut = [
    { chave: 'numero', titulo: 'Número', largura: 190, fixa: true, valor: (a) => a.numero || '', render: (a) => <b>{a.numero}</b> },
    { chave: 'forn', titulo: 'Fornecedor', largura: 280, valor: (a) => a.fornecedor || '' },
    { chave: 'valor', titulo: 'Valor', largura: 150, alinhar: 'right', valor: (a) => a.valorCentavos || 0, render: (a) => <b>{reais(a.valorCentavos)}</b>, exportar: (a) => reais(a.valorCentavos) },
    { chave: 'venc', titulo: 'Vencimento', largura: 130, valor: (a) => a.vencimento || '', render: (a) => dataBR(a.vencimento), exportar: (a) => dataBR(a.vencimento) },
    { chave: 'status', titulo: 'Status', largura: 200, valor: (a) => a.status || '' },
  ]
  if (!dados) return <div style={{ padding: 24, color: c.suave }}>Carregando…</div>
  const caixa = { background: c.card, border: `1px solid ${c.borda}`, borderRadius: 12, padding: 16, marginBottom: 12 }
  const campo = { padding: 8, borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto }
  return (
    <div className="par-espaco">
      <h2 style={{ margin: '0 0 4px', color: c.texto }}>Autorizações de pagamento</h2>
      <p style={{ marginTop: 0, fontSize: 13, color: c.suave }}>Pagamento excepcional, um por vez, só quando não há lista aberta. O Financeiro baixa o documento em PDF depois de encaminhado.</p>

      {dados.permissoes?.encaminha && (
        <div style={caixa}>
          <b style={{ color: c.texto }}>Solicitar uma autorização</b>
          {!cand && <div style={{ marginTop: 8 }}><BotaoPar variante="primario" onClick={abrirPedido}>{lendo ? 'Lendo o OPP, pode levar até 1 minuto...' : 'Escolher o pagamento'}</BotaoPar></div>}
          {cand?.listaAberta && !cand.listaAberta.liberada && <div style={{ marginTop: 8, color: c.ruim, fontSize: 13 }}>Há uma lista aberta ({cand.listaAberta.status}). Conclua ou cancele a lista antes: <Link to={`/pagamentos/${cand.listaAberta.id}`}>abrir a lista</Link>.</div>}
          {cand?.regraLivre && <div style={{ marginTop: 8, color: c.suave, fontSize: 13 }}>Período de teste: a solicitação excepcional está liberada, com ou sem lista aberta, até a primeira semana de fevereiro. Escolha a categoria e explique o motivo: os dados servirão para avaliar a regra.{cand.listaAberta ? ` Há uma lista aberta (${cand.listaAberta.status}); não escolha um pagamento que esteja encaminhado nela.` : ''}</div>}
          {cand && (!cand.listaAberta || cand.listaAberta.liberada) && (
            <div style={{ marginTop: 8, display: 'grid', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12, color: c.suave }}>
                <button type="button" disabled={ocupado || lendo} onClick={abrirPedido} style={{ padding: '5px 12px', borderRadius: 8, border: `1px solid ${c.borda}`, background: 'transparent', color: c.texto, cursor: 'pointer', fontWeight: 600 }}>{lendo ? 'Lendo o OPP...' : 'Atualizar do OPP'}</button>
                {cand.lidoEm && <span>Lido do OPP em {new Date(cand.lidoEm).toLocaleString('pt-BR')}</span>}
              </div>
              {cand.truncado && <div style={{ color: c.ruim, fontSize: 13 }}>A leitura do OPP pode estar incompleta. Avise o desenvolvimento.</div>}
              <select value={escolhido} onChange={(e) => setEscolhido(e.target.value)} style={campo}>
                <option value="">— escolha o pagamento em aberto —</option>
                {cand.titulos.map((t) => <option key={t.id} value={t.id} disabled={t.emAutorizacao}>{dataBR(t.vencimento)} · {t.fornecedor} · {reais(t.valorCentavos)}{t.emAutorizacao ? ' (já em autorização)' : ''}</option>)}
              </select>
              <select value={categoria} onChange={(e) => setCategoria(e.target.value)} style={campo} aria-label="Categoria do motivo">
                <option value="">— categoria do motivo —</option>
                {(cand.motivos || []).map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              <textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={3} placeholder="Complemento obrigatório: explique exatamente o motivo desta solicitação (mínimo 10 caracteres)" style={campo} />
              <div><button disabled={ocupado} onClick={() => pedir()} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: '#15803D', color: '#fff', cursor: ocupado ? 'wait' : 'pointer' }}>{ocupado ? 'Enviando...' : 'Solicitar autorização'}</button></div>
            </div>
          )}
        </div>
      )}

      <div style={caixa}>
        <b style={{ color: c.texto }}>Autorizações</b>
        <div style={{ marginTop: 10 }}>
          <ListaPadrao idTela="autorizacoes" titulo="Autorizações de pagamento" nomeArquivo="Autorizacoes_de_pagamento" linhas={dados.autorizacoes} colunas={colunasAut}
            chaveLinha={(a) => a.id} onLinhaClick={(a) => navigate('/autorizacoes/' + a.id)} vazio="Nenhuma autorização para você ver."
            busca={(a) => [a.numero, a.fornecedor, a.status].join(' ')} textoBusca="Buscar número, fornecedor ou status"
            selecoes={[{ chave: 'forn', rotulo: 'Fornecedor', get: (a) => a.fornecedor }]}
            chips={[{ chave: 'st', rotulo: 'Status', get: (a) => a.status, ocultos: ['Cancelada'] }]} /* cancelada só aparece quando a pessoa marca (Beto, 14/12/2026) */
            agrupar={[{ rotulo: 'Status', get: (a) => a.status || 'Sem status' }, { rotulo: 'Fornecedor', get: (a) => a.fornecedor || 'Sem fornecedor' }]}
            cards={(ls) => [{ rotulo: 'Autorizações no filtro', valor: ls.length }, { rotulo: 'Valor', valor: reais(ls.reduce((a, x) => a + (x.valorCentavos || 0), 0)) }]} />
        </div>
      </div>

      <div style={caixa}>
        <b style={{ color: c.texto }}>Verificar documento</b>
        <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input value={num} onChange={(e) => setNum(e.target.value)} placeholder="Número (AUT-XXXXXXXX)" style={campo} />
          <input value={cod} onChange={(e) => setCod(e.target.value)} placeholder="Código de autenticidade" style={{ ...campo, minWidth: 280 }} />
          <button onClick={verificar} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: '#1E3A8A', color: '#fff', cursor: 'pointer' }}>Verificar</button>
        </div>
        {verif && <div style={{ marginTop: 8, fontWeight: 600, color: verif.confere ? '#15803D' : c.ruim }}>{verif.confere ? 'O documento CONFERE com o que está gravado.' : `NÃO confere. ${verif.motivo || ''}`}</div>}
      </div>
    </div>
  )
}
