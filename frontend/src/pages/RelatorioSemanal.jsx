// Relatório semanal (PO, Diretoria, Financeiro): Aprovações e Medições em atraso ou a vencer em 15 dias,
// por setor e agrupadas por cliente; planejamentos parados; problemas limpados que continuam; cadastro. (05/12/2026)
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'react-hot-toast'
import api from '../utils/api'
import { DocumentChartBarIcon } from '@heroicons/react/24/outline'
import ExportarRelatorioSemanal from '../components/relatorioSemanal/ExportarRelatorioSemanal'
import EvolucaoSemanal from '../components/relatorioSemanal/EvolucaoSemanal'
import { BotaoPar, ChipPar, CardsResumo, BlocoPar, useTokens, COR } from '../components/tabelaPar/ui'

const dataBR = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10).split('-').reverse().join('/') : String(v || ''))
const textoDias = (d) => (d < 0 ? `${-d} dia(s) de atraso` : d === 0 ? 'vence hoje' : `vence em ${d} dia(s)`)
const ROTULO_TIPO = {
  SEM_RESPONSAVEL: 'sem responsável', SEM_FASE: 'sem fase', SEM_CLIENTE: 'sem cliente', SEM_TEMPO_ESTIMADO: 'sem estimativa',
  TAREFA_SEM_PRAZO: 'sem prazo', PRAZO_NAO_DEFINIDO: 'prazo não definido', DATA_INICIAL_NAO_DEFINIDA: 'sem data inicial',
  EAP_TAREFA_GRANDE: 'tarefa grande', DAILY_SCRUM_PENDENTE: 'Daily Scrum', PAR_PLANEJAMENTO_ATRASADO: 'planejamento atrasado',
  TAREFA_NAO_INICIADA: 'não iniciada', TAREFA_ATRASADA: 'tarefa atrasada', VINCULO_OPP_INCOMPLETO: 'vínculo OPP incompleto',
}

// Uma lista plana alimenta a tela e o Excel/PDF.
const achatar = (grupos) => grupos.flatMap((s) => s.clientes.flatMap((c) => c.itens.map((i) => ({ setor: s.setor, cliente: c.cliente, ...i }))))
const COLUNAS_MARCO = [
  { chave: 'setor', titulo: 'Setor', largura: 90 }, { chave: 'cliente', titulo: 'Cliente', largura: 150 }, { chave: 'projeto', titulo: 'Projeto', largura: 220 },
  { chave: 'tarefa', titulo: 'Tarefa', largura: 220 }, { chave: 'vencimento', titulo: 'Vencimento', largura: 90, valor: (l) => dataBR(l.vencimento) },
  { chave: 'situacao', titulo: 'Situação', largura: 120, valor: (l) => `${l.situacao}: ${textoDias(l.dias)}` },
  { chave: 'responsavel', titulo: 'Responsável', largura: 130 },
]

const COLUNAS_PLANEJAMENTO = [
  { chave: 'projeto', titulo: 'Projeto', largura: 260 }, { chave: 'setor', titulo: 'Setor', largura: 100 },
  { chave: 'cliente', titulo: 'Cliente', largura: 160 }, { chave: 'situacao', titulo: 'Situação', largura: 140 },
]
const COLUNAS_PERSISTENTE = [
  { chave: 'projeto', titulo: 'Projeto', largura: 240 }, { chave: 'mensagem', titulo: 'Alerta', largura: 320 },
  { chave: 'limpado', titulo: 'Limpado', largura: 200, valor: (l) => `em ${dataBR(l.limpadoDesde)}${l.limpadoPor ? ` por ${l.limpadoPor}` : ''}` },
  { chave: 'semanas', titulo: 'Há quanto tempo', largura: 110, valor: (l) => `${l.semanas}ª semana` },
]
const COLUNAS_CADASTRO = [
  { chave: 'projeto', titulo: 'Projeto', largura: 260 }, { chave: 'setor', titulo: 'Setor', largura: 100 },
  { chave: 'pendencias', titulo: 'Pendências', largura: 300, valor: (l) => Object.entries(l.porTipo).map(([k2, n]) => `${n} ${ROTULO_TIPO[k2] || k2}`).join(', ') },
  { chave: 'total', titulo: 'Total', largura: 60, alinhar: 'right' },
]
const semSetor = 'Sem setor'
const doSetor = (setor) => (x) => !setor || (x.setor || semSetor) === setor

