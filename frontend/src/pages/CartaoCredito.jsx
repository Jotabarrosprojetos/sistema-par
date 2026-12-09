import { useState, useEffect, useMemo } from 'react'
import { toast } from 'react-hot-toast'
import { CreditCardIcon, ArrowPathIcon } from '@heroicons/react/24/outline'
import api from '../utils/api'
import { useTheme } from '../contexts/ThemeContext'
import TabelaPar, { ColunasPar } from '../components/tabelaPar/TabelaPar'
import ExportarPar from '../components/tabelaPar/ExportarPar'
import { useTabelaPar } from '../components/tabelaPar/useTabelaPar'

// Conferência mensal do cartão de crédito (Beto e Roberta, 09/12/2026). Só leitura: o servidor compara, por mês, as compras do caixa
// "CARTÃO DE CRÉDITO" com a fatura lançada e diz quanto da fatura ainda está como despesa (6.4.1), o que duplica o DRE do OPP.
const reais = (c) => ((c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const mesBR = (m) => { const [a, n] = String(m || '').split('-'); return n ? `${n}/${a}` : m }

function useCores() {
  const { isDark } = useTheme()
  return { surface: isDark ? '#1E293B' : '#ffffff', border: isDark ? '#334155' : '#E2E8F0', text1: isDark ? '#F1F5F9' : '#0F172A', text2: isDark ? '#94A3B8' : '#64748B', roxo: '#7C3AED' }
}

function Cartao({ titulo, valor, sub, cor, C }) {
  return (
    <div style={{ background: C.surface, border: `1.5px solid ${C.border}`, borderRadius: 12, padding: '12px 14px', flex: 1, minWidth: 160 }}>
      <div style={{ fontSize: 10, fontWeight: 700, color: C.text2, textTransform: 'uppercase', letterSpacing: '0.06em' }}>{titulo}</div>
      <div style={{ fontSize: 22, fontWeight: 800, color: cor || C.text1, marginTop: 4 }}>{valor}</div>
      {sub && <div style={{ fontSize: 11, color: C.text2, marginTop: 2 }}>{sub}</div>}
    </div>
  )
}

/** Situação do mês: o que o Financeiro precisa olhar. */
export function situacaoDoMes(l, comprasDisponivel) {
  if (l.faturasQtd === 0) return 'Sem fatura lançada'
  if (l.faturaComoDespesaCentavos > 0) return 'Fatura como despesa (duplica o DRE)'
  if (!comprasDisponivel) return 'Compras indisponíveis'
  if (Math.abs(l.diferencaCentavos) <= 1) return 'Confere'
  return 'Diferença a explicar'
}
const COR = { 'Confere': '#15803D', 'Diferença a explicar': '#B45309', 'Fatura como despesa (duplica o DRE)': '#B91C1C', 'Sem fatura lançada': '#64748B', 'Compras indisponíveis': '#64748B' }

export default function CartaoCredito() {
  const C = useCores()
  const [dados, setDados] = useState(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [situacao, setSituacao] = useState('')
  const [podeAtualizar, setPodeAtualizar] = useState(false) // o servidor só limpa o cache para quem aprova ou dá ciência

  async function carregar(atualizar) {
    setCarregando(true); setErro('')
    try { const { data } = await api.get('/pagamentos/cartao/conferencia-mensal' + (atualizar ? '?atualizar=1' : '')); setDados(data) }
    catch (e) { const msg = e?.response?.status === 403 ? 'Você não tem a marca de encaminhar, aprovar ou dar ciência em pagamentos. Peça à Diretoria para ligá-la em Configurações.' : (e?.response?.data?.error || 'Não foi possível carregar a conferência do cartão.'); setErro(msg); toast.error(msg) }
    finally { setCarregando(false) }
  }
  useEffect(() => { carregar(false); api.get('/pagamentos/permissoes').then(({ data }) => setPodeAtualizar(!!(data.aprova || data.daCiencia))).catch(() => {}) }, [])

  const disp = !!dados?.comprasDisponivel
  const linhas = useMemo(() => (dados?.linhas || []).map((l) => ({ ...l, situacao: situacaoDoMes(l, disp) })), [dados, disp])
  const visiveis = useMemo(() => linhas.filter((l) => !situacao || l.situacao === situacao), [linhas, situacao])
  const situacoes = useMemo(() => { const n = {}; linhas.forEach((l) => { n[l.situacao] = (n[l.situacao] || 0) + 1 }); return Object.entries(n) }, [linhas])

  const colunas = useMemo(() => [
    { chave: 'mes', titulo: 'Mês', largura: 90, fixa: true, ordenavel: true, valor: (l) => l.mes, render: (l) => mesBR(l.mes), exportar: (l) => mesBR(l.mes) },
    { chave: 'cq', titulo: 'Compras (qtd)', largura: 100, alinhar: 'right', ordenavel: true, valor: (l) => l.comprasQtd, render: (l) => (disp ? l.comprasQtd : '-'), exportar: (l) => (disp ? l.comprasQtd : '') },
    { chave: 'cv', titulo: 'Compras no caixa Cartão', largura: 150, alinhar: 'right', ordenavel: true, valor: (l) => l.comprasCentavos, render: (l) => (disp ? reais(l.comprasCentavos) : '-'), exportar: (l) => (disp ? reais(l.comprasCentavos) : '') },
    { chave: 'fq', titulo: 'Faturas (qtd)', largura: 100, alinhar: 'right', ordenavel: true, valor: (l) => l.faturasQtd, render: (l) => l.faturasQtd, exportar: (l) => l.faturasQtd },
    { chave: 'fv', titulo: 'Fatura lançada', largura: 140, alinhar: 'right', ordenavel: true, valor: (l) => l.faturaCentavos, render: (l) => reais(l.faturaCentavos), exportar: (l) => reais(l.faturaCentavos) },
    { chave: 'df', titulo: 'Diferença (fatura menos compras)', largura: 170, alinhar: 'right', ordenavel: true, valor: (l) => l.diferencaCentavos, render: (l) => (disp ? reais(l.diferencaCentavos) : '-'), exportar: (l) => (disp ? reais(l.diferencaCentavos) : '') },
    { chave: 'fd', titulo: 'Fatura ainda como despesa (6.4.1)', largura: 190, alinhar: 'right', ordenavel: true, valor: (l) => l.faturaComoDespesaCentavos, render: (l) => reais(l.faturaComoDespesaCentavos), exportar: (l) => reais(l.faturaComoDespesaCentavos) },
    { chave: 'st', titulo: 'Situação', largura: 230, ordenavel: true, valor: (l) => l.situacao, render: (l) => <b style={{ color: COR[l.situacao] }}>{l.situacao}</b>, exportar: (l) => l.situacao },
  ], [disp])
  const tabela = useTabelaPar('cartao-credito-mensal', colunas)
  const ordenadas = tabela.ordenar(visiveis)
  const soma = (campo) => visiveis.reduce((s, l) => s + (l[campo] || 0), 0)

  const chip = (id, rotulo, n) => (
    <button key={id} onClick={() => setSituacao(id)} style={{ padding: '5px 12px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, cursor: 'pointer', border: `1.5px solid ${situacao === id ? C.roxo : C.border}`, background: situacao === id ? '#F5F3FF' : C.surface, color: situacao === id ? C.roxo : C.text2 }}>{rotulo} ({n})</button>
  )
  const botao = { display: 'flex', alignItems: 'center', gap: 6, padding: '7px 13px', borderRadius: 8, fontWeight: 600, fontSize: 12.5, cursor: 'pointer', border: `1.5px solid ${C.border}`, background: C.surface, color: C.text2 }

  return (
    <div style={{ paddingBottom: 60 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6, flexWrap: 'wrap' }}>
        <CreditCardIcon width={24} color={C.roxo} />
        <span style={{ fontWeight: 900, fontSize: 18, color: C.text1, textTransform: 'uppercase', letterSpacing: '0.06em', flex: 1 }}>Cartão de crédito: conferência mensal</span>
        <button onClick={() => carregar(podeAtualizar)} style={botao}><ArrowPathIcon width={15} /> {podeAtualizar ? 'Atualizar do OPP' : 'Recarregar'}</button>
      </div>
      <p style={{ fontSize: 12.5, color: C.text2, margin: '0 0 14px', maxWidth: 1000, lineHeight: 1.5 }}>
        A compra entra no caixa CARTÃO DE CRÉDITO como despesa. A fatura não é despesa: é paga pelo Itaú como transferência para esse caixa (categoria 6.4.3). Fatura ainda lançada como despesa (6.4.1) dobra o DRE e o balanço do OPP. Aqui o Par só compara e avisa; quem corrige é o Financeiro, no OPP.
      </p>

      {carregando && <div style={{ padding: 40, textAlign: 'center', color: C.text2 }}>Lendo o OPP...</div>}
      {!carregando && erro && <div style={{ padding: 16, borderRadius: 12, background: '#FEF2F2', border: '1.5px solid #FECACA', color: '#991B1B', fontSize: 14 }}>{erro}</div>}

      {!carregando && !erro && dados && (
        <>
          {!disp && <div style={{ padding: 12, borderRadius: 10, background: '#FFFBEB', border: '1.5px solid #FDE68A', color: '#92400E', fontSize: 12.5, marginBottom: 12, lineHeight: 1.5 }}>O OPP não trouxe o banco nos títulos lidos: a soma das compras do caixa Cartão não está disponível. Confira no extrato do caixa Cartão no OPP. As faturas e o que ainda está como despesa continuam valendo.</div>}
          {dados.truncado && <div style={{ padding: 12, borderRadius: 10, background: '#FEF2F2', border: '1.5px solid #FECACA', color: '#991B1B', fontSize: 12.5, marginBottom: 12 }}>A leitura do OPP chegou ao limite de registros e pode estar incompleta.</div>}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
            <Cartao C={C} titulo="Fatura ainda como despesa" valor={reais(dados.duplicadoCentavos)} sub="soma de todos os meses lidos: o que dobra o DRE" cor={dados.duplicadoCentavos ? '#DC2626' : '#16A34A'} />
            <Cartao C={C} titulo="Faturas lançadas" valor={reais(soma('faturaCentavos'))} sub={`${visiveis.length} mês(es) no filtro`} />
            {disp && <Cartao C={C} titulo="Compras no caixa Cartão" valor={reais(soma('comprasCentavos'))} sub={`${soma('comprasQtd')} compra(s)`} />}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
            {chip('', 'Todos', linhas.length)}
            {situacoes.map(([s, n]) => chip(s, s, n))}
            <div style={{ flex: 1 }} />
            <ColunasPar colunas={colunas} tabela={tabela} />
            <ExportarPar titulo="Cartão de crédito: conferência mensal" nomeArquivo="Cartao_de_credito_conferencia_mensal" linhas={ordenadas} colunas={tabela.colunasVisiveis} opcoesAgrupar={[]} descricaoFiltro={situacao ? ` · situação: ${situacao}` : ''} />
          </div>
          {visiveis.length === 0
            ? <div style={{ padding: 36, textAlign: 'center', color: C.text2, background: C.surface, border: `1.5px solid ${C.border}`, borderRadius: 12 }}>{linhas.length === 0 ? 'Nenhuma compra nem fatura de cartão encontrada na leitura do OPP.' : 'Nenhum mês neste filtro.'}</div>
            : <TabelaPar colunas={colunas} linhas={ordenadas} tabela={tabela} chaveLinha={(l) => l.mes} />}
          <p style={{ fontSize: 11.5, color: C.text2, marginTop: 10, lineHeight: 1.5 }}>
            As compras são somadas pelo mês de vencimento e a fatura pelo mês do nome (ex.: NOVEMBRO/2026); o cartão fecha no meio do mês, então diferença pequena pode ser só isso, além de juros, IOF, anuidade ou estorno. Leitura de {dados.lidoEm ? new Date(dados.lidoEm).toLocaleString('pt-BR') : 'agora'}.
          </p>
        </>
      )}
    </div>
  )
}
