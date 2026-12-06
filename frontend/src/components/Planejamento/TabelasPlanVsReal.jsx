// Tabelas internas do Planejamento Financeiro no padrão do Par (ordem, largura, colunas, Excel e PDF).
import { useMemo, useState } from 'react'
import { formatBRL } from '../../utils/formatters'
import TabelaPar, { ColunasPar } from '../tabelaPar/TabelaPar'
import ExportarPar from '../tabelaPar/ExportarPar'
import { useTabelaPar } from '../tabelaPar/useTabelaPar'
import { BotaoPar, ChipPar, CardsResumo, COR, useTokens } from '../tabelaPar/ui'

const dataBR = (iso) => (iso ? new Date(String(iso).slice(0, 10) + 'T00:00:00').toLocaleDateString('pt-BR') : '')
const concluida = (m) => m.statusFisico === 'Concluída' || m.statusFisico === 'Concluido'

function Selo({ ok, children }) {
  return (
    <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 6, background: ok ? COR.verdeFundo : COR.ambarFundo, color: ok ? COR.verde : COR.ambar }}>{children}</span>
  )
}

/** Medições, planejado contra realizado. */
export function TabelaMedicoesPVR({ medicoes, nomeProjeto }) {
  const colunas = useMemo(() => [
    { chave: 'etapa', titulo: 'Etapa', largura: 220, fixa: true, valor: (m) => m.etapa || '' },
    { chave: 'perc', soma: true, formatarSoma: (n) => `${n.toFixed(2).replace('.', ',')}%`, titulo: 'Percentual', largura: 100, alinhar: 'right', valor: (m) => parseFloat(String(m.percentual || 0).replace(',', '.')) || 0, render: (m) => (m.percentual ? `${m.percentual}%` : '—'), exportar: (m) => (m.percentual ? `${m.percentual}%` : '') },
    { chave: 'prev', titulo: 'Data prevista', largura: 130, valor: (m) => m.dataPrevisaoPlanejada || '', render: (m) => dataBR(m.dataPrevisaoPlanejada) || '—', exportar: (m) => dataBR(m.dataPrevisaoPlanejada) },
    { chave: 'real', titulo: 'Data realizada', largura: 130, valor: (m) => m.dataRealizacao || '', render: (m) => dataBR(m.dataRealizacao) || '—', exportar: (m) => dataBR(m.dataRealizacao) },
    { chave: 'desvio', titulo: 'Desvio (dias)', largura: 120, alinhar: 'right', valor: (m) => (m.atrasoDias == null ? null : m.atrasoDias),
      render: (m) => (m.atrasoDias == null || m.atrasoDias === 0 ? '—' : <b style={{ color: m.atrasoDias > 0 ? COR.vermelho : COR.verde }}>{m.atrasoDias > 0 ? `+${m.atrasoDias}` : m.atrasoDias}</b>),
      exportar: (m) => (m.atrasoDias == null ? '' : m.atrasoDias) },
    { chave: 'status', titulo: 'Situação', largura: 140, valor: (m) => m.statusFisico || 'Pendente', render: (m) => <Selo ok={concluida(m)}>{m.statusFisico || 'Pendente'}</Selo> },
  ], [])
  const tabela = useTabelaPar('plan-financeiro-medicoes', colunas)
  const itens = useMemo(() => medicoes.map((m, i) => ({ ...m, _k: i })), [medicoes])
  const linhas = tabela.ordenar(itens)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
        <ColunasPar colunas={colunas} tabela={tabela} />
        <ExportarPar titulo={`Medições, planejado e realizado${nomeProjeto ? ' - ' + nomeProjeto : ''}`} nomeArquivo="Medicoes_plan_vs_real" linhas={linhas} colunas={tabela.colunasVisiveis}
          opcoesAgrupar={[{ rotulo: 'Situação', get: (m) => m.statusFisico || 'Pendente' }]} descricaoFiltro={nomeProjeto || ''} />
      </div>
      <TabelaPar colunas={colunas} linhas={linhas} tabela={tabela} chaveLinha={(m) => m._k} alturaMax="420px"
        estiloLinha={(m) => (m.atrasoDias > 0 ? { background: 'rgba(164,38,44,0.05)' } : undefined)} />
    </div>
  )
}