// Quantas tarefas há nos grupos (setor > cliente > itens) e quantas estão atrasadas.
const contar = (grupos) => grupos.reduce((r, s) => s.clientes.reduce((r2, c) => c.itens.reduce((r3, i) => ({ total: r3.total + 1, atrasadas: r3.atrasadas + (i.dias < 0 ? 1 : 0) }), r2), r), { total: 0, atrasadas: 0 })
const itens = (n) => `${n} ${n === 1 ? 'item' : 'itens'}`

function Vazio({ texto }) {
  const t = useTokens()
  return <div style={{ fontSize: 13, color: t.cinza, padding: '8px 0' }}>{texto}</div>
}

function Marcos({ grupos, vazio }) {
  const t = useTokens()
  if (!grupos.length) return <Vazio texto={vazio} />
  return grupos.map((s) => (
    <div key={s.setor} style={{ marginTop: 10 }}>
      <div style={{ fontWeight: 800, fontSize: 13, color: COR.acao, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{s.setor}</div>
      {s.clientes.map((c) => (
        <div key={c.cliente} style={{ margin: '8px 0 0 10px' }}>
          <div style={{ fontWeight: 700, fontSize: 13, color: t.texto }}>{c.cliente} <span style={{ color: t.cinza, fontWeight: 600 }}>({c.itens.length})</span></div>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, marginTop: 4 }}>
            <tbody>
              {c.itens.map((i, k) => (
                <tr key={k} style={{ borderTop: `1px solid ${t.borda}` }}>
                  <td style={{ padding: '5px 8px', color: t.texto }}>{i.projeto}</td>
                  <td style={{ padding: '5px 8px', color: t.texto }}>{i.link ? <a href={i.link} target="_blank" rel="noreferrer" style={{ color: COR.acao }}>{i.tarefa}</a> : i.tarefa}</td>
                  <td style={{ padding: '5px 8px', color: t.cinza, whiteSpace: 'nowrap' }}>{dataBR(i.vencimento)}</td>
                  <td style={{ padding: '5px 8px', whiteSpace: 'nowrap', fontWeight: 700, color: i.dias < 0 ? COR.vermelho : COR.ambar }}>{textoDias(i.dias)}</td>
                  <td style={{ padding: '5px 8px', color: t.cinza }}>{i.responsavel || 'sem responsável'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  ))
}

export default function RelatorioSemanal() {
  const t = useTokens()
  const [rel, setRel] = useState(null)
  const [carregando, setCarregando] = useState(true)
  const [abertos, setAbertos] = useState({ aprovacoes: true, medicoes: true, planejamentos: true, persistentes: true, cadastro: true, execucao: true })
  const [aba, setAba] = useState('semana') // 'semana' | 'evolucao'
  const [versao, setVersao] = useState(0) // Atualizar também recarrega a evolução
  const [setor, setSetor] = useState('') // filtro de setor feito na tela: não recarrega e não apaga as outras opções

  const carregar = async () => {
    setCarregando(true)
    try { setRel((await api.get('/relatorio-semanal')).data) }
    catch (e) { toast.error(e.response?.data?.error || 'Não foi possível carregar o relatório.') }
    finally { setCarregando(false) }
  }
  useEffect(() => { carregar() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Os setores vêm do relatório inteiro: escolher um não esconde os outros.
  const setores = useMemo(() => {
    if (!rel) return []
    const todos = [...rel.aprovacoes, ...rel.medicoes].map((s) => s.setor)
      .concat(rel.planejamentos.pendentes.concat(rel.planejamentos.rejeitados).map((p) => p.setor || semSetor), rel.persistentes.map((p) => p.setor || semSetor), rel.cadastro.map((c) => c.setor || semSetor), (rel.execucao || []).map((c) => c.setor || semSetor))
    return [...new Set(todos)].sort((a, b) => (a === semSetor) - (b === semSetor) || a.localeCompare(b, 'pt-BR'))
  }, [rel])
  const v = useMemo(() => {
    if (!rel) return null
    const f = doSetor(setor)
    const planej = [...rel.planejamentos.pendentes.map((p) => ({ ...p, situacao: 'Aguardando aprovação' })), ...rel.planejamentos.rejeitados.map((p) => ({ ...p, situacao: 'Rejeitado' }))]
    return {
      aprovacoes: rel.aprovacoes.filter(f), medicoes: rel.medicoes.filter(f),
      planej: planej.filter(f), persistentes: rel.persistentes.filter(f), cadastro: rel.cadastro.filter(f), execucao: (rel.execucao || []).filter(f),
    }
  }, [rel, setor])

  if (carregando && !rel) return <div style={{ padding: 24, color: t.cinza }}>Carregando o relatório...</div>
  if (!rel || !v) return <div style={{ padding: 24, color: t.cinza }}>Sem dados.</div>

  const secoesExport = [
    { chave: 'aprovacoes', titulo: 'Aprovações em atraso ou a vencer', colunas: COLUNAS_MARCO, linhas: achatar(v.aprovacoes), agrupavel: true },
    { chave: 'medicoes', titulo: 'Medições em atraso ou a vencer', colunas: COLUNAS_MARCO, linhas: achatar(v.medicoes), agrupavel: true },
    { chave: 'planejamentos', titulo: 'Planejamentos parados', colunas: COLUNAS_PLANEJAMENTO, linhas: v.planej },
    { chave: 'persistentes', titulo: 'Limpado, mas continua', colunas: COLUNAS_PERSISTENTE, linhas: v.persistentes },
    { chave: 'cadastro', titulo: 'Cadastro incompleto', colunas: COLUNAS_CADASTRO, linhas: v.cadastro },
    { chave: 'execucao', titulo: 'Execução das tarefas', colunas: COLUNAS_CADASTRO, linhas: v.execucao },
  ]

  const nAprov = contar(v.aprovacoes)
  const nMed = contar(v.medicoes)
  const todosAbertos = Object.values(abertos).every(Boolean)
  const alternar = (k) => setAbertos((a) => ({ ...a, [k]: !a[k] }))
  const irPara = (k) => {
    setAbertos((a) => ({ ...a, [k]: true }))
    setTimeout(() => document.getElementById(`bloco-${k}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }
  const semSync = !rel.sincronizadoEm || Date.now() - Date.parse(rel.sincronizadoEm) > 2 * 86400000
  // Sem sincronização recente, "0" não quer dizer "em dia": o cartão fica neutro nas duas seções que vêm do ClickUp.
  const tom = (n, quando, doClickUp = false) => (doClickUp && semSync ? undefined : n === 0 ? 'ok' : quando)
  // Percentuais e metas do Beto (05/12/2026): sobre o total do setor, para bater o olho (5% é o teto de atrasadas e de cadastro).
  const ind = rel.indicadores ? (setor ? rel.indicadores.porSetor[setor] : rel.indicadores.total) : null
  const meta = rel.indicadores ? rel.indicadores.meta : { atrasadas_pct_max: 5, cadastro_pct_max: 5 }
  const fmtPct = (n) => `${String(n).replace('.', ',')}%`
  const tomMeta = (pct, max, n) => (pct === null ? (n === 0 ? 'ok' : 'atencao') : pct <= max ? 'ok' : 'critico')
  const marcoCartao = (chave, rotulo, n, i) => ({
    chave, rotulo, valor: n.atrasadas, onClick: () => irPara(chave),
    tom: semSync ? undefined : tomMeta(i ? i.pct : null, meta.atrasadas_pct_max, n.atrasadas),
    sub: semSync ? 'sem sincronizar' : `${i && i.pct !== null ? `${fmtPct(i.pct)} de ${i.abertas} · ` : ''}meta até ${meta.atrasadas_pct_max}%`,
  })
  const cartaoDeTarefas = (chave, rotulo, lista, i, comMeta) => ({
    chave, rotulo, onClick: () => irPara(chave),
    valor: i && i.pct !== null ? fmtPct(i.pct) : lista.length,
    tom: i && i.pct !== null ? (comMeta ? tomMeta(i.pct, meta.cadastro_pct_max, i.tarefasComPendencia) : (i.pct === 0 ? 'ok' : 'atencao')) : tom(lista.length, 'atencao'),
    sub: i && i.pct !== null ? `${i.tarefasComPendencia} de ${i.tarefasAbertas} tarefas${comMeta ? ` · meta até ${meta.cadastro_pct_max}%` : ' · meta a definir'}` : `${lista.length} ${lista.length === 1 ? 'projeto' : 'projetos'} · % na próxima foto`,
  })
  const cartoes = [
    marcoCartao('aprovacoes', 'Aprovações atrasadas', nAprov, ind && ind.aprovacao),
    marcoCartao('medicoes', 'Medições atrasadas', nMed, ind && ind.medicao),
    { chave: 'planejamentos', rotulo: 'Planejamentos parados', valor: v.planej.length, tom: tom(v.planej.length, 'critico'), sub: `${v.planej.filter((p) => p.situacao === 'Rejeitado').length} rejeitado(s) · meta zero`, onClick: () => irPara('planejamentos') },
    { chave: 'persistentes', rotulo: 'Limpado, mas continua', valor: v.persistentes.length, tom: tom(v.persistentes.length, 'critico'), sub: 'a partir da 2ª semana', onClick: () => irPara('persistentes') },
    cartaoDeTarefas('cadastro', 'Cadastro incompleto', v.cadastro, ind && ind.cadastro, true),
    cartaoDeTarefas('execucao', 'Execução das tarefas', v.execucao, ind && ind.execucao, false),
  ]
  const quando = rel.sincronizadoEm ? ` (${new Date(rel.sincronizadoEm).toLocaleString('pt-BR', { timeZone: 'America/Fortaleza' })})` : ''
  const mostrando = setor ? ` · setor ${setor}` : ''
  const tabelaSimples = { width: '100%', borderCollapse: 'collapse', fontSize: 13 }
  const cel = { padding: '6px 8px' }

  return (
    <div style={{ padding: '28px 32px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
            <DocumentChartBarIcon style={{ width: 22, height: 22, color: COR.acao }} />
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: t.texto }}>Relatório da semana</h1>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: t.cinza }}>Referência: {dataBR(rel.referencia)}{mostrando}. As tarefas vêm da última sincronização com o ClickUp{quando}.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {aba === 'semana' && <BotaoPar onClick={() => setAbertos({ aprovacoes: !todosAbertos, medicoes: !todosAbertos, planejamentos: !todosAbertos, persistentes: !todosAbertos, cadastro: !todosAbertos, execucao: !todosAbertos })}>{todosAbertos ? 'Recolher tudo' : 'Expandir tudo'}</BotaoPar>}
          {aba === 'semana' && <ExportarRelatorioSemanal secoes={secoesExport} cartoes={cartoes} referencia={dataBR(rel.referencia)} setor={setor} />}
          <BotaoPar onClick={() => { carregar(); setVersao((n) => n + 1) }} disabled={carregando}>Atualizar</BotaoPar>
        </div>
      </div>

      {setores.length > 1 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
          <ChipPar ativo={!setor} onClick={() => setSetor('')}>Todos os setores</ChipPar>
          {setores.map((s) => <ChipPar key={s} ativo={setor === s} onClick={() => setSetor(setor === s ? '' : s)}>{s}</ChipPar>)}
        </div>
      )}

      <div role="tablist" style={{ display: 'flex', gap: 4, borderBottom: `1px solid ${t.borda}`, marginBottom: 14 }}>
        {[['semana', 'Semana atual'], ['evolucao', 'Evolução']].map(([k, rotulo]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} onClick={() => setAba(k)} style={{
            padding: '8px 16px', fontSize: 13, fontWeight: aba === k ? 800 : 600, cursor: 'pointer', fontFamily: 'inherit', background: 'transparent',
            color: aba === k ? COR.acao : t.cinza, border: 'none', borderBottom: `2px solid ${aba === k ? COR.acao : 'transparent'}`, marginBottom: -1,
          }}>{rotulo}</button>
        ))}
      </div>

      {aba === 'evolucao' ? <EvolucaoSemanal setor={setor} recarregar={versao} /> : (<>
      <div style={{ marginBottom: 6 }}><CardsResumo itens={cartoes} /></div>
      <div style={{ fontSize: 11, color: t.cinza, marginBottom: 18 }}>
        Atrasadas: percentual sobre as tarefas abertas do tipo no setor (backlog com prazo vencido conta como atrasada). Cadastro: tarefas com pendência sobre as tarefas abertas{rel.denominadoresEm ? ` na foto de ${dataBR(rel.denominadoresEm)}` : ' (o total vem da foto diária, que começa a valer na primeira sincronização)'}.
      </div>

      {semSync && (
        <div style={{ background: COR.ambarFundo, color: COR.ambar, border: `1px solid ${COR.ambar}`, borderRadius: 10, padding: '10px 14px', fontSize: 13, marginBottom: 14 }}>
          As tarefas de Aprovação e Medição ainda não foram sincronizadas do ClickUp (ou a última sincronização foi há mais de 2 dias). Estas duas seções podem aparecer vazias sem que esteja tudo em dia.
        </div>
      )}

      <BlocoPar id="bloco-aprovacoes" titulo={`1. Aprovações em atraso ou a vencer em ${rel.janelaDias} dias`} subtitulo="Por setor, agrupadas por cliente. Serve para cobrar antes de vencer." resumo={itens(nAprov.total)} aberto={abertos.aprovacoes} onAlternar={() => alternar('aprovacoes')}>
        <Marcos grupos={v.aprovacoes} vazio="Nenhuma aprovação em atraso nem a vencer nesse prazo." />
      </BlocoPar>

      <BlocoPar id="bloco-medicoes" titulo={`2. Medições em atraso ou a vencer em ${rel.janelaDias} dias`} subtitulo="Por setor, agrupadas por cliente. Serve para cobrar antes de vencer." resumo={itens(nMed.total)} aberto={abertos.medicoes} onAlternar={() => alternar('medicoes')}>
        <Marcos grupos={v.medicoes} vazio="Nenhuma medição em atraso nem a vencer nesse prazo." />
      </BlocoPar>

      <BlocoPar id="bloco-planejamentos" titulo="3. Planejamentos parados" subtitulo="Aguardando aprovação da Diretoria ou rejeitados e esperando ajuste." resumo={itens(v.planej.length)} aberto={abertos.planejamentos} onAlternar={() => alternar('planejamentos')}>
        {!v.planej.length ? <Vazio texto="Nenhum planejamento parado." /> : (
          <table style={tabelaSimples}>
            <tbody>
              {v.planej.map((p, k) => (
                <tr key={k} style={{ borderTop: `1px solid ${t.borda}` }}>
                  <td style={{ ...cel, color: t.texto }}>{p.projeto}</td><td style={{ ...cel, color: t.cinza }}>{p.setor}</td>
                  <td style={{ ...cel, color: t.cinza }}>{p.cliente}</td>
                  <td style={{ ...cel, fontWeight: 700, color: p.situacao === 'Rejeitado' ? COR.vermelho : COR.ambar }}>{p.situacao}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </BlocoPar>

      <BlocoPar id="bloco-persistentes" titulo="4. Limpado, mas continua" resumo={itens(v.persistentes.length)} aberto={abertos.persistentes} onAlternar={() => alternar('persistentes')} subtitulo="Alertas que alguém limpou e o problema persiste, a partir da 2ª semana. Vão também para o relatório da Diretoria.">
        {!v.persistentes.length ? <Vazio texto="Nada persistindo desde a semana passada." /> : (
          <table style={tabelaSimples}>
            <tbody>
              {v.persistentes.map((p, k) => (
                <tr key={k} style={{ borderTop: `1px solid ${t.borda}` }}>
                  <td style={{ ...cel, color: t.texto }}>{p.projeto}</td>
                  <td style={{ ...cel, color: t.cinza }}>{p.mensagem}</td>
                  <td style={{ ...cel, color: t.cinza, whiteSpace: 'nowrap' }}>limpado em {dataBR(p.limpadoDesde)}{p.limpadoPor ? ` por ${p.limpadoPor}` : ''}</td>
                  <td style={{ ...cel, fontWeight: 700, color: COR.vermelho, whiteSpace: 'nowrap' }}>{p.semanas}ª semana</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </BlocoPar>

      <BlocoPar id="bloco-cadastro" titulo="5. Cadastro incompleto" resumo={`${v.cadastro.length} ${v.cadastro.length === 1 ? 'projeto' : 'projetos'}`} aberto={abertos.cadastro} onAlternar={() => alternar('cadastro')} subtitulo="Campos que faltam nas tarefas (fase, tempo estimado, responsável, prazo, cliente). Corrigir no ClickUp; some sozinho depois da próxima sincronização.">
        {!v.cadastro.length ? <Vazio texto="Nenhuma pendência de cadastro." /> : (
          <table style={tabelaSimples}>
            <tbody>
              {v.cadastro.map((c, k) => (
                <tr key={k} style={{ borderTop: `1px solid ${t.borda}` }}>
                  <td style={{ ...cel, color: t.texto }}>{c.projeto}</td><td style={{ ...cel, color: t.cinza }}>{c.setor}</td>
                  <td style={{ ...cel, color: t.cinza }}>{Object.entries(c.porTipo).map(([k2, n]) => `${n} ${ROTULO_TIPO[k2] || k2}`).join(', ')}</td>
                  <td style={{ ...cel, fontWeight: 700, color: t.texto }}>{c.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </BlocoPar>

      <BlocoPar id="bloco-execucao" titulo="6. Execução das tarefas" resumo={`${v.execucao.length} ${v.execucao.length === 1 ? 'projeto' : 'projetos'}`} aberto={abertos.execucao} onAlternar={() => alternar('execucao')} subtitulo="Tarefa atrasada, não iniciada e Daily Scrum pendente, por projeto. É andamento do trabalho, não campo faltando no cadastro.">
        {!v.execucao.length ? <Vazio texto="Nenhuma pendência de execução." /> : (
          <table style={tabelaSimples}>
            <tbody>
              {v.execucao.map((c, k) => (
                <tr key={k} style={{ borderTop: `1px solid ${t.borda}` }}>
                  <td style={{ ...cel, color: t.texto }}>{c.projeto}</td><td style={{ ...cel, color: t.cinza }}>{c.setor}</td>
                  <td style={{ ...cel, color: t.cinza }}>{Object.entries(c.porTipo).map(([k2, n]) => `${n} ${ROTULO_TIPO[k2] || k2}`).join(', ')}</td>
                  <td style={{ ...cel, fontWeight: 700, color: t.texto }}>{c.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </BlocoPar>
      </>)}
    </div>
  )
}
