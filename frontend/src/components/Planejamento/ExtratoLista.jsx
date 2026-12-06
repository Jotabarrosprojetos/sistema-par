// Lista do Extrato Financeiro por Projeto no padrão do Par: cards com soma, filtros, colunas, ordem, Excel e PDF.
import { useMemo, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { formatBRL } from '../../utils/formatters'
import TabelaPar, { ColunasPar } from '../tabelaPar/TabelaPar'
import ExportarPar from '../tabelaPar/ExportarPar'
import { useTabelaPar } from '../tabelaPar/useTabelaPar'
import { BotaoPar, ChipPar, CardsResumo, COR, useTokens } from '../tabelaPar/ui'

const SETORES = ['Arquitetura', 'Infraestrutura', 'Saneamento']
const MARGEM_MINIMA = 23
const r = (p) => p.resumo || {}

export default function ExtratoLista({ projetos, textoAlerta = {}, onAbrir, acoesExtras }) {
  const t = useTokens()
  const { user } = useAuth()
  const ehPO = (user?.perfilCadastro || user?.perfil) === 'PO'
  const [f, setF] = useState({ busca: '', cliente: '', setor: '', status: '', card: '' })

  const clientes = useMemo(() => [...new Set(projetos.map((p) => p.cliente).filter(Boolean))].sort(), [projetos])
  const statusList = useMemo(() => [...new Set(projetos.map((p) => p.status).filter(Boolean))].sort(), [projetos])

  const base = useMemo(() => projetos.filter((p) => {
    if (f.busca) {
      const q = f.busca.toLowerCase()
      if (!`${p.nome || ''} ${p.centroCusto || ''} ${p.cliente || ''}`.toLowerCase().includes(q)) return false
    }
    if (f.cliente && p.cliente !== f.cliente) return false
    if (f.setor && (p.setor || '') !== f.setor) return false
    if (f.status && p.status !== f.status) return false
    return true
  }), [projetos, f.busca, f.cliente, f.setor, f.status])

  const margemBaixa = (p) => (r(p).margemEfetivada != null && r(p).margemEfetivada < MARGEM_MINIMA)
  const passaCard = (p) => (f.card === 'semDados' ? !!p.semDados : f.card === 'margem' ? margemBaixa(p) : f.card === 'comDados' ? !p.semDados : true)
  const linhas = useMemo(() => base.filter(passaCard), [base, f.card]) // eslint-disable-line

  const receitas = base.reduce((s, p) => s + (p.financeiro?.receitas10?.total || 0), 0)
  const despesas = base.reduce((s, p) => s + (p.financeiro?.totalDespesas || 0), 0)
  const semDados = base.filter((p) => p.semDados)
  const abaixo = base.filter(margemBaixa)
  const alternar = (c) => setF((x) => ({ ...x, card: x.card === c ? '' : c }))

  const colunas = useMemo(() => [
    { chave: 'nome', titulo: 'Projeto', largura: 300, fixa: true, valor: (p) => p.nome || '', render: (p) => <b title={p.nome}>{p.nome}</b> },
    { chave: 'cliente', titulo: 'Cliente', largura: 200, valor: (p) => p.cliente || '' },
    { chave: 'setor', titulo: 'Setor', largura: 120, valor: (p) => p.setor || '' },
    { chave: 'cc', titulo: 'Centro de custo', largura: 190, valor: (p) => (p.centroCusto === '—' ? '' : p.centroCusto || ''),
      render: (p) => (p.centroCusto === '—' ? <span style={{ color: COR.vermelho, fontWeight: 700 }}>Não definido</span> : <span style={{ color: COR.acao, fontWeight: 700 }}>{p.centroCusto}</span>),
      exportar: (p) => (p.centroCusto === '—' ? 'Não definido' : p.centroCusto) },
    { chave: 'status', titulo: 'Status', largura: 150, valor: (p) => p.status || '' },
    { chave: 'recebido', soma: true, titulo: 'Recebido', largura: 130, alinhar: 'right', valor: (p) => r(p).recebido || 0, render: (p) => <b style={{ color: COR.verde }}>{formatBRL(r(p).recebido)}</b>, exportar: (p) => formatBRL(r(p).recebido) },
    { chave: 'aReceber', soma: true, titulo: 'A receber', largura: 130, alinhar: 'right', valor: (p) => r(p).aReceber || 0, render: (p) => formatBRL(r(p).aReceber), exportar: (p) => formatBRL(r(p).aReceber) },
    { chave: 'pago', soma: true, titulo: 'Pago', largura: 130, alinhar: 'right', valor: (p) => r(p).pago || 0, render: (p) => formatBRL(r(p).pago), exportar: (p) => formatBRL(r(p).pago) },
    { chave: 'aPagar', soma: true, titulo: 'A pagar', largura: 130, alinhar: 'right', valor: (p) => r(p).aPagar || 0, render: (p) => formatBRL(r(p).aPagar), exportar: (p) => formatBRL(r(p).aPagar) },
    { chave: 'tercPrev', soma: true, titulo: 'Terceirizados previsto no plano', largura: 170, alinhar: 'right', valor: (p) => p.ocs?.budget || 0, render: (p) => (p.ocs?.budget > 0 ? formatBRL(p.ocs.budget) : '—'), exportar: (p) => (p.ocs?.budget > 0 ? formatBRL(p.ocs.budget) : '') },
    { chave: 'tercContr', soma: true, titulo: 'Terceirizados contratado', largura: 160, alinhar: 'right', valor: (p) => p.ocs?.contratado || 0,
      render: (p) => (p.ocs?.contratado > 0 ? <b style={{ color: p.ocs.budget > 0 && p.ocs.contratado > p.ocs.budget ? COR.vermelho : undefined }}>{formatBRL(p.ocs.contratado)}</b> : '—'),
      exportar: (p) => (p.ocs?.contratado > 0 ? formatBRL(p.ocs.contratado) : '') },
    { chave: 'margem', titulo: 'Margem efetivada', largura: 170, alinhar: 'right', valor: (p) => (r(p).margemEfetivada == null ? null : r(p).margemEfetivada),
      render: (p) => (r(p).margemEfetivada == null ? '—' : <b style={{ color: r(p).margemEfetivada >= MARGEM_MINIMA ? COR.verde : COR.vermelho }}>{Number(r(p).margemEfetivada).toFixed(1)}%</b>),
      exportar: (p) => (r(p).margemEfetivada == null ? '' : `${Number(r(p).margemEfetivada).toFixed(1)}%`) },
    { chave: 'alertas', titulo: 'Alertas', largura: 220, valor: (p) => (p.alertas || []).length, render: (p) => ((p.alertas || []).length ? (p.alertas || []).map((a) => textoAlerta[a] || a).join('; ') : '—'),
      exportar: (p) => (p.alertas || []).map((a) => textoAlerta[a] || a).join('; ') },
  ], [textoAlerta])
  const tabela = useTabelaPar('extrato-por-projeto', colunas, { ocultas: ['alertas'] })
  const ordenadas = tabela.ordenar(linhas)

  const ativo = f.busca || f.cliente || f.setor || f.status || f.card
  const descricao = [f.setor, f.cliente, f.status, f.card === 'semDados' && 'sem dados do OPP', f.card === 'margem' && `margem abaixo de ${MARGEM_MINIMA}%`, f.busca && `busca "${f.busca}"`].filter(Boolean).join(' · ')
  const campo = { padding: '8px 12px', borderRadius: 8, border: `1.5px solid ${t.borda}`, background: t.card, color: t.texto, fontSize: 13, fontFamily: 'inherit' }
  const rotulo = { fontSize: 11, fontWeight: 800, color: t.cinza, textTransform: 'uppercase', letterSpacing: '0.06em', marginRight: 2 }

  // Os mesmos cartões vão para a tela e para o topo do PDF.
  const cartoesResumo = [
      { rotulo: 'Projetos no filtro', valor: base.length, sub: `${base.length - semDados.length} com dados do OPP`, onClick: () => setF((x) => ({ ...x, card: '' })), ativo: !f.card },
      { rotulo: 'Receitas lançadas', valor: formatBRL(receitas), tom: 'ok', sub: 'recebido e a receber' },
      { rotulo: 'Despesas lançadas', valor: formatBRL(despesas), tom: 'critico', sub: 'pago e a pagar' },
      { rotulo: 'Saldo', valor: formatBRL(receitas - despesas), tom: receitas >= despesas ? 'ok' : 'critico', sub: 'receitas menos despesas' },
      { rotulo: 'Sem dados do OPP', valor: semDados.length, tom: semDados.length ? 'atencao' : undefined, sub: 'centro de custo não vinculado', onClick: () => alternar('semDados'), ativo: f.card === 'semDados' },
      { rotulo: `Margem abaixo de ${MARGEM_MINIMA}%`, valor: abaixo.length, tom: abaixo.length ? 'critico' : undefined, onClick: () => alternar('margem'), ativo: f.card === 'margem' },
    ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <CardsResumo itens={cartoesResumo} />

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={f.cliente} onChange={(e) => setF({ ...f, cliente: e.target.value })} aria-label="Cliente" style={{ ...campo, maxWidth: 240 }}>
          <option value="">Cliente: todos</option>
          {clientes.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        {!ehPO && ['', ...SETORES].map((s) => <ChipPar key={s || 'todos'} ativo={f.setor === s} onClick={() => setF({ ...f, setor: s })}>{s || 'Todos os setores'}</ChipPar>)}
        <input value={f.busca} onChange={(e) => setF({ ...f, busca: e.target.value })} placeholder="Buscar projeto, cliente ou centro de custo" aria-label="Buscar" style={{ ...campo, width: 280 }} />
        {ativo && <BotaoPar variante="perigo" onClick={() => setF({ busca: '', cliente: '', setor: '', status: '', card: '' })}>Limpar</BotaoPar>}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          {acoesExtras}
          <ColunasPar colunas={colunas} tabela={tabela} />
          <ExportarPar cartoes={cartoesResumo} titulo="Extrato Financeiro por Projeto" nomeArquivo="Extrato_por_projeto" linhas={ordenadas} colunas={tabela.colunasVisiveis}
            opcoesAgrupar={[{ rotulo: 'Cliente', get: (p) => p.cliente }, { rotulo: 'Setor', get: (p) => p.setor }]} descricaoFiltro={descricao} />
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={rotulo}>Status</span>
        {statusList.map((s) => <ChipPar key={s} ativo={f.status === s} onClick={() => setF({ ...f, status: f.status === s ? '' : s })}>{s}</ChipPar>)}
      </div>

      <TabelaPar colunas={colunas} linhas={ordenadas} tabela={tabela} chaveLinha={(p) => p.id} onLinhaClick={(p) => onAbrir(p.id)}
        vazio="Nenhum projeto encontrado com os filtros aplicados" />
    </div>
  )
}