/** Lançamentos de despesa lidos do OPP, com cards de soma e filtros. */
export function TabelaLancamentosOPP({ lancamentos, centroCusto, nomeProjeto }) {
  const t = useTokens()
  const [situacao, setSituacao] = useState('') // '' | 'Pago' | 'Pendente'
  const [fornecedor, setFornecedor] = useState('')
  const [busca, setBusca] = useState('')
  const sit = (l) => (l.liquidado ? 'Pago' : 'Pendente')

  const itens = useMemo(() => lancamentos.map((l, i) => ({ ...l, _k: i })), [lancamentos])
  const fornecedores = useMemo(() => [...new Set(itens.map((l) => l.fornecedor).filter(Boolean))].sort(), [lancamentos])
  const base = useMemo(() => itens.filter((l) => {
    if (fornecedor && l.fornecedor !== fornecedor) return false
    if (busca) {
      const b = busca.toLowerCase()
      if (!`${l.oc || ''} ${l.descricao || ''} ${l.fornecedor || ''}`.toLowerCase().includes(b)) return false
    }
    return true
  }), [itens, fornecedor, busca])
  const filtradas = useMemo(() => base.filter((l) => !situacao || sit(l) === situacao), [base, situacao])
  const soma = (arr) => arr.reduce((s, l) => s + (Number(l.valor) || 0), 0)
  const pagas = base.filter((l) => l.liquidado)
  const pend = base.filter((l) => !l.liquidado)

  const colunas = useMemo(() => [
    { chave: 'oc', titulo: 'OC', largura: 110, valor: (l) => l.oc || '', render: (l) => <b style={{ color: COR.acao }}>{l.oc || '—'}</b> },
    { chave: 'descricao', titulo: 'Descrição', largura: 320, fixa: true, valor: (l) => l.descricao || '', render: (l) => <span title={l.descricao}>{l.descricao || '—'}</span> },
    { chave: 'fornecedor', titulo: 'Fornecedor', largura: 220, valor: (l) => l.fornecedor || '' },
    { chave: 'data', titulo: 'Vencimento', largura: 120, valor: (l) => (l.data ? new Date(l.data).getTime() : null), render: (l) => (l.data ? new Date(l.data).toLocaleDateString('pt-BR') : '—'), exportar: (l) => (l.data ? new Date(l.data).toLocaleDateString('pt-BR') : '') },
    { chave: 'valor', soma: true, titulo: 'Valor', largura: 130, alinhar: 'right', valor: (l) => Number(l.valor) || 0, render: (l) => <b>{formatBRL(l.valor)}</b>, exportar: (l) => formatBRL(l.valor) },
    { chave: 'situacao', titulo: 'Situação', largura: 110, valor: sit, render: (l) => <Selo ok={!!l.liquidado}>{sit(l)}</Selo> },
  ], [])
  const tabela = useTabelaPar('plan-financeiro-lancamentos-opp', colunas)
  const linhas = tabela.ordenar(filtradas)
  const campo = { padding: '8px 12px', borderRadius: 8, border: `1.5px solid ${t.borda}`, background: t.card, color: t.texto, fontSize: 13, fontFamily: 'inherit' }
  const filtroAtivo = situacao || fornecedor || busca
  const descricao = [centroCusto, situacao, fornecedor, busca && `busca "${busca}"`].filter(Boolean).join(' · ')

  // Os mesmos cartões vão para a tela e para o topo do PDF.
  const cartoesResumo = [
      { rotulo: 'Total de despesas', valor: formatBRL(soma(base)), sub: `${base.length} lançamentos`, onClick: () => setSituacao(''), ativo: !situacao },
      { rotulo: 'Total pago', valor: formatBRL(soma(pagas)), tom: 'ok', sub: `${pagas.length} lançamentos`, onClick: () => setSituacao(situacao === 'Pago' ? '' : 'Pago'), ativo: situacao === 'Pago' },
      { rotulo: 'A pagar', valor: formatBRL(soma(pend)), tom: pend.length ? 'atencao' : undefined, sub: `${pend.length} lançamentos`, onClick: () => setSituacao(situacao === 'Pendente' ? '' : 'Pendente'), ativo: situacao === 'Pendente' },
    ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <CardsResumo itens={cartoesResumo} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={fornecedor} onChange={(e) => setFornecedor(e.target.value)} aria-label="Fornecedor" style={{ ...campo, maxWidth: 260 }}>
          <option value="">Fornecedor: todos</option>
          {fornecedores.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
        <ChipPar ativo={situacao === 'Pago'} onClick={() => setSituacao(situacao === 'Pago' ? '' : 'Pago')}>Pago</ChipPar>
        <ChipPar ativo={situacao === 'Pendente'} onClick={() => setSituacao(situacao === 'Pendente' ? '' : 'Pendente')}>Pendente</ChipPar>
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar OC, descrição ou fornecedor" aria-label="Buscar" style={{ ...campo, width: 260 }} />
        {filtroAtivo && <BotaoPar variante="perigo" onClick={() => { setSituacao(''); setFornecedor(''); setBusca('') }}>Limpar</BotaoPar>}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <ColunasPar colunas={colunas} tabela={tabela} />
          <ExportarPar cartoes={cartoesResumo} titulo={`Lançamentos do OPP${nomeProjeto ? ' - ' + nomeProjeto : ''}`} nomeArquivo="Lancamentos_OPP" linhas={linhas} colunas={tabela.colunasVisiveis}
            opcoesAgrupar={[{ rotulo: 'Fornecedor', get: (l) => l.fornecedor || 'Sem fornecedor' }, { rotulo: 'Situação', get: sit }]} descricaoFiltro={descricao} />
        </div>
      </div>
      <TabelaPar colunas={colunas} linhas={linhas} tabela={tabela} chaveLinha={(l) => l._k} alturaMax="520px"
        vazio="Nenhum lançamento com os filtros aplicados" />
    </div>
  )
}
