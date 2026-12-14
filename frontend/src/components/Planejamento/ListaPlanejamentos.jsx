// Lista de projetos do Planejamento Financeiro: mesma lógica do Planejamento Físico.
// Clicar no projeto abre o planejamento; dentro dele há o botão para voltar a esta lista.
import { useMemo, useState } from 'react'
import { BadgeDollarSign } from 'lucide-react'
import { toast } from 'react-hot-toast'
import api from '../../utils/api'
import { useAuth } from '../../contexts/AuthContext'
import { parseDinheiro } from '../../utils/dinheiro'
import { formatBRL, formatDate } from '../../utils/formatters'
import TabelaPar, { ColunasPar } from '../tabelaPar/TabelaPar'
import ExportarPar from '../tabelaPar/ExportarPar'
import { useTabelaPar } from '../tabelaPar/useTabelaPar'
import { BotaoPar, ChipPar, CardsResumo, COR, useTokens } from '../tabelaPar/ui'

const SETORES = ['Arquitetura', 'Infraestrutura', 'Saneamento']
const PREFIXO = { Arquitetura: 'ARQ', Infraestrutura: 'INF', Saneamento: 'SAN' }
const STATUS_PROJETO = ['Backlog', 'Em Andamento', 'Em Análise', 'Paralisado', 'Concluído', 'Arquivado', 'Aguardando Faturamento', 'Pendência']
const SEM_PLAN = 'Sem planejamento'
const ORDEM_PLAN = ['Aprovado', SEM_PLAN, 'Pendente Aprovação', 'Pendente Replanejamento', 'Em Elaboração', 'Rascunho', 'Rejeitado', 'Arquivado']

const valorDe = (p) => parseDinheiro(p.Valor_Global)
const planDe = (p) => p.statusPlanejamento || SEM_PLAN
// Criado_Em: ISO nos planos novos; nos antigos às vezes texto BR (dd/mm/aaaa). Mostra e ordena sem trocar dia e mês.
const BR = /^(\d{2})\/(\d{2})\/(\d{4})/
export const criadoISO = (v) => { const s = String(v || '').trim(); const m = s.match(BR); return m ? `${m[3]}-${m[2]}-${m[1]}` : s }
export const criadoBR = (v) => { const s = String(v || '').trim(); if (!s) return ''; return BR.test(s) ? s.slice(0, 10) : formatDate(s) }

