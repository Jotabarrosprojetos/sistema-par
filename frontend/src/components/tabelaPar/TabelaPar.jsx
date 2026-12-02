// Tabela padrão do Par: ordenar clicando no título (Shift+clique soma critérios), largura ajustável arrastando a borda,
// cabeçalho congelado, colunas que a pessoa escolhe. Pedido do Beto em 02/12/2026 para todas as tabelas.
import { useRef, useState } from 'react'
import { ChevronUpIcon, ChevronDownIcon } from '@heroicons/react/24/outline'
import { useTokens, COR, BotaoPar } from './ui'

/**
 * colunas: [{ chave, titulo, largura?, alinhar?, render?(linha), valor?(linha), valorOrdem?(linha), exportar?(linha),
 *            ordenavel?=true, fixa?=false, semExportar?=false }]
 * tabela: o que useTabelaPar devolve. linhaExtra(linha): conteúdo que abre embaixo da linha (ex.: tarefas).
 */
export default function TabelaPar({ colunas, linhas, tabela, chaveLinha, onLinhaClick, linhaExtra, extraAberta, vazio, alturaMax = 'calc(100vh - 230px)', estiloLinha }) {
  const t = useTokens()
  const { estado, colunasVisiveis } = tabela
  const arrasto = useRef(null)
  const [, forcar] = useState(0)
  const largura = (c) => estado.larguras[c.chave] || c.largura || 140
  const totalLargura = colunasVisiveis.reduce((s, c) => s + largura(c), 0)

  function iniciarArrasto(e, c) {
    e.preventDefault(); e.stopPropagation()
    arrasto.current = { chave: c.chave, x: e.clientX, w: largura(c) }
    const mover = (ev) => {
      const a = arrasto.current; if (!a) return
      // atualização leve durante o arrasto; grava só ao soltar
      estado.larguras[a.chave] = Math.max(50, a.w + ev.clientX - a.x)
      forcar((n) => n + 1)
    }
    const soltar = (ev) => {
      const a = arrasto.current; arrasto.current = null
      window.removeEventListener('mousemove', mover); window.removeEventListener('mouseup', soltar)
      if (a) tabela.definirLargura(a.chave, a.w + ev.clientX - a.x)
    }
    window.addEventListener('mousemove', mover); window.addEventListener('mouseup', soltar)
  }

  const posicao = (chave) => estado.criterios.findIndex((c) => c.chave === chave)

  return (
    <div style={{ background: t.card, border: `1px solid ${t.borda}`, borderRadius: 12, overflow: 'hidden' }}>
      <div style={{ overflow: 'auto', maxHeight: estado.congelar ? alturaMax : 'none' }}>
        <table style={{ width: Math.max(totalLargura, 0), minWidth: '100%', tableLayout: 'fixed', borderCollapse: 'separate', borderSpacing: 0 }}>
          <colgroup>{colunasVisiveis.map((c) => <col key={c.chave} style={{ width: largura(c) }} />)}</colgroup>
          <thead>
            <tr>
              {colunasVisiveis.map((c) => {
                const pos = posicao(c.chave)
                const crit = pos >= 0 ? estado.criterios[pos] : null
                const ordenavel = c.ordenavel !== false
                return (
                  <th key={c.chave}
                    aria-sort={crit ? (crit.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                    onClick={ordenavel ? (e) => tabela.alternarOrdem(c.chave, e.shiftKey) : undefined}
                    title={ordenavel ? 'Clique para ordenar. Shift + clique soma outro critério.' : undefined}
                    style={{
                      position: 'sticky', top: 0, zIndex: 2, background: t.cabecalho, borderBottom: `1px solid ${t.borda}`,
                      padding: '10px 12px', fontSize: 11, fontWeight: 800, color: crit ? COR.indigo : t.cinza, textTransform: 'uppercase',
                      letterSpacing: '0.05em', textAlign: c.alinhar || 'left', whiteSpace: 'nowrap', userSelect: 'none',
                      cursor: ordenavel ? 'pointer' : 'default', overflow: 'hidden', textOverflow: 'ellipsis',
                    }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      {c.titulo}
                      {crit && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', color: COR.acao }}>
                          {crit.dir === 'asc' ? <ChevronUpIcon style={{ width: 12, height: 12 }} /> : <ChevronDownIcon style={{ width: 12, height: 12 }} />}
                          {estado.criterios.length > 1 && <sup style={{ fontSize: 9 }}>{pos + 1}</sup>}
                        </span>
                      )}
                    </span>
                    <span onMouseDown={(e) => iniciarArrasto(e, c)} onClick={(e) => e.stopPropagation()} role="separator" aria-label={`Ajustar largura de ${c.titulo}`}
                      style={{ position: 'absolute', top: 0, right: 0, width: 6, height: '100%', cursor: 'col-resize' }} />
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {linhas.length === 0 ? (
              <tr><td colSpan={colunasVisiveis.length} style={{ padding: 48, textAlign: 'center', color: t.cinza, fontSize: 13 }}>{vazio || 'Nada encontrado com os filtros aplicados'}</td></tr>
            ) : linhas.map((l) => {
              const k = chaveLinha(l)
              const aberta = extraAberta === k
              return (
                <RowPar key={k} aberta={aberta} onClick={onLinhaClick ? () => onLinhaClick(l) : undefined} t={t} estilo={estiloLinha ? estiloLinha(l) : undefined}
                  extra={linhaExtra && aberta ? linhaExtra(l) : null} colSpan={colunasVisiveis.length}>
                  {colunasVisiveis.map((c) => (
                    <td key={c.chave} style={{ padding: '10px 12px', fontSize: 12.5, color: t.texto, textAlign: c.alinhar || 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', borderBottom: `1px solid ${t.borda}` }}>
                      {c.render ? c.render(l) : (c.valor ? c.valor(l) : l[c.chave]) ?? '—'}
                    </td>
                  ))}
                </RowPar>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function RowPar({ children, aberta, onClick, t, estilo, extra, colSpan }) {
  const [sobre, setSobre] = useState(false)
  return (
    <>
      <tr onClick={onClick} onMouseEnter={() => setSobre(true)} onMouseLeave={() => setSobre(false)}
        style={{ background: aberta ? COR.nevoa : sobre ? t.hover : 'transparent', cursor: onClick ? 'pointer' : 'default', ...(estilo || {}) }}>
        {children}
      </tr>
      {extra && <tr><td colSpan={colSpan} style={{ padding: 0, background: t.fundo, borderBottom: `1px solid ${t.borda}` }}>{extra}</td></tr>}
    </>
  )
}

/** Menu "Colunas": liga e desliga colunas, congela o cabeçalho e restaura o padrão. */
export function ColunasPar({ colunas, tabela }) {
  const t = useTokens()
  const [aberto, setAberto] = useState(false)
  return (
    <div style={{ position: 'relative' }}>
      <BotaoPar onClick={() => setAberto((v) => !v)} aria-expanded={aberto}>Colunas</BotaoPar>
      {aberto && (
        <div style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', zIndex: 30, minWidth: 230, background: t.card, border: `1px solid ${t.borda}`, borderRadius: 12, padding: 12, boxShadow: '0 8px 24px rgba(30,27,43,0.14)' }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: t.cinza, textTransform: 'uppercase', marginBottom: 6 }}>Colunas que aparecem</div>
          {colunas.map((c) => (
            <label key={c.chave} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', fontSize: 13, color: t.texto, opacity: c.fixa ? 0.6 : 1 }}>
              <input type="checkbox" checked={c.fixa || !tabela.estado.ocultas.includes(c.chave)} disabled={c.fixa} onChange={() => tabela.alternarColuna(c.chave)} />
              {c.titulo}{c.fixa ? ' (sempre)' : ''}
            </label>
          ))}
          <hr style={{ border: 0, borderTop: `1px solid ${t.borda}`, margin: '8px 0' }} />
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: t.texto }}>
            <input type="checkbox" checked={tabela.estado.congelar} onChange={tabela.alternarCongelar} /> Congelar o cabeçalho ao rolar
          </label>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 10 }}>
            <BotaoPar onClick={tabela.restaurar} style={{ padding: '5px 10px', fontSize: 12 }}>Restaurar padrão</BotaoPar>
            <BotaoPar onClick={() => setAberto(false)} style={{ padding: '5px 10px', fontSize: 12 }}>Fechar</BotaoPar>
          </div>
        </div>
      )}
    </div>
  )
}
