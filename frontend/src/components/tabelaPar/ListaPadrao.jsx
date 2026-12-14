// Lista padrão do Par: cards de resumo (clicar filtra), filtros por seleção e por chips, busca, colunas escolhidas,
// ordem com hierarquia, largura ajustável, Excel e PDF com a pergunta de agrupar. Cada tela só descreve suas colunas.
import { useMemo, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import TabelaPar, { ColunasPar } from './TabelaPar'
import ExportarPar from './ExportarPar'
import { useTabelaPar } from './useTabelaPar'
import { BotaoPar, ChipPar, CardsResumo, useTokens } from './ui'

/**
 * idTela, titulo, nomeArquivo, linhas, colunas, chaveLinha(l), onLinhaClick(l)?, carregando?, vazio?
 * selecoes: [{ chave, rotulo, get(l) }]       caixas de seleção ("Cliente: todos")
 * chips:    [{ chave, rotulo, get(l), valores?, ocultos? }]  grupos de botões (valores = lista fixa; senão os que existirem);
 *           ocultos = valores que ficam fora da lista até a pessoa clicar neles (ex.: 'Cancelada')
 * setorGet(l): se informado, mostra os botões de setor (some para o PO)
 * busca(l): texto onde procurar
 * cards(linhasNoFiltro): [{ rotulo, valor, sub?, tom?, dica?, filtro?(l) }]   com filtro, o card vira filtro ao clicar
 * agrupar: [{ rotulo, get(l) }]  acoesExtras: botões à esquerda de Colunas
 */
export default function ListaPadrao({
  idTela, titulo, nomeArquivo, linhas, colunas, chaveLinha, onLinhaClick, carregando, vazio,
  selecoes = [], chips = [], setorGet, busca, cards, agrupar = [], acoesExtras, ocultas = [], estiloLinha, alturaMax, textoBusca = 'Buscar',
}) {
  const t = useTokens()
  const { user } = useAuth()
  const ehPO = (user?.perfilCadastro || user?.perfil) === 'PO'
  const [sel, setSel] = useState({})
  const [chp, setChp] = useState({})
  const [setor, setSetor] = useState('')
  const [q, setQ] = useState('')
  const [card, setCard] = useState(-1)

  const opcoes = (get) => [...new Set(linhas.map(get).filter((x) => x !== undefined && x !== null && x !== ''))].sort((a, b) => String(a).localeCompare(String(b), 'pt-BR'))
  const base = useMemo(() => linhas.filter((l) => {
    for (const s of selecoes) if (sel[s.chave] && String(s.get(l)) !== sel[s.chave]) return false
    for (const c of chips) {
      if (chp[c.chave] && String(c.get(l)) !== chp[c.chave]) return false
      if (!chp[c.chave] && (c.ocultos || []).includes(String(c.get(l)))) return false
    }
    if (setorGet && setor && String(setorGet(l) || '') !== setor) return false
    if (q && busca && !String(busca(l) || '').toLowerCase().includes(q.toLowerCase())) return false
    return true
  }), [linhas, sel, chp, setor, q]) // eslint-disable-line

  const itensCard = cards ? cards(base) : []
  const filtroDoCard = card >= 0 && itensCard[card] ? itensCard[card].filtro : null
  const filtradas = useMemo(() => (filtroDoCard ? base.filter(filtroDoCard) : base), [base, filtroDoCard])

  const tabela = useTabelaPar(idTela, colunas, { ocultas })
  const ordenadas = tabela.ordenar(filtradas)
  const ativo = q || setor || card >= 0 || Object.values(sel).some(Boolean) || Object.values(chp).some(Boolean)
  const limpar = () => { setSel({}); setChp({}); setSetor(''); setQ(''); setCard(-1) }
  const descricao = [setor, ...selecoes.map((s) => sel[s.chave]), ...chips.map((c) => chp[c.chave]), card >= 0 && itensCard[card]?.rotulo, q && `busca "${q}"`].filter(Boolean).join(' · ')
  const campo = { padding: '8px 12px', borderRadius: 8, border: `1.5px solid ${t.borda}`, background: t.card, color: t.texto, fontSize: 13, fontFamily: 'inherit' }
  const rotulo = { fontSize: 11, fontWeight: 800, color: t.cinza, textTransform: 'uppercase', letterSpacing: '0.06em', marginRight: 2 }
  const SETORES = ['Arquitetura', 'Infraestrutura', 'Saneamento']

  // Os mesmos cartões vão para a tela e para o topo do PDF.
  const cartoesResumo = [
      ...itensCard.map((i, n) => (i.filtro ? { ...i, onClick: () => setCard(card === n ? -1 : n), ativo: card === n } : i)),
    ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {cards && (
        <CardsResumo itens={cartoesResumo} />
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {selecoes.map((s) => (
          <select key={s.chave} value={sel[s.chave] || ''} onChange={(e) => setSel({ ...sel, [s.chave]: e.target.value })} aria-label={s.rotulo} style={{ ...campo, maxWidth: 240 }}>
            <option value="">{s.rotulo}: todos</option>
            {opcoes(s.get).map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        ))}
        {setorGet && !ehPO && ['', ...SETORES].map((s) => <ChipPar key={s || 'todos'} ativo={setor === s} onClick={() => setSetor(s)}>{s || 'Todos os setores'}</ChipPar>)}
        {busca && <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={textoBusca} aria-label="Buscar" style={{ ...campo, width: 250 }} />}
        {ativo && <BotaoPar variante="perigo" onClick={limpar}>Limpar</BotaoPar>}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {acoesExtras}
          <ColunasPar colunas={colunas} tabela={tabela} />
          <ExportarPar cartoes={cartoesResumo} titulo={titulo} nomeArquivo={nomeArquivo} linhas={ordenadas} colunas={tabela.colunasVisiveis} opcoesAgrupar={agrupar} descricaoFiltro={descricao} desabilitado={carregando} />
        </div>
      </div>
      {chips.map((c) => (
        <div key={c.chave} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={rotulo}>{c.rotulo}</span>
          {(c.valores || opcoes(c.get)).map((v) => <ChipPar key={v} ativo={chp[c.chave] === v} onClick={() => setChp({ ...chp, [c.chave]: chp[c.chave] === v ? '' : v })}>{v}</ChipPar>)}
        </div>
      ))}
      <TabelaPar colunas={colunas} linhas={ordenadas} tabela={tabela} chaveLinha={chaveLinha} onLinhaClick={onLinhaClick} estiloLinha={estiloLinha}
        alturaMax={alturaMax} vazio={carregando ? 'Carregando' : (vazio || 'Nada encontrado com os filtros aplicados')} />
    </div>
  )
}
