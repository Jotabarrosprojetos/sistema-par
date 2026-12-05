// Aba "Evolução" do relatório da semana: a foto de cada segunda de manhã, lado a lado (05/12/2026).
// Mede por setor, cliente e projeto; nada de nome de pessoa. O passado é estimativa do ClickUp e a tela avisa.
import { useEffect, useState } from 'react'
import { toast } from 'react-hot-toast'
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import api from '../../utils/api'
import { CardsResumo, ChipPar, COR, useTokens } from '../tabelaPar/ui'
import { descreverVariacao, serieAtrasadas, serieFluxo, temAdiadas, variacaoPontos } from '../../utils/evolucaoSemanal'

const dataBR = (v) => String(v || '').slice(0, 10).split('-').reverse().join('/')
const fmtPct = (n) => (n === null || n === undefined ? '—' : `${String(n).replace('.', ',')}%`)
const PERIODOS = [{ semanas: 4, rotulo: 'Últimas 4 semanas' }, { semanas: 8, rotulo: 'Últimas 8 semanas' }, { semanas: 12, rotulo: 'Últimas 12 semanas' }]
const ROTULO_TIPO = { resolvida: 'Resolvidas', nova: 'Novas atrasadas', adiada: 'Adiadas' }
const COR_TIPO = { resolvida: COR.verde, nova: COR.vermelho, adiada: COR.ambar }

function Quadro({ titulo, nota, children }) {
  const t = useTokens()
  return (
    <div style={{ border: `1px solid ${t.borda}`, background: t.card, borderRadius: 12, padding: '14px 16px', marginTop: 14 }}>
      <div style={{ fontWeight: 800, fontSize: 14, color: t.texto, marginBottom: 8 }}>{titulo}</div>
      {children}
      {nota && <div style={{ fontSize: 11, color: t.cinza, marginTop: 6 }}>{nota}</div>}
    </div>
  )
}

