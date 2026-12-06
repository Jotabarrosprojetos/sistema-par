// Lista de planejamentos da tela Aprovações e Baseline no padrão do Par (pendentes de aprovação ou aprovados).
import { useMemo, useState } from 'react'
import { useAuth } from '../../contexts/AuthContext'
import { parseDinheiro } from '../../utils/dinheiro'
import { formatBRL } from '../../utils/formatters'
import TabelaPar, { ColunasPar } from '../tabelaPar/TabelaPar'
import ExportarPar from '../tabelaPar/ExportarPar'
import { useTabelaPar } from '../tabelaPar/useTabelaPar'
import { BotaoPar, ChipPar, CardsResumo, COR, useTokens } from '../tabelaPar/ui'

const SETORES = ['Arquitetura', 'Infraestrutura', 'Saneamento']
const valorDe = (p) => parseDinheiro(p.Valor_Contrato)
const temRessalva = (p) => { try { return !!JSON.parse(p.Dados_JSON || '{}').temRessalva } catch { return false } }
const diasParado = (p) => {
  const dt = p.Atualizado_Em || p.Criado_Em
  return dt ? Math.floor((Date.now() - new Date(dt)) / 86400000) : null
}

/** tipo: 'pendentes' | 'aprovados'. */
export default function ListaAprovacao({ tipo, planejamentos, carregando, selecionadoId, onSelecionar }) {
  const t = useTokens()
  const { user } = useAuth()
  const ehPO = (user?.perfilCadastro || user?.perfil) === 'PO'
  const pendentes = tipo === 'pendentes'
  const [f, setF] = useState({ busca: '', cliente: '', setor: '', card: '' })

  const clientes = useMemo(() => [...new Set(planejamentos.map((p) => p.Cliente).filter(Boolean))].sort(), [planejamentos])
  const base = useMemo(() => planejamentos.filter((p) => {
    if (f.setor && !(p.Setor || '').toLowerCase().includes(f.setor.toLowerCase())) return false
    if (f.cliente && p.Cliente !== f.cliente) return false
    if (f.busca) {
      const b = f.busca.toLowerCase()
      if (!`${p.Nome_Projeto || ''} ${p.Cliente || ''} ${p.Setor || ''} ${p.Resp_Planejamento || ''}`.toLowerCase().includes(b)) return false
    }
    return true
  }), [planejamentos, f.setor, f.cliente, f.busca])
  const linhas = useMemo(() => base.filter((p) => (f.card === 'ressalva' ? temRessalva(p) : f.card === 'parados' ? (diasParado(p) || 0) > 7 : true)), [base, f.card])
  const comRessalva = base.filter(temRessalva)
  const parados = base.filter((p) => (diasParado(p) || 0) > 7)
  const soma = (arr) => arr.reduce((s, p) => s + valorDe(p), 0)
  const alternar = (c) => setF((x) => ({ ...x, card: x.card === c ? '' : c }))

  const colunas = useMemo(() => [
    { chave: 'nome', titulo: 'Projeto', largura: 320, fixa: true, valor: (p) => p.Nome_Projeto || p.ID_Projeto || '', render: (p) => <b title={p.Nome_Projeto}>{p.Nome_Projeto || p.ID_Projeto}</b> },
    { chave: 'cliente', titulo: 'Cliente', largura: 200, valor: (p) => p.Cliente || '' },
    { chave: 'setor', titulo: 'Setor', largura: 120, valor: (p) => p.Setor || '' },
    { chave: 'resp', titulo: 'Responsável pelo planejamento', largura: 200, valor: (p) => p.Resp_Planejamento || '' },
    { chave: 'valor', soma: true, titulo: 'Valor do contrato', largura: 150, alinhar: 'right', valor: valorDe, render: (p) => <b>{formatBRL(valorDe(p))}</b>, exportar: (p) => formatBRL(valorDe(p)) },
    ...(pendentes ? [
      { chave: 'ressalva', titulo: 'Ressalva PAR', largura: 130, valor: (p) => (temRessalva(p) ? 1 : 0), render: (p) => (temRessalva(p) ? <b style={{ color: COR.vermelho }}>Com ressalva</b> : '—'), exportar: (p) => (temRessalva(p) ? 'Com ressalva' : '') },
      { chave: 'dias', titulo: 'Parado há (dias)', largura: 130, alinhar: 'right', valor: diasParado,
        render: (p) => { const d = diasParado(p); return d == null ? '—' : <b style={{ color: d <= 3 ? COR.verde : d <= 7 ? COR.ambar : COR.vermelho }}>{d}</b> },
        exportar: (p) => { const d = diasParado(p); return d == null ? '' : d } },
    ] : []),
  ], [pendentes])
  const tabela = useTabelaPar(pendentes ? 'aprovacao-pendentes' : 'aprovacao-baseline', colunas)
  const ordenadas = tabela.ordenar(linhas)

  const ativo = f.busca || f.cliente || f.setor || f.card
  const titulo = pendentes ? 'Planejamentos pendentes de aprovação' : 'Planejamentos aprovados'
  const descricao = [f.setor, f.cliente, f.card === 'ressalva' && 'com ressalva', f.card === 'parados' && 'parados há mais de 7 dias', f.busca && `busca "${f.busca}"`].filter(Boolean).join(' · ')
  const campo = { padding: '8px 12px', borderRadius: 8, border: `1.5px solid ${t.borda}`, background: t.card, color: t.texto, fontSize: 13, fontFamily: 'inherit' }

  // Os mesmos cartões vão para a tela e para o topo do PDF.
  const cartoesResumo = [
      { rotulo: pendentes ? 'Pendentes no filtro' : 'Aprovados no filtro', valor: carregando ? '...' : base.length, sub: formatBRL(soma(base)), onClick: () => setF((x) => ({ ...x, card: '' })), ativo: !f.card },
      ...(pendentes ? [
        { rotulo: 'Com ressalva PAR', valor: comRessalva.length, tom: comRessalva.length ? 'critico' : undefined, sub: formatBRL(soma(comRessalva)), onClick: () => alternar('ressalva'), ativo: f.card === 'ressalva' },
        { rotulo: 'Parados há mais de 7 dias', valor: parados.length, tom: parados.length ? 'atencao' : undefined, sub: formatBRL(soma(parados)), onClick: () => alternar('parados'), ativo: f.card === 'parados' },
      ] : []),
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
        <input value={f.busca} onChange={(e) => setF({ ...f, busca: e.target.value })} placeholder="Buscar projeto, cliente ou responsável" aria-label="Buscar" style={{ ...campo, width: 260 }} />
        {ativo && <BotaoPar variante="perigo" onClick={() => setF({ busca: '', cliente: '', setor: '', card: '' })}>Limpar</BotaoPar>}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <ColunasPar colunas={colunas} tabela={tabela} />
          <ExportarPar cartoes={cartoesResumo} titulo={titulo} nomeArquivo={pendentes ? 'Aprovacoes_pendentes' : 'Planejamentos_aprovados'} linhas={ordenadas} colunas={tabela.colunasVisiveis}
            opcoesAgrupar={[{ rotulo: 'Cliente', get: (p) => p.Cliente || 'Sem cliente' }, { rotulo: 'Setor', get: (p) => p.Setor || 'Sem setor' }]} descricaoFiltro={descricao} desabilitado={carregando} />
        </div>
      </div>
      <TabelaPar colunas={colunas} linhas={ordenadas} tabela={tabela} chaveLinha={(p) => p.ID} onLinhaClick={onSelecionar} alturaMax="340px"
        estiloLinha={(p) => (p.ID === selecionadoId ? { background: COR.nevoa, boxShadow: `inset 3px 0 0 ${COR.acao}` } : undefined)}
        vazio={carregando ? 'Carregando' : pendentes ? 'Nenhum planejamento pendente' : 'Nenhum planejamento aprovado'} />
    </div>
  )
}
