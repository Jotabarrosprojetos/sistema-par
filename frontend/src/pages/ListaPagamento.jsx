import { separarParaAprovarTodos } from '../utils/aprovarTodos'
import { useState, useEffect, useCallback } from 'react'
import { useParams, Link } from 'react-router-dom'
import { toast } from 'react-hot-toast'
import api from '../utils/api'
import { useTheme } from '../contexts/ThemeContext'
import { reais, dataBR } from '../utils/reuniaoFormat'
import SomasSelecao from '../components/SomasSelecao'
import { FILTROS_VAZIOS, temFiltro, valoresDistintos, filtrarItens, ordenarItens, proximaOrdem, linhasExport, CABECALHO_EXPORT, somaDoBloco } from '../utils/listaPagamentoView'

// Uma lista de pagamentos para a decisão da diretoria (Beto, 01 e 02/12/2026). Serve também de documento: depois de encaminhada ao
// Financeiro, "Imprimir / salvar PDF" gera o registro do que foi aprovado, adiado, incluído e retirado, com quem decidiu e quando, e
// mostra, item a item, se o OPP já deu baixa (a conferência que pega o pagamento feito sem baixa).
//
// Fluxo: ciência -> os aprovadores votam item a item (adiar pede motivo) e concluem -> quem deu a ciência valida: encaminha ao Financeiro
// ou devolve com justificativa (pedido de reavaliação) -> encaminhada.

const COR_SITUACAO = { Aprovado: '#15803D', Adiado: '#B45309', Pendente: '#64748B' }
const ROTULO_OPP = { BAIXADO: ['Baixado no OPP', '#15803D'], EM_ABERTO: ['AINDA EM ABERTO no OPP: confira a baixa', '#B91C1C'], NAO_LOCALIZADO: ['Não localizado na leitura do OPP', '#B45309'] }

const ROTULO_CONF = { CONFERE: 'Confere', ATENCAO: 'Conferir', DIVERGE: 'Não bate', SEM_OC: 'Sem ordem de compra', ADMINISTRATIVO: 'Administrativo', DESPESA_CENTRO: 'Despesa do centro' }
const COR_CONF = { CONFERE: '#15803D', ATENCAO: '#B45309', DIVERGE: '#B91C1C', SEM_OC: '#64748B', ADMINISTRATIVO: '#64748B', DESPESA_CENTRO: '#64748B' }