export default function EvolucaoSemanal({ setor, recarregar }) {
  const t = useTokens()
  const [semanas, setSemanas] = useState(8)
  const [dados, setDados] = useState(null)
  const [carregando, setCarregando] = useState(true)

  useEffect(() => {
    let vivo = true
    setCarregando(true)
    api.get('/relatorio-semanal/evolucao', { params: { semanas, ...(setor ? { setor } : {}) } })
      .then((r) => { if (vivo) setDados(r.data) })
      .catch((e) => { if (vivo) toast.error(e.response?.data?.error || 'Não foi possível carregar a evolução.') })
      .finally(() => { if (vivo) setCarregando(false) })
    return () => { vivo = false }
  }, [semanas, setor, recarregar])

  if (carregando && !dados) return <div style={{ padding: 24, color: t.cinza }}>Carregando a evolução...</div>
  if (!dados) return <div style={{ padding: 24, color: t.cinza }}>Sem dados.</div>

  const { pontos, semanas: intervalos, idade, mudancas } = dados
  if (!pontos.length) {
    return <div style={{ padding: '24px 0', color: t.cinza, fontSize: 13 }}>Ainda não há foto guardada. A primeira vale na próxima sincronização completa com o ClickUp.</div>
  }
  const ultimo = pontos[pontos.length - 1]
  const linha = serieAtrasadas(pontos)
  const fluxo = serieFluxo(intervalos)
  const comAdiadas = temAdiadas(intervalos)
  const estimado = pontos.some((p) => p.origem === 'reconstruido')
  const meta = 5
  const cartao = (chave, rotulo, valor, v, subMeta, tomFixo) => {
    const d = descreverVariacao(v)
    return { chave, rotulo, valor, tom: tomFixo, sub: `${d.texto}${subMeta ? ` · ${subMeta}` : ''}` }
  }
  const tomPct = (pct) => (pct === null || pct === undefined ? undefined : pct <= meta ? 'ok' : 'critico')
  const cartoes = [
    cartao('aprovacao', 'Aprovações atrasadas', fmtPct(ultimo.aprovacao.pct), variacaoPontos(pontos, 'aprovacao'), `meta até ${meta}%`, tomPct(ultimo.aprovacao.pct)),
    cartao('medicao', 'Medições atrasadas', fmtPct(ultimo.medicao.pct), variacaoPontos(pontos, 'medicao'), `meta até ${meta}%`, tomPct(ultimo.medicao.pct)),
    { chave: 'planejamento', rotulo: 'Planejamentos parados', valor: ultimo.planejamento.parados, tom: ultimo.origem === 'real' ? (ultimo.planejamento.parados === 0 ? 'ok' : 'critico') : undefined, sub: ultimo.origem === 'real' ? 'meta zero' : 'sem dado no passado estimado' },
    cartao('cadastro', 'Cadastro incompleto', fmtPct(ultimo.cadastro.pct), variacaoPontos(pontos, 'cadastro'), `meta até ${meta}%`, tomPct(ultimo.cadastro.pct)),
    cartao('execucao', 'Execução das tarefas', fmtPct(ultimo.execucao.pct), variacaoPontos(pontos, 'execucao'), 'meta a definir'),
  ]
  const tooltipPct = (v) => (v === null || v === undefined ? '—' : `${String(v).replace('.', ',')}%`)

  return (
    <div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        <span style={{ fontSize: 12, color: t.cinza, marginRight: 4 }}>Período</span>
        {PERIODOS.map((p) => <ChipPar key={p.semanas} ativo={semanas === p.semanas} onClick={() => setSemanas(p.semanas)}>{p.rotulo}</ChipPar>)}
      </div>

      {estimado && (
        <div style={{ background: COR.ambarFundo, color: COR.ambar, border: `1px solid ${COR.ambar}`, borderRadius: 10, padding: '10px 14px', fontSize: 13, marginBottom: 12 }}>
          As semanas pontilhadas são estimativa do histórico do ClickUp: só contam projetos hoje ativos e usam o prazo atual de cada tarefa, então o passado aparece um pouco melhor do que foi. A foto real vale a partir da primeira segunda guardada.
        </div>
      )}

      <CardsResumo itens={cartoes} />
      <div style={{ fontSize: 11, color: t.cinza, margin: '6px 0 0' }}>Foto de {dataBR(ultimo.data)}{ultimo.origem === 'real' ? '' : ' (estimada)'}. Comparada com a foto anterior.</div>

      <Quadro titulo="Aprovações e Medições atrasadas, % sobre as abertas" nota={`Linha pontilhada cinza: meta de ${meta}%. Trecho pontilhado: estimado.`}>
        <div style={{ width: '100%', height: 240 }}>
          <ResponsiveContainer>
            <LineChart data={linha} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={t.borda} vertical={false} />
              <XAxis dataKey="rotulo" tick={{ fontSize: 11, fill: t.cinza }} />
              <YAxis tick={{ fontSize: 11, fill: t.cinza }} tickFormatter={(v) => `${v}%`} domain={[0, (max) => Math.max(10, Math.ceil(max / 10) * 10)]} />
              <Tooltip formatter={tooltipPct} />
              <Legend payload={[{ value: 'Aprovações', type: 'line', color: COR.acao }, { value: 'Medições', type: 'line', color: COR.ambar }]} />
              <ReferenceLine y={meta} stroke={t.cinza} strokeDasharray="3 3" />
              <Line type="monotone" dataKey="aprovEstimada" name="Aprovações (estimado)" stroke={COR.acao} strokeDasharray="5 4" strokeWidth={2} dot={false} connectNulls={false} />
              <Line type="monotone" dataKey="aprovReal" name="Aprovações" stroke={COR.acao} strokeWidth={2} dot={{ r: 3 }} connectNulls />
              <Line type="monotone" dataKey="medEstimada" name="Medições (estimado)" stroke={COR.ambar} strokeDasharray="5 4" strokeWidth={2} dot={false} connectNulls={false} />
              <Line type="monotone" dataKey="medReal" name="Medições" stroke={COR.ambar} strokeWidth={2} dot={{ r: 3 }} connectNulls />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </Quadro>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 14 }}>
        <Quadro titulo="Resolvidas, novas atrasadas e adiadas por semana" nota={comAdiadas ? 'Adiada fica separada: o prazo andou e a tarefa deixou de estar atrasada.' : 'Adiada só aparece quando há duas fotos reais seguidas. Até lá, não é somada a nenhum outro número.'}>
          {!fluxo.length ? <div style={{ fontSize: 13, color: t.cinza }}>Precisa de pelo menos duas fotos para comparar.</div> : (
            <div style={{ width: '100%', height: 200 }}>
              <ResponsiveContainer>
                <BarChart data={fluxo} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
                  <CartesianGrid stroke={t.borda} vertical={false} />
                  <XAxis dataKey="rotulo" tick={{ fontSize: 11, fill: t.cinza }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: t.cinza }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="resolvidas" name="Resolvidas" fill={COR.verde} maxBarSize={20} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="novas" name="Novas atrasadas" fill={COR.vermelho} maxBarSize={20} radius={[4, 4, 0, 0]} />
                  {comAdiadas && <Bar dataKey="adiadas" name="Adiadas" fill={COR.ambar} maxBarSize={20} radius={[4, 4, 0, 0]} />}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Quadro>
        <Quadro titulo="Há quanto tempo estão atrasadas" nota={`Aprovações e Medições da foto de ${dataBR(ultimo.data)}.`}>
          <div style={{ width: '100%', height: 200 }}>
            <ResponsiveContainer>
              <BarChart data={idade} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 8 }}>
                <CartesianGrid stroke={t.borda} horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: t.cinza }} />
                <YAxis type="category" dataKey="faixa" width={96} tick={{ fontSize: 11, fill: t.cinza }} />
                <Tooltip />
                <Bar dataKey="quantidade" name="Tarefas" fill={COR.acao} maxBarSize={22} radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Quadro>
      </div>

      <Quadro titulo={mudancas ? `O que mudou de ${dataBR(mudancas.de)} para ${dataBR(mudancas.ate)}` : 'O que mudou'} nota="Por setor, cliente e projeto. Sem nome de pessoa.">
        {!mudancas ? <div style={{ fontSize: 13, color: t.cinza }}>Precisa de pelo menos duas fotos para comparar.</div> : (
          ['resolvida', 'nova', 'adiada'].map((tipo) => {
            const itens = mudancas.lista.filter((x) => x.tipo === tipo)
            if (tipo === 'adiada' && mudancas.adiadas === null) return <div key={tipo} style={{ fontSize: 12, color: t.cinza, marginTop: 8 }}>Adiadas: ainda não se mede, precisa de duas fotos reais seguidas.</div>
            return (
              <div key={tipo} style={{ marginTop: 8 }}>
                <div style={{ fontWeight: 800, fontSize: 12, color: COR_TIPO[tipo], textTransform: 'uppercase', letterSpacing: '0.04em' }}>{ROTULO_TIPO[tipo]} ({itens.length})</div>
                {!itens.length ? <div style={{ fontSize: 12, color: t.cinza }}>Nenhuma.</div> : (
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                    <tbody>
                      {itens.map((x, k) => (
                        <tr key={k} style={{ borderTop: `1px solid ${t.borda}` }}>
                          <td style={{ padding: '5px 8px', color: t.cinza, whiteSpace: 'nowrap' }}>{x.setor}</td>
                          <td style={{ padding: '5px 8px', color: t.cinza }}>{x.cliente}</td>
                          <td style={{ padding: '5px 8px', color: t.texto }}>{x.projeto}</td>
                          <td style={{ padding: '5px 8px', color: t.texto }}>{x.bloco}: {x.tarefa}</td>
                          <td style={{ padding: '5px 8px', color: t.cinza, whiteSpace: 'nowrap' }}>
                            {tipo === 'adiada' ? `novo prazo ${dataBR(x.novoPrazo)}` : tipo === 'nova' ? `${x.diasDeAtraso} dia(s) de atraso` : `estava ${x.diasDeAtraso} dia(s) atrasada`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )
          })
        )}
      </Quadro>
    </div>
  )
}
