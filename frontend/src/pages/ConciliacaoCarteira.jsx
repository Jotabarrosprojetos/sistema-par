import { useState, useEffect, useCallback } from 'react'
import { toast } from 'react-hot-toast'
import api from '../utils/api'
import { useTheme } from '../contexts/ThemeContext'
import ListaPadrao from '../components/tabelaPar/ListaPadrao'

// Conciliação da carteira (Beto, 06/12/2026): contrato = recebido + em aberto no OPP + a lançar no OPP, projeto a projeto.
// O Financeiro mantém o OPP até tudo bater; a Diretoria acompanha o que não bate e cobra. Só leitura; nada é estimado.

const R = (v) => (v === null || v === undefined ? '—' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v))
const COR = { 'Conciliado': '#15803D', 'Falta lançar no OPP': '#B45309', 'Lançado acima do contrato': '#B91C1C', 'Sem centro de custo confirmado': '#B91C1C', 'Sem valor de contrato': '#B91C1C' }

export default function ConciliacaoCarteira() {
  const { isDark } = useTheme()
  const c = { card: isDark ? '#1E293B' : '#ffffff', borda: isDark ? '#334155' : '#E2E8F0', texto: isDark ? '#F1F5F9' : '#0F172A', suave: isDark ? '#94A3B8' : '#475569' }
  const [d, setD] = useState(null)
  const [carregando, setCarregando] = useState(false)
  const carregar = useCallback(async (forcar = false) => {
    setCarregando(true)
    try { const r = await api.get('/conciliacao-carteira' + (forcar === true ? '?atualizar=1' : ''), { timeout: 120000 }); setD(r.data) }
    catch (e) { toast.error(e.response?.data?.error || 'Erro ao conciliar a carteira') }
    finally { setCarregando(false) }
  }, [])
  useEffect(() => { carregar() }, [carregar])

  const t = d?.totais
  const colunas = [
    { chave: 'sit', titulo: 'Situação', largura: 210, fixa: true, valor: (l) => l.situacao, render: (l) => <b style={{ color: COR[l.situacao] }}>{l.situacao}</b> },
    { chave: 'nome', titulo: 'Projeto', largura: 300, fixa: true, valor: (l) => l.nome, render: (l) => <b>{l.nome}</b> },
    { chave: 'setor', titulo: 'Setor', largura: 130, valor: (l) => l.setor },
    { chave: 'contrato', titulo: 'Contrato', largura: 150, alinhar: 'right', valor: (l) => l.valorContrato, render: (l) => R(l.valorContrato), exportar: (l) => R(l.valorContrato) },
    { chave: 'rec', titulo: 'Recebido (OPP)', largura: 150, alinhar: 'right', valor: (l) => l.recebido ?? -1, render: (l) => R(l.recebido), exportar: (l) => R(l.recebido) },
    { chave: 'aberto', titulo: 'Em aberto no OPP', largura: 150, alinhar: 'right', valor: (l) => l.emAberto ?? -1, render: (l) => R(l.emAberto), exportar: (l) => R(l.emAberto) },
    { chave: 'lancar', titulo: 'A lançar no OPP', largura: 150, alinhar: 'right', valor: (l) => l.aLancar ?? 0, render: (l) => <b style={{ color: l.aLancar > 1 ? '#B45309' : l.aLancar < -1 ? '#B91C1C' : undefined }}>{R(l.aLancar)}</b>, exportar: (l) => R(l.aLancar) },
    { chave: 'motivo', titulo: 'Por que não bate', largura: 520, valor: (l) => [l.motivo, ...l.alertas].join(' · '), render: (l) => <>{l.situacao === 'Conciliado' ? '' : l.motivo}{l.alertas.map((a) => <span key={a} style={{ display: 'block', color: '#B91C1C', fontSize: 11 }}>{a}</span>)}</>, exportar: (l) => [l.situacao === 'Conciliado' ? '' : l.motivo, ...l.alertas].filter(Boolean).join(' · ') },
  ]

  const COR_ACAO = { 'Cobrar título vencido': '#B91C1C', 'Lançar título no OPP': '#B45309', 'Mudar a O.S. para Atendido': '#1D4ED8', 'Conferir valor': '#B91C1C', 'Corrigir no Par': '#7C3AED' }
  const colunasFila = [
    { chave: 'acao', titulo: 'O que fazer', largura: 230, fixa: true, valor: (l) => l.acao, render: (l) => <b style={{ color: COR_ACAO[l.acao] }}>{l.acao}</b> },
    { chave: 'item', titulo: 'Projeto ou O.S.', largura: 360, fixa: true, valor: (l) => l.item, render: (l) => <b>{l.item}</b> },
    { chave: 'valor', titulo: 'Valor', largura: 150, alinhar: 'right', valor: (l) => l.valor ?? -1, render: (l) => R(l.valor), exportar: (l) => R(l.valor) },
    { chave: 'onde', titulo: 'Onde', largura: 70, valor: (l) => l.onde },
    { chave: 'setor', titulo: 'Setor', largura: 130, valor: (l) => l.setor },
    { chave: 'como', titulo: 'Como resolver', largura: 640, valor: (l) => l.oQueFazer },
  ]

  return (
    <div style={{ maxWidth: 1400, margin: '0 auto', paddingBottom: 40 }}>
      <h1 style={{ fontSize: 24, fontWeight: 900, color: c.texto, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Conciliação da carteira</h1>
      <p style={{ fontSize: 13, color: c.suave, marginBottom: 12 }}>
        Contrato = recebido + em aberto no OPP + a lançar no OPP. Todo projeto com trabalho em execução e valor a receber precisa ter o título lançado no OPP.
        O Financeiro mantém o OPP até a linha fechar; a Diretoria acompanha o que não bate. Só leitura: nada é estimado nem gravado.
      </p>
      <button onClick={() => carregar(true)} disabled={carregando} style={{ padding: '7px 14px', borderRadius: 8, border: '1.5px solid #7C3AED', background: '#EDE9FE', color: '#7C3AED', fontWeight: 700, fontSize: 12, cursor: 'pointer', marginBottom: 12 }}>{carregando ? 'Lendo o OPP...' : 'Atualizar do OPP'}</button>
      {d?.avisos?.map((a) => <div key={a} style={{ background: '#FEF3C7', border: '1px solid #F59E0B', color: '#92400E', borderRadius: 10, padding: '8px 12px', fontSize: 13, marginBottom: 10 }}>{a}</div>)}
      {!d || !t ? <div style={{ color: c.suave, fontSize: 13 }}>{carregando ? 'Lendo o OPP...' : 'Sem conciliação agora. Confira o OPP; nada foi estimado.'}</div> : (
        <>
          <section style={{ marginBottom: 20 }}>
            <h2 style={{ fontSize: 18, fontWeight: 900, color: c.texto, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 4 }}>O que fazer agora ({d.fila ? d.fila.total : 0})</h2>
            <p style={{ fontSize: 13, color: c.suave, marginBottom: 10 }}>Cada linha é uma pendência do Financeiro, com a ação e o lugar onde se resolve. Quando a lista zerar, o OPP e o Par estão batendo. Projetos e ordens de serviço aparecem juntos; o filtro "Onde" separa o que se faz no OPP do que se corrige no Par.</p>
            {!d.fila ? <div style={{ color: c.suave, fontSize: 13 }}>Sem a fila agora.</div> : (
              <ListaPadrao idTela="conciliacao-fila" titulo="O que fazer agora" nomeArquivo="Conciliacao_o_que_fazer" linhas={d.fila.itens} colunas={colunasFila}
                chaveLinha={(l) => l.chave} vazio="Nada a ajustar: o OPP e o Par estão batendo." alturaMax="560px" busca={(l) => [l.item, l.acao, l.setor, l.oQueFazer].join(' ')} textoBusca="Buscar projeto, O.S., cliente ou ação"
                setorGet={(l) => l.setor}
                selecoes={[{ chave: 'acao', rotulo: 'O que fazer', get: (l) => l.acao }, { chave: 'onde', rotulo: 'Onde', get: (l) => l.onde }, { chave: 'tipo', rotulo: 'Tipo', get: (l) => l.tipo }]}
                cards={(ls) => ['Cobrar título vencido', 'Lançar título no OPP', 'Mudar a O.S. para Atendido', 'Conferir valor', 'Corrigir no Par'].map((s) => ({ rotulo: s, valor: ls.filter((l) => l.acao === s).length, sub: s === 'Cobrar título vencido' ? R(ls.filter((l) => l.acao === s).reduce((x, l) => x + (l.valor || 0), 0)) : undefined, tom: ls.some((l) => l.acao === s) ? 'critico' : 'ok', filtro: (l) => l.acao === s }))} />
            )}
          </section>
          <details style={{ background: c.card, border: `1px solid ${c.borda}`, borderRadius: 14, padding: 16, marginBottom: 16 }}>
            <summary style={{ fontWeight: 800, color: c.texto, cursor: 'pointer' }}>Como a conta fecha: carteira inteira ({t.projetos} projetos aprovados)</summary>
            <table style={{ fontSize: 14, borderCollapse: 'collapse' }}>
              <tbody>
                <tr><td style={{ padding: '3px 16px 3px 0' }}>Contratos conferidos ({t.projetos - t.semConferencia.projetos} projetos)</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{R(t.contratoConferido)}</td></tr>
                <tr><td style={{ padding: '3px 16px 3px 0' }}>− Recebido (pago no OPP)</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{R(t.recebido)}</td></tr>
                <tr><td style={{ padding: '3px 16px 3px 0' }}>− Em aberto no OPP (títulos lançados{t.vencido > 0 ? `, dos quais ${R(t.vencido)} vencidos` : ''})</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{R(t.emAberto)}</td></tr>
                <tr><td style={{ padding: '3px 16px 3px 0', color: '#B45309' }}>− A lançar no OPP (contrato sem título)</td><td style={{ textAlign: 'right', fontWeight: 700, color: '#B45309' }}>{R(t.faltaLancar)}</td></tr>
                <tr><td style={{ padding: '3px 16px 3px 0', color: '#B91C1C' }}>+ Lançado acima do contrato</td><td style={{ textAlign: 'right', fontWeight: 700, color: '#B91C1C' }}>{R(t.excesso)}</td></tr>
                <tr><td style={{ padding: '3px 16px 3px 0' }}>± Diferenças de até R$ 1,00</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{R(t.diferencaMinima)}</td></tr>
                <tr><td style={{ padding: '6px 16px 3px 0', borderTop: `1px solid ${c.borda}`, fontWeight: 800 }}>Fecha?</td><td style={{ padding: '6px 0 3px', borderTop: `1px solid ${c.borda}`, textAlign: 'right', fontWeight: 800, color: t.fecha ? '#15803D' : '#B91C1C' }}>{t.fecha ? 'Sim' : 'Não: erro de cálculo, avise o desenvolvimento'}</td></tr>
                <tr><td style={{ padding: '10px 16px 3px 0', color: '#B91C1C' }}>Sem conferência (sem centro de custo confirmado ou sem valor): {t.semConferencia.projetos} projeto(s)</td><td style={{ padding: '10px 0 3px', textAlign: 'right', fontWeight: 700, color: '#B91C1C' }}>{R(t.semConferencia.valor)}</td></tr>
              </tbody>
            </table>
          </details>
          <h2 style={{ fontSize: 18, fontWeight: 900, color: c.texto, textTransform: 'uppercase', letterSpacing: '0.04em', margin: '8px 0 4px' }}>Todos os projetos da carteira</h2>
          <p style={{ fontSize: 13, color: c.suave, marginBottom: 10 }}>A conferência projeto a projeto, inclusive os que já batem. As pendências daqui também estão na lista "O que fazer agora".</p>
          <ListaPadrao idTela="conciliacao-carteira" titulo="Conciliação da carteira" nomeArquivo="Conciliacao_da_carteira" linhas={d.linhas} colunas={colunas}
            chaveLinha={(l) => l.idProjeto} vazio="Nenhum projeto na carteira aprovada." alturaMax="620px" busca={(l) => [l.nome, l.setor, l.situacao, l.motivo].join(' ')} textoBusca="Buscar projeto, setor ou situação"
            setorGet={(l) => l.setor}
            selecoes={[{ chave: 'sit', rotulo: 'Situação', get: (l) => l.situacao }]}
            cards={(ls) => [
              { rotulo: 'Não batem', valor: ls.filter((l) => l.situacao !== 'Conciliado').length, tom: ls.some((l) => l.situacao !== 'Conciliado') ? 'critico' : 'ok', filtro: (l) => l.situacao !== 'Conciliado' },
              { rotulo: 'Falta lançar no OPP', valor: ls.filter((l) => l.situacao === 'Falta lançar no OPP').length, sub: R(ls.filter((l) => l.aLancar > 1).reduce((s, l) => s + l.aLancar, 0)), filtro: (l) => l.situacao === 'Falta lançar no OPP' },
              { rotulo: 'Lançado acima do contrato', valor: ls.filter((l) => l.situacao === 'Lançado acima do contrato').length, filtro: (l) => l.situacao === 'Lançado acima do contrato' },
              { rotulo: 'Sem centro de custo / sem valor', valor: ls.filter((l) => ['Sem centro de custo confirmado', 'Sem valor de contrato'].includes(l.situacao)).length, filtro: (l) => ['Sem centro de custo confirmado', 'Sem valor de contrato'].includes(l.situacao) },
              { rotulo: 'Com título vencido', valor: ls.filter((l) => l.vencido > 0).length, sub: R(ls.reduce((s, l) => s + (l.vencido || 0), 0)), filtro: (l) => l.vencido > 0 },
              { rotulo: 'Conciliados', valor: ls.filter((l) => l.situacao === 'Conciliado').length, tom: 'ok', filtro: (l) => l.situacao === 'Conciliado' },
            ]} />
        </>
      )}
      <p style={{ fontSize: 12, color: c.suave, marginTop: 12 }}>Fonte: títulos de contas a receber do OPP, pelo centro de custo confirmado no plano aprovado. Lido do OPP às {d ? new Date(d.lidoEm || d.geradoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Fortaleza' }) : '—'}; {d ? d.titulosLidos : 0} títulos lidos. O Par guarda a leitura por até 15 minutos; "Atualizar do OPP" lê de novo agora.</p>
    </div>
  )
}