/** Compras que formam uma fatura de cartão (lista à parte: a aprovação é uma linha só). Só leitura; busca no servidor ao abrir. */
function ComprasDaFatura({ idLista, idItem, c }) {
  const [aberto, setAberto] = useState(false)
  const [dados, setDados] = useState(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState('')
  async function alternar() {
    const abrir = !aberto
    setAberto(abrir)
    if (!abrir || dados || carregando) return
    setCarregando(true); setErro('')
    try { const r = await api.get(`/pagamentos/listas/${idLista}/itens/${idItem}/compras-cartao`); setDados(r.data) }
    catch (e) { setErro(e?.response?.data?.error || 'Não foi possível ler as compras da fatura.') }
    finally { setCarregando(false) }
  }
  const dif = dados && dados.disponivel ? dados.faturaCentavos - dados.totalCentavos : 0
  return (
    <div style={{ marginTop: 4, fontSize: 12 }}>
      <button type="button" onClick={alternar} className="nao-imprime" style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontWeight: 700, color: '#075985', textDecoration: 'underline' }}>
        {aberto ? 'Esconder as compras da fatura' : 'Ver as compras da fatura'}
      </button>
      {aberto && (
        <div className="nao-imprime" style={{ marginTop: 4, border: `1px solid ${c.borda}`, borderRadius: 8, padding: 8, maxWidth: 640 }}>
          {carregando && <div style={{ color: c.suave }}>Lendo as compras no OPP...</div>}
          {erro && <div style={{ color: '#B91C1C' }}>{erro}</div>}
          {dados && !dados.disponivel && <div style={{ color: '#B45309' }}>{dados.motivo}</div>}
          {dados && dados.disponivel && (dados.quantidade === 0
            ? <div style={{ color: c.suave }}>Nenhuma compra do caixa Cartão neste mês na leitura do OPP. Veja o extrato do caixa Cartão.</div>
            : (
              <>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr style={{ textAlign: 'left', color: c.suave }}><th style={{ padding: '2px 6px' }}>Data</th><th style={{ padding: '2px 6px' }}>Fornecedor</th><th style={{ padding: '2px 6px' }}>Descrição</th><th style={{ padding: '2px 6px', textAlign: 'right' }}>Valor</th></tr></thead>
                  <tbody>
                    {dados.compras.map((x) => (
                      <tr key={x.id} style={{ borderTop: `1px solid ${c.borda}` }}>
                        <td style={{ padding: '2px 6px', whiteSpace: 'nowrap' }}>{dataBR(x.data)}</td><td style={{ padding: '2px 6px' }}>{x.fornecedor}</td><td style={{ padding: '2px 6px' }}>{x.descricao}</td><td style={{ padding: '2px 6px', textAlign: 'right', whiteSpace: 'nowrap' }}>{reais(x.valorCentavos)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div style={{ marginTop: 4, fontWeight: 700 }}>
                  {dados.quantidade} compra(s) somam {reais(dados.totalCentavos)}; fatura {reais(dados.faturaCentavos)}{Math.abs(dif) > 1 ? ` (diferença ${reais(dif)}: pode ser juros, IOF, anuidade, estorno ou fechamento no meio do mês)` : ' (confere)'}.
                </div>
              </>
            ))}
          {dados && dados.truncado && <div style={{ color: '#B91C1C', marginTop: 4 }}>A leitura do OPP chegou ao limite de registros e pode estar incompleta.</div>}
        </div>
      )}
    </div>
  )
}

export function ListaView({ saldoCentavos = null, lista, c, meus, setMeus, aoCiencia, aoSalvarVotos, aoConcluir, aoEncaminhar, aoDevolver, aoCancelar, aoDevolverAjuste, aoAjustar, aoReenviar, aoObservacao, aoBuscarNovos, aoIncluirNovos, ocupado, meuId }) {
  const perm = lista.permissoes
  const cargoC = lista.criadaPorCargo || 'Financeiro' // cargo ou setor no lugar do nome da pessoa nas ações e orientações
  const cargoCi = lista.cientePorCargo || 'Diretor Administrativo'
  const quem = (cargo, nome) => (nome ? `${cargo} (${nome})` : cargo)
  const [vetar, setVetar] = useState({})
  const [cienteSaldo, setCienteSaldo] = useState(false) // declaração do aprovador de que sabe que o saldo projetado fica negativo
  const [fechados, setFechados] = useState({}) // blocos recolhidos (seta no título); ao imprimir, tudo aparece
  const [devolvendo, setDevolvendo] = useState(false)
  const [filtros, setFiltros] = useState(FILTROS_VAZIOS) // filtros só de tela (não gravam nada)
  const [ordem, setOrdem] = useState(null) // { chave, dir } ao clicar no título da coluna
  const [exportando, setExportando] = useState(false)
  const [grupo, setGrupo] = useState('') // agrupar a tabela por: fornecedor, categoria, centroCusto, cliente, setor
  const [selObs, setSelObs] = useState({}) // itens marcados para comentar em bloco (quem dá a ciência)
  const [obsAberta, setObsAberta] = useState(false)
  const [obsTexto, setObsTexto] = useState('')
  const [novos, setNovos] = useState(null) // títulos novos do OPP para a lista devolvida
  const [lendoNovos, setLendoNovos] = useState(false)
  const [selNovos, setSelNovos] = useState({})
  const [consideracao, setConsideracao] = useState('')
  const naCiencia = lista.status === 'Aguardando ciência' && perm.daCiencia
  const soLeitura = lista.status === 'Aguardando ciência' && !perm.daCiencia && perm.aprova
  const decidindo = lista.status === 'Aguardando decisão'
  const validando = lista.status === 'Aguardando validação'
  const encaminhada = lista.status === 'Encaminhada ao Financeiro'
  const emAjuste = lista.status === 'Devolvida para ajuste'
  // Saldo projetado de quem decide: saldo das contas menos o que ele marcou como Aprovado agora (o servidor refaz a conta ao concluir).
  const aprovadoAgoraCent = lista.itens.filter((i) => ((meus[i.id] && meus[i.id].decisao) || i.meuVoto) === 'Aprovado').reduce((s, i) => s + i.valorCentavos, 0)
  const projetadoAgora = saldoCentavos == null ? null : saldoCentavos - aprovadoAgoraCent
  useEffect(() => { setCienteSaldo(false) }, [meus])
  const exigeCiencia = decidindo && perm.aprova && !lista.jaConclui && projetadoAgora != null && projetadoAgora < 0
  const euAjusto = emAjuste && perm.encaminha && String(lista.criadaPorId) === String(meuId)
  const aberta = !['Encaminhada ao Financeiro', 'Cancelada'].includes(lista.status)
  const encaminhados = lista.itens.filter((i) => i.encaminhado)
  const demais = lista.itens.filter((i) => !i.encaminhado)
  const t = lista.totais
  const nMeus = Object.keys(meus).length
  const podeCancelar = aberta && (perm.daCiencia || (perm.encaminha && String(lista.criadaPorId) === String(meuId)))

  function votar(i, decisao) {
    if (decisao === 'Adiado') {
      const motivo = window.prompt(`Motivo para ADIAR o pagamento a ${i.fornecedor} (${reais(i.valorCentavos)}). Fica registrado e aparece na próxima lista:`)
      if (!motivo || motivo.trim().length < 5) return
      setMeus((m) => ({ ...m, [i.id]: { decisao, motivo: motivo.trim() } }))
    } else {
      setMeus((m) => ({ ...m, [i.id]: { decisao } }))
    }
  }

  function Linha({ i }) {
    const escolhido = (meus[i.id] && meus[i.id].decisao) || i.meuVoto
    const aviso = i.aviso && (
      <div style={{ fontSize: 11, fontWeight: 700, marginTop: 3, color: i.avisoTipo === 'REAPARECE_APROVADO' ? '#B91C1C' : '#B45309' }}>
        {i.avisoTipo === 'REAPARECE_APROVADO' ? '' : '↺ '}{i.aviso}
      </div>
    )
    return (
      <tr style={{ borderTop: `1px solid ${c.borda}`, color: c.texto, verticalAlign: 'top' }}>
        <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{dataBR(i.vencimento)}{i.diasAtraso ? <span style={{ color: c.ruim, fontSize: 11 }}> ({i.diasAtraso}d atraso)</span> : null}</td>
        <td style={{ padding: '6px 8px' }}>
          <div style={{ fontWeight: 700 }}>{i.fornecedor}{i.faturaCartao && <span title="Aprovação única pelo valor total da fatura; as compras estão na conferência abaixo" style={{ marginLeft: 6, fontSize: 10, padding: '1px 6px', borderRadius: 6, background: '#E0F2FE', color: '#075985' }}>FATURA DO CARTÃO</span>}</div>
          <div style={{ color: c.suave, fontSize: 12 }}>{i.descricao}</div>
          {i.faturaCartao && <ComprasDaFatura idLista={lista.id} idItem={i.id} c={c} />}
          {(i.categoria || i.centroCusto || i.cliente || i.setor) && <div style={{ fontSize: 11, color: c.fraco }}>{[i.categoria, i.centroCusto, i.cliente, i.setor].filter(Boolean).join(' · ')}</div>}
          {i.obsCiencia && <div style={{ fontSize: 12, marginTop: 3, color: '#1D4ED8', fontWeight: 600 }}>Observação do {quem(cargoCi, i.obsPor)}: {i.obsCiencia}</div>}
          {aviso}
          {i.vetadoPor && <div style={{ fontSize: 11, fontWeight: 700, marginTop: 3, color: '#B91C1C' }}>Vetado pelo {quem(cargoCi, i.vetadoPor)}{i.vetadoEm ? ` em ${new Date(i.vetadoEm).toLocaleString('pt-BR')}` : ''}</div>}
          {i.conferencia && (
            <details style={{ marginTop: 3, fontSize: 12 }}>
              <summary style={{ cursor: 'pointer', fontWeight: 700, color: COR_CONF[i.conferencia.situacao] }}>{ROTULO_CONF[i.conferencia.situacao]} · {i.conferencia.resumo}</summary>
              {i.conferencia.checks.map((k) => (
                <div key={k.nome} style={{ marginLeft: 12, color: c.suave }}><span style={{ fontWeight: 700, color: k.ok === true ? '#15803D' : k.ok === false ? '#B91C1C' : '#B45309' }}>{k.ok === true ? '✓' : k.ok === false ? '✗' : '?'} {k.nome}:</span> {k.texto}</div>
              ))}
            </details>
          )}
          {i.ressalva && <div style={{ fontSize: 12, marginTop: 3, color: '#7C3AED', fontWeight: 600 }}>Pedido de reavaliação: {i.ressalva}</div>}
        </td>
        <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 800, whiteSpace: 'nowrap' }}>{reais(i.valorCentavos)}</td>
        <td style={{ padding: '6px 8px', fontWeight: 700, color: COR_SITUACAO[i.situacao] }}>
          {i.situacao}{i.excepcional ? ' (excepcional)' : ''}
          {i.divergencia && <span style={{ marginLeft: 6, fontSize: 10, padding: '1px 6px', borderRadius: 6, background: '#FEF3C7', color: '#92400E' }}>DIVERGÊNCIA</span>}
          {(lista.aprovadores && lista.aprovadores.length > 0
            ? lista.aprovadores.map((a) => { const v = i.votos.find((x) => String(x.porId) === String(a.id)); return <div key={a.id} style={{ fontSize: 11, fontWeight: 400, color: c.suave }}>{a.nome || 'Aprovador'}: <b style={{ color: v ? COR_SITUACAO[v.decisao] : c.fraco }}>{v ? `${v.decisao === 'Aprovado' ? 'Aprovado' : 'Adiado'}${v.excepcional ? ' (exc.)' : ''}` : 'Aguardando aprovação'}</b>{v && v.motivo ? ` — ${v.motivo}` : ''}</div> })
            : i.votos.map((v) => <div key={v.por} style={{ fontSize: 11, fontWeight: 400, color: c.suave }}>Diretor ({v.por}): {v.decisao}{v.excepcional ? ' (exc.)' : ''}{v.motivo ? ` — ${v.motivo}` : ''}</div>))}
          {encaminhada && i.situacao === 'Aprovado' && i.opp && <div style={{ fontSize: 11, fontWeight: 700, color: ROTULO_OPP[i.opp][1] }}>{ROTULO_OPP[i.opp][0]}</div>}
        </td>
        {naCiencia && (
          <td className="nao-imprime" style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
            <input type="checkbox" aria-label="Marcar para comentar" checked={!!selObs[i.id]} onChange={(e) => setSelObs((m) => ({ ...m, [i.id]: e.target.checked }))} />{' '}
            <button disabled={ocupado} onClick={() => { setSelObs({ [i.id]: true }); setObsTexto(i.obsCiencia || ''); setObsAberta(true) }} style={{ ...botao(c), padding: '2px 8px' }}>{i.obsCiencia ? 'Editar obs.' : 'Obs.'}</button>
          </td>
        )}
        {naCiencia && (
          <td className="nao-imprime" style={{ padding: '6px 8px', textAlign: 'center' }}>
            {i.encaminhado ? <input type="checkbox" aria-label="Segue para aprovação" checked={!vetar[i.id]} onChange={(e) => setVetar((m) => ({ ...m, [i.id]: !e.target.checked }))} /> : null}
          </td>
        )}
        {euAjusto && (
          <td className="nao-imprime" style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
            <button disabled={ocupado} onClick={() => aoAjustar(i.encaminhado ? { retirar: [i.id] } : { incluir: [i.id] })} style={botao(c)}>{i.encaminhado ? 'Retirar' : 'Incluir'}</button>
          </td>
        )}
        {decidindo && perm.aprova && !lista.jaConclui && (
          <td className="nao-imprime" style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>
            {['Aprovado', 'Adiado'].map((d) => (
              <button key={d} onClick={() => votar(i, d)}
                style={{ marginRight: 4, padding: '4px 10px', borderRadius: 6, border: `1.5px solid ${escolhido === d ? COR_SITUACAO[d] : c.borda}`, background: escolhido === d ? COR_SITUACAO[d] : c.card, color: escolhido === d ? '#fff' : c.texto, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                {d === 'Aprovado' ? 'Aprovar' : 'Adiar'}
              </button>
            ))}
          </td>
        )}
      </tr>
    )
  }
  const mostraVoto = decidindo && perm.aprova && !lista.jaConclui
  const setaOrdem = (chave) => (ordem && ordem.chave === chave ? (ordem.dir === 'asc' ? ' ▲' : ' ▼') : '')
  const thOrd = (chave, rotulo, extra = {}) => (
    <th aria-sort={ordem && ordem.chave === chave ? (ordem.dir === 'asc' ? 'ascending' : 'descending') : 'none'} style={{ padding: '6px 8px', ...extra }}>
      <button type="button" onClick={() => setOrdem((o) => proximaOrdem(o, chave))} title="Clique para ordenar (crescente, decrescente, sem ordem)" style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', fontWeight: 700, color: 'inherit', cursor: 'pointer' }}>{rotulo}{setaOrdem(chave)}</button>
    </th>
  )
  const cab = (<tr style={{ textAlign: 'left', color: c.fraco }}>{thOrd('vencimento', 'Vencimento')}{thOrd('fornecedor', 'Fornecedor')}{thOrd('valor', 'Valor', { textAlign: 'right' })}{thOrd('situacao', 'Situação')}{mostraVoto && <th className="nao-imprime" style={{ padding: '6px 8px' }}>Meu voto</th>}{euAjusto && <th className="nao-imprime" style={{ padding: '6px 8px' }}>Ajuste</th>}{naCiencia && <th className="nao-imprime" style={{ padding: '6px 8px' }}>Observação</th>}{naCiencia && <th className="nao-imprime" style={{ padding: '6px 8px' }}>Segue p/ aprovação</th>}</tr>)
  const visiveis = (itens) => ordenarItens(filtrarItens(itens, filtros, meus), ordem && ordem.chave, ordem && ordem.dir)
  const filtrando = temFiltro(filtros)
  const GRUPOS = { fornecedor: 'Fornecedor', categoria: 'Categoria', centroCusto: 'Centro de custo', cliente: 'Cliente', setor: 'Setor' }
  const nCols = 4 + (mostraVoto ? 1 : 0) + (euAjusto ? 1 : 0) + (naCiencia ? 2 : 0)
  const corpoAgrupado = (itens) => {
    if (!grupo) return itens.map((i) => <Linha key={i.id} i={i} />)
    const mapa = new Map()
    for (const i of itens) { const k = i[grupo] || 'Sem informação'; if (!mapa.has(k)) mapa.set(k, []); mapa.get(k).push(i) }
    return [...mapa.entries()].sort((x, y) => x[0].localeCompare(y[0], 'pt-BR')).flatMap(([nome, lis]) => [
      <tr key={'g-' + nome} style={{ background: c.bg || 'transparent' }}><td colSpan={nCols} style={{ padding: '8px', fontWeight: 800, color: c.texto, borderTop: `2px solid ${c.borda}` }}>{GRUPOS[grupo]}: {nome} <span style={{ fontWeight: 500, color: c.suave }}>({lis.length} pagamento(s), {reais(lis.reduce((s, x) => s + x.valorCentavos, 0))})</span></td></tr>,
      ...lis.map((i) => <Linha key={i.id} i={i} />),
    ])
  }
  const tabela = (todos, vazio) => {
    if (todos.length === 0) return <div style={{ fontSize: 13, color: c.suave }}>{vazio}</div>
    const itens = visiveis(todos)
    if (itens.length === 0) return <div style={{ fontSize: 13, color: c.suave }}>Nenhum pagamento deste bloco com os filtros escolhidos ({todos.length} escondido(s)).</div>
    return (
      <div style={{ overflowX: 'auto' }}>
        {filtrando && <div style={{ fontSize: 12, color: c.suave, marginBottom: 4 }}>Mostrando {itens.length} de {todos.length}: {reais(itens.reduce((s, x) => s + x.valorCentavos, 0))}</div>}
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}><thead>{cab}</thead><tbody>{corpoAgrupado(itens)}</tbody></table>
      </div>
    )
  }
  const opcoes = (campo) => valoresDistintos(lista.itens, campo)
  const seletor = (campo, rotulo) => {
    const vals = opcoes(campo)
    if (vals.length === 0) return null
    return (
      <label>{rotulo}{' '}
        <select value={filtros[campo]} onChange={(e) => setFiltros((f) => ({ ...f, [campo]: e.target.value }))} style={{ padding: '5px 8px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto, maxWidth: 180 }}>
          <option value="">Todos</option>
          {vals.map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      </label>
    )
  }
  async function baixarExcel() {
    setExportando(true)
    try {
      const XLSX = await import('xlsx')
      const linhas = linhasExport([{ nome: 'Encaminhados', itens: visiveis(encaminhados) }, { nome: 'Não encaminhados', itens: visiveis(demais) }], lista.aprovadores || [])
      if (linhas.length === 0) { toast.error('Nenhum pagamento para exportar com os filtros escolhidos.'); return }
      const ws = XLSX.utils.aoa_to_sheet([CABECALHO_EXPORT, ...linhas])
      ws['!cols'] = [16, 12, 10, 34, 40, 18, 20, 22, 16, 14, 16, 50, 30, 40].map((wch) => ({ wch }))
      linhas.forEach((_, k) => { const cel = ws[XLSX.utils.encode_cell({ r: k + 1, c: 9 })]; if (cel) cel.z = '#,##0.00' })
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, 'Pagamentos')
      XLSX.writeFile(wb, `lista-pagamentos-${String(lista.periodo.de).slice(0, 10)}-a-${String(lista.periodo.ate).slice(0, 10)}${filtrando ? '-filtrada' : ''}.xlsx`)
    } catch { toast.error('Não consegui gerar a planilha.') }
    finally { setExportando(false) }
  }
  const rotuloFiltros = () => {
    const p = []
    if (filtros.texto.trim()) p.push(`busca "${filtros.texto.trim()}"`)
    if (filtros.situacao) p.push(filtros.situacao === 'semMeuVoto' ? 'sem o meu voto' : `situação ${filtros.situacao}`)
    for (const [k, r] of [['categoria', 'categoria'], ['centroCusto', 'centro de custo'], ['cliente', 'cliente'], ['setor', 'setor']]) if (filtros[k]) p.push(`${r} ${filtros[k]}`)
    if (filtros.soAtrasados) p.push('só atrasados')
    return p.join('; ')
  }
  const bloco = (titulo, sub, corpo, soma) => {
    const chave = String(titulo).replace(/ \(\d+\)$/, '') // o estado do bloco não muda quando só a contagem do título muda
    const alternar = () => setFechados((f) => ({ ...f, [chave]: !f[chave] }))
    return (
    <section style={{ background: c.card, border: `1px solid ${c.borda}`, borderRadius: 14, marginBottom: 16, overflow: 'hidden' }}>
      <style>{'@media print { .bloco-corpo { display: block !important } .bloco-seta { display: none !important } }'}</style>
      <div onClick={alternar} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); alternar() } }} tabIndex={0} role="button" aria-expanded={!fechados[chave]} title={fechados[chave] ? 'Abrir a lista' : 'Recolher a lista'}
        style={{ padding: '12px 18px', borderBottom: fechados[chave] ? 'none' : `1px solid ${c.borda}`, cursor: 'pointer', display: 'flex', alignItems: 'flex-start', gap: 10, userSelect: 'none' }}>
        <span className="bloco-seta" aria-hidden="true" style={{ display: 'inline-block', transition: 'transform .15s', transform: fechados[chave] ? 'rotate(-90deg)' : 'none', color: c.suave, lineHeight: '22px' }}>▾</span>
        <div style={{ flex: 1 }}><div style={{ fontWeight: 800, color: c.texto }}>{titulo}</div>{sub && <div style={{ fontSize: 12, color: c.suave }}>{sub}</div>}</div>
        {soma && soma.qtd > 0 && <div title="Soma de todos os pagamentos deste bloco, sem filtro" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><div style={{ fontWeight: 900, color: c.texto }}>{reais(soma.centavos)}</div><div style={{ fontSize: 12, color: c.suave }}>{soma.qtd} pagamento(s)</div></div>}
      </div>
      <div className="bloco-corpo" style={{ padding: '12px 18px', display: fechados[chave] ? 'none' : 'block' }}>{corpo}</div>
    </section>
    )
  }
  const hora = (iso) => new Date(iso).toLocaleString('pt-BR')

  return (
    <div>
      <div style={{ background: c.card, border: `1px solid ${c.borda}`, borderRadius: 14, padding: '14px 18px', marginBottom: 16, color: c.texto }}>
        <div style={{ fontSize: 12, color: c.suave }}>Lista de pagamentos de {dataBR(lista.periodo.de)} a {dataBR(lista.periodo.ate)}</div>
        <div style={{ fontSize: 20, fontWeight: 900, marginTop: 2 }}>{lista.status}</div>
        <div style={{ fontSize: 13, color: c.suave, marginTop: 6 }}>
          Criada por <b>{quem(cargoC, lista.criadaPor)}</b> em {hora(lista.criadaEm)}.
          {lista.cientePor ? <> Ciência do <b>{quem(cargoCi, lista.cientePor)}</b> em {hora(lista.cienteEm)}.</> : ' Aguarda a ciência da Diretoria.'}
          {lista.concluidos.length > 0 && <> Decisão concluída por {lista.concluidos.map((x) => `Diretor (${x.por})`).join(' e ')}.</>}
          {lista.encaminhadaEm ? <> Validada e encaminhada ao Financeiro por <b>{lista.encaminhadaPor}</b> em {hora(lista.encaminhadaEm)}.</> : null}
          {lista.canceladaEm ? <> Cancelada por <b>{lista.canceladaPor}</b> em {hora(lista.canceladaEm)}: {lista.canceladaMotivo}.</> : null}
          {lista.oppLidoEm ? <> Dados do OPP lidos em {hora(lista.oppLidoEm)}.</> : null}
        </div>
        {lista.concluidos.some((x) => x.projetadoCentavos != null) && (
          <div style={{ marginTop: 10, fontSize: 13 }}>
            <div style={{ fontWeight: 800 }}>Saldo projetado e ciência dos diretores</div>
            {lista.concluidos.map((x, k) => {
              const neg = x.projetadoCentavos != null && x.projetadoCentavos < 0
              return (
                <div key={k} style={{ marginTop: 4, padding: '4px 8px', borderLeft: `4px solid ${neg ? '#B91C1C' : '#15803D'}`, background: neg ? '#FEE2E2' : 'transparent', color: neg ? '#7F1D1D' : c.texto }}>
                  Diretor ({x.por}) concluiu em {hora(x.em)}: saldo das contas {x.saldoCentavos == null ? 'indisponível' : reais(x.saldoCentavos)} (lido no OPP{x.saldoLidoEm ? ` em ${hora(x.saldoLidoEm)}` : ''}), aprovado por ele {reais(x.aprovadoCentavos)}, <b>saldo projetado {x.projetadoCentavos == null ? 'não calculado' : reais(x.projetadoCentavos)}</b>.
                  {x.cienteSaldoNegativo ? <b> Declarou estar ciente de que o saldo projetado fica negativo, em {hora(x.em)}.</b> : ''}
                </div>
              )
            })}
            {validando && perm.daCiencia && lista.concluidos.some((x) => x.cienteSaldoNegativo) && <div className="nao-imprime" style={{ marginTop: 6, color: '#B91C1C', fontWeight: 700 }}>Há diretor que aprovou deixando o saldo projetado negativo, com ciência registrada acima.</div>}
          </div>
        )}
        {lista.observacao && <div style={{ fontSize: 13, color: c.texto, marginTop: 6 }}>Observação: {lista.observacao}</div>}
        {(lista.ajustes || []).length > 0 && (
          <div style={{ marginTop: 8, fontSize: 13, color: '#B45309' }}>
            {lista.ajustes.map((a, k) => <div key={k}><b>Pedido de ajuste do {quem(cargoCi, a.por)}</b> ({hora(a.em)}): {a.motivo}{a.reenviadoEm ? <> · reenviada pelo {cargoC} em {hora(a.reenviadoEm)}</> : ' · aguardando o ajuste'}</div>)}
          </div>
        )}
        {lista.devolucoes.length > 0 && (
          <div style={{ marginTop: 8, fontSize: 13, color: '#6D28D9' }}>
            {lista.devolucoes.map((d, k) => <div key={k}><b>Pedido de reavaliação do {quem(cargoCi, d.por)}</b> ({hora(d.em)}): {d.justificativa}</div>)}
          </div>
        )}
        {(() => {
          // Diretoria decidindo: solicitado = o que foi encaminhado; aprovação = o que está como Aprovado na decisão em andamento (inclui o que a Diretoria acrescentou).
          if (decidindo && perm.aprova) {
            const aprovadoAgora = (i) => ((meus[i.id] && meus[i.id].decisao) || i.meuVoto) === 'Aprovado'
            return <SomasSelecao c={c} saldoCentavos={saldoCentavos} solicitadoCentavos={encaminhados.reduce((s, i) => s + i.valorCentavos, 0)} selecionadoCentavos={lista.itens.filter(aprovadoAgora).reduce((s, i) => s + i.valorCentavos, 0)} qtdSolicitado={encaminhados.length} qtdSelecionado={lista.itens.filter(aprovadoAgora).length} />
          }
          // Paulo na ciência: solicitado = o que a lista encaminhou; para aprovação = o que continua marcado; o saldo é o que fica vetado.
          if (naCiencia) {
            const seguem = encaminhados.filter((i) => !vetar[i.id])
            return <SomasSelecao c={c} saldoCentavos={saldoCentavos} solicitadoCentavos={encaminhados.reduce((s, i) => s + i.valorCentavos, 0)} selecionadoCentavos={seguem.reduce((s, i) => s + i.valorCentavos, 0)} qtdSolicitado={encaminhados.length} qtdSelecionado={seguem.length} />
          }
          // Quem montou a lista, devolvida para ajuste: solicitado = tudo o que a lista trouxe; para aprovação = o que está encaminhado agora.
          if (emAjuste && perm.encaminha) {
            return <SomasSelecao c={c} solicitadoCentavos={lista.itens.reduce((s, i) => s + i.valorCentavos, 0)} selecionadoCentavos={encaminhados.reduce((s, i) => s + i.valorCentavos, 0)} qtdSolicitado={lista.itens.length} qtdSelecionado={encaminhados.length} />
          }
          return null
        })()}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, marginTop: 10, fontSize: 13 }}>
          <span><b style={{ color: '#15803D' }}>Aprovado: {reais(t.aprovadoCentavos)}</b> ({t.qtdAprovados})</span>
          <span><b style={{ color: '#B45309' }}>Adiado: {reais(t.adiadoCentavos)}</b> ({t.qtdAdiados})</span>
          {(() => { // só o que foi encaminhado espera decisão; o não encaminhado sem voto fica adiado (Beto, 10/12/2026)
            const sem = lista.itens.filter((i) => i.situacao === 'Pendente' && i.encaminhado)
            return sem.length > 0 ? <span><b style={{ color: '#64748B' }}>Sem decisão: {reais(sem.reduce((s, i) => s + i.valorCentavos, 0))}</b> ({sem.length})</span> : null
          })()}
          <span>Incluídos pela diretoria: {t.incluidosPelaDiretoria}</span><span>Retirados pela diretoria: {t.retiradosPelaDiretoria}</span>
          {t.divergencias > 0 && <span style={{ color: '#92400E' }}>Divergências entre os aprovadores: {t.divergencias}</span>}
          {t.excepcionais > 0 && <span>Aprovações excepcionais: {t.excepcionais}</span>}
        </div>
        {encaminhada && lista.conciliacao && (
          <div style={{ marginTop: 10, fontSize: 13, fontWeight: 700, color: lista.conciliacao.emAberto > 0 ? '#B91C1C' : '#15803D' }}>
            Conferência com o OPP: {lista.conciliacao.baixados} baixado(s), {lista.conciliacao.emAberto} ainda em aberto{lista.conciliacao.naoLocalizados ? `, ${lista.conciliacao.naoLocalizados} não localizado(s)` : ''}.
            {lista.conciliacao.emAberto > 0 ? ' O que continua em aberto depois de pago precisa de baixa, senão volta na próxima lista.' : ''}
          </div>
        )}
        {exigeCiencia && (
          <div style={{ marginTop: 12, border: '2px solid #B91C1C', background: '#FEE2E2', color: '#7F1D1D', borderRadius: 10, padding: '10px 14px', fontSize: 13 }}>
            <b>Atenção: aprovando estes pagamentos o saldo projetado fica NEGATIVO em {reais(projetadoAgora)}.</b> Saldo das contas hoje {reais(saldoCentavos)}; valor aprovado por você {reais(aprovadoAgoraCent)}.
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 8, fontWeight: 700, cursor: 'pointer' }}>
              <input type="checkbox" checked={cienteSaldo} onChange={(e) => setCienteSaldo(e.target.checked)} style={{ marginTop: 3 }} />
              <span>Declaro estar ciente de que, ao autorizar estes pagamentos, o saldo projetado fica negativo em {reais(projetadoAgora)}. Esta declaração é registrada com o meu nome, a data e a hora.</span>
            </label>
          </div>
        )}
        <div className="nao-imprime" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          {naCiencia && (() => { const n = encaminhados.filter((i) => vetar[i.id]).length; const seguem = encaminhados.filter((i) => !vetar[i.id]); return <button disabled={ocupado || seguem.length === 0} onClick={() => aoCiencia(n > 0 ? seguem.map((i) => i.id) : undefined)} style={botao(c, true)}>{n > 0 ? `Mandar à Diretoria só os marcados (${seguem.length}) e vetar ${n}` : 'Passar à Diretoria (dar ciência)'}</button> })()}
          {naCiencia && <button disabled={ocupado} onClick={() => setDevolvendo((v) => !v)} style={botao(c)}>Devolver ao {cargoC} para ajuste</button>}
          {euAjusto && <button disabled={ocupado} onClick={aoReenviar} style={botao(c, true)}>Reenviar ao {cargoCi}</button>}
          {soLeitura && <span style={{ fontSize: 13, color: c.suave }}>Somente leitura: a lista aguarda a ciência do Diretor Administrativo. A decisão da Diretoria começa depois.</span>}
          {emAjuste && !euAjusto && <span style={{ fontSize: 13, color: c.suave }}>Com o {cargoC} para ajuste. O {cargoC} reenvia quando terminar.</span>}
          {mostraVoto && <button disabled={ocupado || nMeus === 0} onClick={aoSalvarVotos} style={botao(c, true)}>Salvar meus votos ({nMeus})</button>}
          {decidindo && perm.aprova && !lista.jaConclui && <button disabled={ocupado || (exigeCiencia && !cienteSaldo)} title={exigeCiencia && !cienteSaldo ? 'Marque a declaração de ciência do saldo negativo para concluir' : nMeus > 0 ? `Grava os ${nMeus} voto(s) marcados e conclui a sua decisão de uma vez` : 'Diga que terminou a sua decisão'} onClick={() => aoConcluir(exigeCiencia && cienteSaldo)} style={botao(c)}>{nMeus > 0 ? 'Salvar e concluir a minha decisão' : 'Concluir a minha decisão'}</button>}
          {decidindo && lista.jaConclui && <span style={{ fontSize: 13, color: c.suave }}>Você concluiu. Aguardando o outro aprovador.</span>}
          {validando && perm.daCiencia && <button disabled={ocupado} onClick={aoEncaminhar} style={botao(c, true)}>Autorizar o {cargoC} a pagar o aprovado</button>}
          {validando && perm.daCiencia && <button disabled={ocupado} onClick={aoDevolver} style={botao(c)}>Devolver à diretoria (pedido de reavaliação)</button>}
          {validando && !perm.daCiencia && <span style={{ fontSize: 13, color: c.suave }}>Aguardando a validação do {cargoCi}.</span>}
          {podeCancelar && <button disabled={ocupado} onClick={aoCancelar} style={{ ...botao(c), color: '#B91C1C', borderColor: '#FCA5A5' }}>Cancelar a lista</button>}
        </div>
      </div>
      {naCiencia && devolvendo && (
        <div className="nao-imprime" style={{ background: c.card, border: `1px solid ${c.borda}`, borderRadius: 14, padding: '12px 18px', marginBottom: 16 }}>
          <div style={{ fontWeight: 800, color: c.texto, marginBottom: 4 }}>Devolver ao {cargoC} para ajuste</div>
          <div style={{ fontSize: 12, color: c.suave, marginBottom: 6 }}>Escreva o que não localizou ou o que o {cargoC} deve ajustar. A lista volta para o {cargoC} e a Diretoria não a vê enquanto isso. Os itens desmarcados em "Segue p/ aprovação" vão como "não localizado".</div>
          <textarea value={consideracao} onChange={(e) => setConsideracao(e.target.value)} rows={4} placeholder="Considerações para o Financeiro (mínimo 10 caracteres)" style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.bg || c.card, color: c.texto }} />
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button disabled={ocupado || consideracao.trim().length < 10} onClick={() => aoDevolverAjuste(consideracao.trim(), encaminhados.filter((i) => vetar[i.id]).map((i) => i.id))} style={botao(c, true)}>Devolver com as considerações</button>
            <button disabled={ocupado} onClick={() => setDevolvendo(false)} style={botao(c)}>Voltar</button>
          </div>
        </div>
      )}
      <div className="nao-imprime" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12, fontSize: 12, color: c.suave }}>
        <label>Agrupar por{' '}
          <select value={grupo} onChange={(e) => setGrupo(e.target.value)} style={{ padding: '5px 8px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto }}>
            <option value="">Sem agrupamento</option>
            {Object.entries(GRUPOS).map(([k, r]) => <option key={k} value={k}>{r}</option>)}
          </select>
        </label>
        {mostraVoto && (() => {
          const { aprovaveis, deFora } = separarParaAprovarTodos(visiveis(encaminhados), meus) // só o que está na tela: com filtro, o que está escondido não é aprovado em bloco
          if (aprovaveis.length === 0 && deFora.length === 0) return null
          return (
            <>
              {aprovaveis.length > 0 && <button disabled={ocupado} onClick={() => setMeus((m) => { const n = { ...m }; for (const i of aprovaveis) n[i.id] = { decisao: 'Aprovado' }; return n })} style={botao(c)} title="Marca como Aprovado só o que ainda não tem voto seu. Nada é gravado até clicar em Salvar meus votos.">Aprovar todos sem voto ({aprovaveis.length} · {reais(aprovaveis.reduce((s, i) => s + i.valorCentavos, 0))})</button>}
              {deFora.length > 0 && <span style={{ fontSize: 12, color: '#92400E' }}>{deFora.length} ficam para decidir um a um (fatura de cartão, aviso de título que reaparece ou aprovação excepcional).</span>}
            </>
          )
        })()}
        {mostraVoto && nMeus > 0 && <button disabled={ocupado} onClick={() => setMeus({})} style={botao(c)} title="Desfaz o que você marcou e ainda não salvou.">Limpar marcações não salvas</button>}
        {naCiencia && <button disabled={ocupado || Object.values(selObs).filter(Boolean).length === 0} onClick={() => { setObsTexto(''); setObsAberta(true) }} style={botao(c)}>Comentar os marcados ({Object.values(selObs).filter(Boolean).length})</button>}
      </div>
      <div className="nao-imprime" style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 12, fontSize: 12, color: c.suave }}>
        <label>Buscar{' '}
          <input type="search" value={filtros.texto} onChange={(e) => setFiltros((f) => ({ ...f, texto: e.target.value }))} placeholder="fornecedor, descrição, valor..." style={{ padding: '5px 8px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto, width: 210 }} />
        </label>
        <label>Situação{' '}
          <select value={filtros.situacao} onChange={(e) => setFiltros((f) => ({ ...f, situacao: e.target.value }))} style={{ padding: '5px 8px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto }}>
            <option value="">Todas</option>
            <option value="Aprovado">Aprovado</option>
            <option value="Adiado">Adiado</option>
            <option value="Pendente">Sem decisão</option>
            {mostraVoto && <option value="semMeuVoto">Sem o meu voto</option>}
          </select>
        </label>
        {seletor('categoria', 'Categoria')}
        {seletor('centroCusto', 'Centro de custo')}
        {seletor('cliente', 'Cliente')}
        {seletor('setor', 'Setor')}
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><input type="checkbox" checked={filtros.soAtrasados} onChange={(e) => setFiltros((f) => ({ ...f, soAtrasados: e.target.checked }))} /> Só atrasados</label>
        {(filtrando || ordem) && <button type="button" onClick={() => { setFiltros(FILTROS_VAZIOS); setOrdem(null) }} style={botao(c)}>Limpar filtros e ordem</button>}
        <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 8 }}>
          <button type="button" disabled={exportando} onClick={baixarExcel} style={botao(c)} title="Baixa a planilha com o que está na tela (respeita filtros e ordem)">{exportando ? 'Gerando...' : 'Baixar Excel'}</button>
          <button type="button" onClick={() => window.print()} style={botao(c)} title="Abre a impressão: escolha Salvar como PDF. Sai o que está na tela (respeita filtros e ordem)">Imprimir / salvar PDF</button>
        </span>
      </div>
      <style>{'.so-imprime { display: none } @media print { .so-imprime { display: block !important } }'}</style>
      {!(encaminhada || validando) && <div className="so-imprime" style={{ fontSize: 12, fontWeight: 700, marginBottom: 8, color: '#000' }}>RASCUNHO: lista em andamento ({lista.status}). Não é o registro final do que foi aprovado.</div>}
      {filtrando && <div className="so-imprime" style={{ fontSize: 12, marginBottom: 8, color: '#000' }}>Filtros aplicados: {rotuloFiltros()}</div>}
      {naCiencia && obsAberta && (
        <div className="nao-imprime" style={{ background: c.card, border: `1px solid ${c.borda}`, borderRadius: 14, padding: '12px 18px', marginBottom: 16 }}>
          <div style={{ fontWeight: 800, color: c.texto, marginBottom: 4 }}>Observação para {Object.values(selObs).filter(Boolean).length} pagamento(s)</div>
          <div style={{ fontSize: 12, color: c.suave, marginBottom: 6 }}>O texto aparece para o {cargoC} e para a Diretoria. Deixe vazio e salve para apagar a observação.</div>
          <textarea value={obsTexto} onChange={(e) => setObsTexto(e.target.value)} rows={3} maxLength={400} placeholder="Ex.: negociação em andamento, contrato ainda não localizado" style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.bg || c.card, color: c.texto }} />
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button disabled={ocupado} onClick={async () => { const ok = await aoObservacao(Object.keys(selObs).filter((k) => selObs[k]), obsTexto); if (ok) { setObsAberta(false); setSelObs({}); setObsTexto('') } }} style={botao(c, true)}>Salvar observação</button>
            <button disabled={ocupado} onClick={() => setObsAberta(false)} style={botao(c)}>Voltar</button>
          </div>
        </div>
      )}
      {(() => {
        const revisar = lista.itens.filter((i) => i.conferencia && i.conferencia.revisarCentro)
        if (!revisar.length) return null
        return bloco(`Centros de custo a revisar (${revisar.length})`, 'Pagamentos com ordem de compra lançados no centro ADMINISTRATIVO. Se a despesa é de um projeto, o Financeiro corrige o centro de custo no OPP; se é da empresa, nada a fazer.', (
          <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead><tr style={{ textAlign: 'left', color: c.fraco }}><th style={{ padding: '6px 8px' }}>Vencimento</th><th style={{ padding: '6px 8px' }}>Fornecedor</th><th style={{ padding: '6px 8px' }}>Descrição</th><th style={{ padding: '6px 8px' }}>Centro de custo</th><th style={{ padding: '6px 8px', textAlign: 'right' }}>Valor</th></tr></thead>
            <tbody>{revisar.map((i) => (
              <tr key={i.id} style={{ borderTop: `1px solid ${c.borda}`, color: c.texto }}>
                <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{dataBR(i.vencimento)}</td>
                <td style={{ padding: '6px 8px', fontWeight: 700 }}>{i.fornecedor}</td>
                <td style={{ padding: '6px 8px' }}>{i.descricao || ''}</td>
                <td style={{ padding: '6px 8px' }}>{i.centroCusto || 'ADMINISTRATIVO'}</td>
                <td style={{ padding: '6px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>{reais(i.valorCentavos)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ))
      })()}
      {bloco(euAjusto ? 'Solicitados' : `Encaminhados pelo ${cargoC}`, euAjusto ? 'O que está na lista para a aprovação. Retire o que não deve seguir.' : 'Os pagamentos que quem monta a lista trouxe para autorização.', tabela(encaminhados, 'Nenhum item encaminhado.'), somaDoBloco(encaminhados))}
      {bloco(euAjusto ? 'Adiados e não encaminhados' : 'Demais pagamentos do período e atrasados (não encaminhados)', euAjusto ? 'Estavam na leitura do OPP e ficaram de fora ou foram vetados. Pode incluí-los de volta.' : 'Para a diretoria saber que há mais a pagar; pode incluir qualquer um, aprovando-o.', tabela(demais, 'Nada além do que foi encaminhado.'), somaDoBloco(demais))}
      {euAjusto && bloco('Novos no OPP', 'Títulos lançados no OPP depois da lista (por exemplo uma negociação que fechou). Lance no OPP, clique em Atualizar e inclua na lista.', (
        <div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8, fontSize: 12, color: c.suave }}>
            <button disabled={ocupado || lendoNovos} onClick={async () => { setLendoNovos(true); try { const d = await aoBuscarNovos(); if (d) { setNovos(d); setSelNovos({}) } } finally { setLendoNovos(false) } }} style={botao(c, true)}>{lendoNovos ? 'Lendo o OPP...' : 'Atualizar do OPP'}</button>
            {novos && <span>Lido em {new Date(novos.lidoEm).toLocaleString('pt-BR')}. {novos.novos.length} título(s) fora da lista.</span>}
            {novos && Object.values(selNovos).filter(Boolean).length > 0 && <button disabled={ocupado} onClick={async () => { const ok = await aoIncluirNovos(Object.keys(selNovos).filter((k) => selNovos[k])); if (ok) { setNovos(null); setSelNovos({}) } }} style={botao(c, true)}>Incluir {Object.values(selNovos).filter(Boolean).length} na lista</button>}
          </div>
          {!novos ? <div style={{ fontSize: 13, color: c.suave }}>Clique em "Atualizar do OPP" para ver o que entrou depois da lista.</div> : novos.truncado ? <div style={{ fontSize: 13, color: c.ruim }}>A leitura do OPP pode estar incompleta. Avise o desenvolvimento.</div> : novos.novos.length === 0 ? <div style={{ fontSize: 13, color: c.suave }}>Nada novo no OPP além do que já está na lista.</div> : (
            <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr style={{ textAlign: 'left', color: c.fraco }}><th style={{ padding: '6px 8px' }}>Incluir</th><th style={{ padding: '6px 8px' }}>Vencimento</th><th style={{ padding: '6px 8px' }}>Fornecedor</th><th style={{ padding: '6px 8px', textAlign: 'right' }}>Valor</th></tr></thead>
              <tbody>{novos.novos.map((n) => (
                <tr key={n.id} style={{ borderTop: `1px solid ${c.borda}`, color: c.texto, verticalAlign: 'top' }}>
                  <td style={{ padding: '6px 8px' }}><input type="checkbox" aria-label="Incluir título novo" disabled={n.emAutorizacao} checked={!!selNovos[n.id]} onChange={(e) => setSelNovos((m) => ({ ...m, [n.id]: e.target.checked }))} /></td>
                  <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{dataBR(n.vencimento)}{n.diasAtraso ? <span style={{ color: c.ruim, fontSize: 11 }}> ({n.diasAtraso}d atraso)</span> : null}</td>
                  <td style={{ padding: '6px 8px' }}><div style={{ fontWeight: 700 }}>{n.fornecedor}</div><div style={{ color: c.suave, fontSize: 12 }}>{n.descricao}</div>
                    {(n.categoria || n.centroCusto || n.cliente || n.setor) && <div style={{ fontSize: 11, color: c.fraco }}>{[n.categoria, n.centroCusto, n.cliente, n.setor].filter(Boolean).join(' · ')}</div>}
                    {n.emAutorizacao && <div style={{ fontSize: 11, fontWeight: 700, color: c.alerta }}>Já tem autorização excepcional em andamento: não entra na lista.</div>}
                    {n.aviso && <div style={{ fontSize: 11, fontWeight: 700, color: c.alerta }}>{n.aviso}</div>}</td>
                  <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 800, whiteSpace: 'nowrap' }}>{reais(n.valorCentavos)}</td>
                </tr>))}</tbody>
            </table></div>
          )}
        </div>
      ))}
    </div>
  )
}

function botao(c, ativo) {
  return { padding: '7px 14px', borderRadius: 8, border: `1.5px solid ${ativo ? '#7C3AED' : c.borda}`, background: ativo ? '#EDE9FE' : c.card, color: ativo ? '#7C3AED' : c.texto, fontWeight: 700, fontSize: 12, cursor: 'pointer' }
}

export default function ListaPagamento() {
  const { id } = useParams()
  const { isDark } = useTheme()
  const c = { bg: isDark ? '#0F172A' : '#F8FAFC', card: isDark ? '#1E293B' : '#ffffff', borda: isDark ? '#334155' : '#E2E8F0', texto: isDark ? '#F1F5F9' : '#0F172A', suave: isDark ? '#94A3B8' : '#475569', fraco: isDark ? '#64748B' : '#94A3B8', ruim: '#B91C1C', alerta: '#B45309' }
  const [lista, setLista] = useState(null)
  const [meus, setMeus] = useState({})
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const [saldo, setSaldo] = useState(null) // total que conta dos saldos do OPP; só Diretoria e Financeiro leem (os demais recebem 403 e não veem)
  useEffect(() => { api.get('/diretoria/saldo-total').then((r) => setSaldo(r.data)).catch(() => {}) }, [])

  const carregar = useCallback(async () => {
    try { const r = await api.get(`/pagamentos/listas/${id}`); setLista(r.data); setMeus({}); setErro('') }
    catch (e) { setErro(e.response?.data?.error || 'Não consegui abrir esta lista.'); return }
    // Conferência automática (só leitura, vem depois para não atrasar a lista): se falhar, a lista segue sem ela.
    try { const r = await api.get(`/pagamentos/listas/${id}/conferencia`); setLista((l) => (l ? { ...l, itens: l.itens.map((i) => ({ ...i, conferencia: r.data.itens[String(i.id)] || null })), totaisConferencia: r.data.totais } : l)) } catch { /* sem conferência */ }
  }, [id])
  useEffect(() => { carregar() }, [carregar])

  async function acao(fn, ok) {
    setOcupado(true)
    try { await fn(); if (ok) toast.success(ok); await carregar() }
    catch (e) { toast.error(e.response?.data?.error || 'Erro na operação') }
    finally { setOcupado(false) }
  }

  if (erro) return <div style={{ maxWidth: 900, margin: '0 auto', color: c.ruim }}>{erro} <Link to="/pagamentos">Voltar</Link></div>
  if (!lista) return <div style={{ color: c.suave, padding: 30 }}>Carregando...</div>
  return (
    <div style={{ maxWidth: 1100, margin: '0 auto', paddingBottom: 40 }}>
      <style>{'@media print { .nao-imprime { display: none !important } body { background: #fff !important } }'}</style>
      <div className="nao-imprime" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <Link to="/pagamentos" style={{ color: '#7C3AED', fontWeight: 700, fontSize: 13 }}>Pagamentos da semana</Link>
          {saldo && (
            <div title={`Saldo das contas lido no OPP em ${new Date(saldo.lidoEm).toLocaleString('pt-BR')}, somando ${saldo.contasNaSoma} conta(s). O mesmo número do bloco Saldos da Reunião da Diretoria.`}
              style={{ background: c.card, border: `1px solid ${c.borda}`, borderRadius: 10, padding: '6px 12px', color: c.texto }}>
              <div style={{ fontSize: 11, color: c.suave }}>Total que conta (sem cartão, investimentos, Inter e Fundo Fixo)</div>
              <div style={{ fontSize: 16, fontWeight: 900, color: saldo.totalCentavos < 0 ? '#B91C1C' : c.texto }}>{reais(saldo.totalCentavos)}</div>
            </div>
          )}
        </div>
        <a href="/diretoria" target="_blank" rel="noopener noreferrer" style={{ ...botao(c), textDecoration: 'none', display: 'inline-block' }} title="Abre a Reunião da Diretoria em outra aba, sem sair desta lista">Abrir Reunião da Diretoria em nova aba</a>
      </div>
      <ListaView saldoCentavos={saldo ? saldo.totalCentavos : null} lista={lista} c={c} meus={meus} setMeus={setMeus} ocupado={ocupado} meuId={lista.meuId}
        aoCiencia={(marcados) => acao(() => api.post(`/pagamentos/listas/${id}/ciencia`, marcados ? { marcados } : {}), marcados ? 'Ciência registrada; os não marcados ficaram vetados.' : 'Ciência registrada.')}
        aoSalvarVotos={() => acao(() => api.post(`/pagamentos/listas/${id}/votos`, { votos: Object.entries(meus).map(([idItem, v]) => ({ idItem, decisao: v.decisao, motivo: v.motivo })) }), 'Votos salvos. A decisão ainda não foi enviada: clique em "Concluir a minha decisão" quando terminar.')}
        aoConcluir={(cienteSaldoNegativo) => {
          const n = Object.keys(meus).length
          const texto = n > 0 ? `Salvar os ${n} voto(s) marcados e concluir a sua decisão? Depois disso você só vota de novo se a lista for devolvida.` : 'Concluir a sua decisão? Depois disso você só vota de novo se a lista for devolvida.'
          if (!window.confirm(texto)) return
          acao(async () => {
            let salvou = false
            if (n > 0) { await api.post(`/pagamentos/listas/${id}/votos`, { votos: Object.entries(meus).map(([idItem, v]) => ({ idItem, decisao: v.decisao, motivo: v.motivo })) }); salvou = true }
            try { await api.post(`/pagamentos/listas/${id}/concluir`, cienteSaldoNegativo ? { cienteSaldoNegativo: true } : {}) }
            catch (e) {
              if (e.response?.data?.codigo === 'SALDO_NEGATIVO') { // o servidor leu o saldo de novo e ele fica negativo: atualiza o card e mostra a caixa de ciência
                try { const r = await api.get('/diretoria/saldo-total'); setSaldo(r.data) } catch { /* mantém o que está na tela */ }
                toast.error('O saldo projetado ficou negativo com o saldo atual do OPP. Marque a declaração de ciência e conclua de novo.', { duration: 8000 })
                await carregar(); return
              }
              if (salvou) { toast('Seus votos foram salvos, mas a decisão NÃO foi concluída.', { icon: '⚠️' }); await carregar() } throw e
            }
          }, 'Votos salvos e decisão concluída.')
        }}
        aoEncaminhar={() => { if (window.confirm('Encaminhar ao Financeiro o que foi aprovado? O que foi adiado fica de fora e a lista não muda mais.')) acao(() => api.post(`/pagamentos/listas/${id}/encaminhar`), 'Lista encaminhada ao Financeiro.') }}
        aoDevolver={() => {
          const justificativa = window.prompt('Pedido de reavaliação para a diretoria: explique por que devolve a lista (mínimo 20 caracteres). Ex.: o pagamento X adiado é o do contrato Y e precisa sair esta semana.')
          if (!justificativa) return
          const itens = lista.itens.filter((i) => i.situacao === 'Adiado' && i.divergencia).map((i) => ({ idItem: i.id, texto: justificativa }))
          acao(() => api.post(`/pagamentos/listas/${id}/devolver`, { justificativa, itens }), 'Lista devolvida para reavaliação.')
        }}
        aoDevolverAjuste={(motivo, naoLocalizados = []) => { const nao = new Set(naoLocalizados.map(String)); const itens = lista.itens.filter((i) => nao.has(String(i.id)) || (i.conferencia && i.conferencia.situacao === 'DIVERGE')).map((i) => ({ idItem: i.id, texto: nao.has(String(i.id)) ? 'Não localizado ou não reconhecido por quem deu a ciência' : i.conferencia.resumo })); return acao(() => api.post(`/pagamentos/listas/${id}/devolver-ajuste`, { motivo, itens }), 'Lista devolvida para ajuste.') }}
        aoAjustar={(corpo) => acao(() => api.post(`/pagamentos/listas/${id}/ajustar`, corpo))}
        aoObservacao={async (itens, texto) => { try { await api.post(`/pagamentos/listas/${id}/observacoes`, { itens, texto }); toast.success('Observação salva.'); await carregar(); return true } catch (e) { toast.error(e.response?.data?.error || 'Erro ao salvar a observação'); return false } }}
        aoBuscarNovos={async () => { try { const r = await api.get(`/pagamentos/listas/${id}/novos`, { timeout: 120000 }); return r.data } catch (e) { toast.error(e.response?.data?.error || 'Erro ao ler o OPP'); return null } }}
        aoIncluirNovos={async (idsTitulos) => {
          let confirma = false
          for (let tentativa = 0; tentativa < 2; tentativa++) {
            try { await api.post(`/pagamentos/listas/${id}/ajustar`, { incluirNovos: idsTitulos, confirmaReaparecidos: confirma }); toast.success('Incluído na lista.'); await carregar(); return true } catch (e) {
              const d = e.response?.data
              if (d?.codigo === 'REAPARECE' && !confirma && window.confirm(`ATENÇÃO: ${d.error}\n\n${d.itens.map((x) => `• ${x.fornecedor} (${reais(x.valorCentavos)})`).join('\n')}\n\nIncluir mesmo assim?`)) { confirma = true; continue }
              if (d?.codigo !== 'REAPARECE') toast.error(d?.error || 'Erro ao incluir')
              return false
            }
          }
          return false
        }}
        aoReenviar={() => { if (window.confirm('Reenviar a lista ajustada? O Par confere de novo se cada pagamento ainda está em aberto no OPP.')) acao(() => api.post(`/pagamentos/listas/${id}/reenviar`), 'Lista reenviada.') }}
        aoCancelar={() => { const motivo = window.prompt('Por que cancelar esta lista? (mínimo 10 caracteres) Ela sai do fluxo e libera a abertura de outra.'); if (motivo) acao(() => api.post(`/pagamentos/listas/${id}/cancelar`, { motivo }), 'Lista cancelada.') }} />
    </div>
  )
}