export default function ListaPlanejamentos({ projetos, carregando, onAbrir, acoesExtras, onAtualizar }) {
  const t = useTokens()
  const { user } = useAuth()
  const ehPO = (user?.perfilCadastro || user?.perfil) === 'PO'
  const ehDiretoria = user?.perfilCadastro === 'Diretoria'
  const [f, setF] = useState({ busca: '', cliente: '', setor: '', status: '', plan: '' })

  const unicos = useMemo(() => {
    const vistos = new Set()
    return projetos.filter((p) => (vistos.has(p.ID_Projeto) ? false : (vistos.add(p.ID_Projeto), true)))
  }, [projetos])

  const clientes = useMemo(() => [...new Set(unicos.map((p) => p.Cliente).filter(Boolean))].sort(), [unicos])
  const planosPresentes = useMemo(() => {
    const s = new Set(unicos.map(planDe))
    return ORDEM_PLAN.filter((x) => s.has(x) || x === 'Aprovado' || x === SEM_PLAN).concat([...s].filter((x) => !ORDEM_PLAN.includes(x)))
  }, [unicos])

  // Sem escolher status: esconde Concluído e Arquivado, como antes.
  const passa = (p, ignorar = '') => {
    if (f.setor) {
      const pref = PREFIXO[f.setor]
      if (!(p.Nome || '').toUpperCase().startsWith(pref + '-')) return false
    }
    if (f.cliente && p.Cliente !== f.cliente) return false
    const st = p.Status || ''
    if (f.status) {
      if (f.status === 'Em Andamento' ? !st.startsWith('Em Andamento') : st !== f.status) return false
    } else if (st === 'Concluído' || st === 'Arquivado') return false
    if (f.busca) {
      const b = f.busca.toLowerCase()
      if (!(p.Nome || '').toLowerCase().includes(b) && !(p.Cliente || '').toLowerCase().includes(b)) return false
    }
    if (f.plan && ignorar !== 'plan' && planDe(p) !== f.plan) return false
    if (!f.plan && planDe(p) === 'Arquivado') return false // planejamento arquivado só aparece pelo botão do filtro
    return true
  }

  const linhas = useMemo(() => unicos.filter((p) => passa(p)), [unicos, f]) // eslint-disable-line
  const baseCards = useMemo(() => unicos.filter((p) => passa(p, 'plan')), [unicos, f]) // eslint-disable-line
  const soma = (arr) => arr.reduce((s, p) => s + valorDe(p), 0)
  const por = (nome) => baseCards.filter((p) => planDe(p) === nome)
  const alternarPlan = (nome) => setF((x) => ({ ...x, plan: x.plan === nome ? '' : nome }))
  const elaboracao = [...por('Em Elaboração'), ...por('Rascunho')]

  async function arquivar(e, p) {
    e.stopPropagation()
    const motivo = window.prompt(`Arquivar o planejamento de "${p.Nome}"? Ele deixa de contar em a receber, atraso e conferência; nada é apagado e a Diretoria pode restaurar. Escreva o motivo (mínimo 10 caracteres):`)
    if (motivo === null) return
    try { await api.post(`/planejamento/${encodeURIComponent(p.ID_Projeto)}/arquivar`, { motivo }); toast.success('Planejamento arquivado.'); onAtualizar && onAtualizar() }
    catch (err) { toast.error(err.response?.data?.error || 'Erro ao arquivar') }
  }
  async function restaurar(e, p) {
    e.stopPropagation()
    if (!window.confirm(`Restaurar o planejamento de "${p.Nome}"? Ele volta ao status de antes do arquivamento.`)) return
    try { await api.post(`/planejamento/${encodeURIComponent(p.ID_Projeto)}/restaurar`); toast.success('Planejamento restaurado.'); onAtualizar && onAtualizar() }
    catch (err) { toast.error(err.response?.data?.error || 'Erro ao restaurar') }
  }

  const colunas = useMemo(() => [
    { chave: 'nome', titulo: 'Projeto', largura: 340, fixa: true, valor: (p) => p.Nome || '', render: (p) => <b title={p.Nome}>{p.Nome}</b> },
    { chave: 'cliente', titulo: 'Cliente', largura: 210, valor: (p) => p.Cliente || '' },
    { chave: 'setor', titulo: 'Setor', largura: 120, valor: (p) => p.Setor || '' },
    { chave: 'status', titulo: 'Status do projeto', largura: 170, valor: (p) => p.Status || '' },
    { chave: 'plan', titulo: 'Planejamento', largura: 170, valor: planDe },
    // Data de criação do plano e margem (Beto, 14/12/2026): planos criados de 05/01/2027 em diante seguem as regras novas.
    // A margem vem do servidor, pela mesma conta do planejamento.
    { chave: 'criado', titulo: 'Plano criado em', largura: 130, valor: (p) => criadoISO(p.planoCriadoEm), render: (p) => criadoBR(p.planoCriadoEm) || '—', exportar: (p) => criadoBR(p.planoCriadoEm) },
    { chave: 'margem', titulo: 'Margem', largura: 150, alinhar: 'right', valor: (p) => (p.margemPerc == null ? null : p.margemPerc),
      render: (p) => (p.margemPerc == null ? '—' : <span title={p.regrasVersao === 'v1' ? 'Plano criado antes de 05/01/2027 (regra antiga)' : 'Plano criado de 05/01/2027 em diante (regra nova)'} style={{ fontWeight: 700, color: p.margemPerc < p.margemMinima ? '#B91C1C' : '#15803D' }}>{String(p.margemPerc).replace('.', ',')}% <span style={{ fontWeight: 400, color: '#64748B' }}>mín {p.margemMinima}%{p.regrasVersao !== 'v1' ? ' · nova' : ''}</span></span>),
      exportar: (p) => (p.margemPerc == null ? '' : `${String(p.margemPerc).replace('.', ',')}% (mín ${p.margemMinima}%${p.regrasVersao !== 'v1' ? ', regra nova' : ''})`) },
    { chave: 'valor', titulo: 'Valor do contrato', largura: 150, alinhar: 'right', soma: true, valor: valorDe, render: (p) => <b>{formatBRL(valorDe(p))}</b>, exportar: (p) => formatBRL(valorDe(p)) },
    { chave: 'entrega', titulo: 'Entrega do contrato', largura: 140, valor: (p) => p.Data_Entrega_Contrato || '', render: (p) => formatDate(p.Data_Entrega_Contrato) || '—', exportar: (p) => formatDate(p.Data_Entrega_Contrato) || '' },
    { chave: 'entregaPlan', titulo: 'Entrega planejada', largura: 140, valor: (p) => p.Data_Entrega_Planejada || '', render: (p) => formatDate(p.Data_Entrega_Planejada) || '—', exportar: (p) => formatDate(p.Data_Entrega_Planejada) || '' },
    { chave: 'abrir', titulo: 'Abrir', largura: 90, ordenavel: false, semExportar: true, render: () => <span style={{ color: COR.acao, fontWeight: 700 }}>Abrir</span> },
    ...(ehDiretoria ? [{ chave: 'arquivar', titulo: 'Arquivar', largura: 110, ordenavel: false, semExportar: true, render: (p) => (p.statusPlanejamento === 'Arquivado'
      ? <BotaoPar onClick={(e) => restaurar(e, p)} style={{ padding: '4px 10px', fontSize: 12 }}>Restaurar</BotaoPar>
      : (p.statusPlanejamento ? <BotaoPar variante="perigo" onClick={(e) => arquivar(e, p)} style={{ padding: '4px 10px', fontSize: 12 }}>Arquivar</BotaoPar> : '—')) }] : []),
  ], [ehDiretoria])
  const tabela = useTabelaPar('planejamento-financeiro', colunas, { ocultas: ['status'] })
  const ordenadas = tabela.ordenar(linhas)

  const filtrosAtivos = f.busca || f.cliente || f.setor || f.status || f.plan
  const descricao = [f.setor, f.cliente, f.status, f.plan, f.busca && `busca "${f.busca}"`].filter(Boolean).join(' · ')
  const campo = { padding: '8px 12px', borderRadius: 8, border: `1.5px solid ${t.borda}`, background: t.card, color: t.texto, fontSize: 13, fontFamily: 'inherit' }
  const rotulo = { fontSize: 11, fontWeight: 800, color: t.cinza, textTransform: 'uppercase', letterSpacing: '0.06em', marginRight: 2 }

  // Os mesmos cartões vão para a tela e para o topo do PDF.
  const cartoesResumo = [
      { rotulo: 'Projetos no filtro', valor: carregando ? '...' : baseCards.length, sub: formatBRL(soma(baseCards)), onClick: () => setF((x) => ({ ...x, plan: '' })), ativo: !f.plan },
      { rotulo: 'Planejamento aprovado', valor: por('Aprovado').length, tom: 'ok', sub: formatBRL(soma(por('Aprovado'))), onClick: () => alternarPlan('Aprovado'), ativo: f.plan === 'Aprovado' },
      { rotulo: 'Sem planejamento', valor: por(SEM_PLAN).length, tom: por(SEM_PLAN).length ? 'critico' : undefined, sub: formatBRL(soma(por(SEM_PLAN))), onClick: () => alternarPlan(SEM_PLAN), ativo: f.plan === SEM_PLAN },
      { rotulo: 'Pendente de aprovação', valor: por('Pendente Aprovação').length, tom: por('Pendente Aprovação').length ? 'atencao' : undefined, sub: formatBRL(soma(por('Pendente Aprovação'))), onClick: () => alternarPlan('Pendente Aprovação'), ativo: f.plan === 'Pendente Aprovação' },
      { rotulo: 'Em elaboração ou rascunho', valor: elaboracao.length, sub: formatBRL(soma(elaboracao)), dica: 'Soma Em Elaboração e Rascunho. Para filtrar, use os botões de Planejamento abaixo.' },
      { rotulo: 'Rejeitado', valor: por('Rejeitado').length, tom: por('Rejeitado').length ? 'critico' : undefined, sub: formatBRL(soma(por('Rejeitado'))), onClick: () => alternarPlan('Rejeitado'), ativo: f.plan === 'Rejeitado' },
    ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BadgeDollarSign size={20} color={COR.acao} />
            <h1 className="page-title" style={{ margin: 0 }}>Planejamento Financeiro</h1>
          </div>
          <p style={{ fontSize: 13, color: t.cinza, margin: '4px 0 0' }}>{carregando ? 'Carregando' : linhas.length} projetos encontrados{ehPO ? ' no seu setor' : ''}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {acoesExtras}
          <ColunasPar colunas={colunas} tabela={tabela} />
          <ExportarPar cartoes={cartoesResumo} titulo="Planejamento Financeiro" nomeArquivo="Planejamento_financeiro" linhas={ordenadas} colunas={tabela.colunasVisiveis}
            opcoesAgrupar={[{ rotulo: 'Cliente', get: (p) => p.Cliente }, { rotulo: 'Setor', get: (p) => p.Setor }]}
            descricaoFiltro={descricao} desabilitado={carregando} />
        </div>
      </div>

      <CardsResumo itens={cartoesResumo} />

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={f.cliente} onChange={(e) => setF({ ...f, cliente: e.target.value })} aria-label="Cliente" style={{ ...campo, maxWidth: 240 }}>
          <option value="">Cliente: todos</option>
          {clientes.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        {!ehPO && ['', ...SETORES].map((s) => <ChipPar key={s || 'todos'} ativo={f.setor === s} onClick={() => setF({ ...f, setor: s })}>{s || 'Todos os setores'}</ChipPar>)}
        <input value={f.busca} onChange={(e) => setF({ ...f, busca: e.target.value })} placeholder="Buscar projeto ou cliente" aria-label="Buscar" style={{ ...campo, width: 210 }} />
        {filtrosAtivos && <BotaoPar variante="perigo" onClick={() => setF({ busca: '', cliente: '', setor: '', status: '', plan: '' })}>Limpar</BotaoPar>}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={rotulo}>Planejamento</span>
        {planosPresentes.map((nome) => <ChipPar key={nome} ativo={f.plan === nome} onClick={() => alternarPlan(nome)}>{nome}</ChipPar>)}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={rotulo}>Status do projeto</span>
        {STATUS_PROJETO.map((s) => <ChipPar key={s} ativo={f.status === s} onClick={() => setF({ ...f, status: f.status === s ? '' : s })}>{s}</ChipPar>)}
      </div>

      <TabelaPar colunas={colunas} linhas={ordenadas} tabela={tabela} chaveLinha={(p) => p.ID_Projeto}
        onLinhaClick={(p) => onAbrir(p.ID_Projeto)} vazio={carregando ? 'Carregando projetos' : 'Nenhum projeto encontrado com os filtros aplicados'} />
    </div>
  )
}
