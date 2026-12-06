// Botões Excel e PDF do que está na tela (filtro e ordem do momento). Antes de exportar, pergunta se agrupa.
import { useState } from 'react'
import * as XLSX from 'xlsx'
import { toast } from 'react-hot-toast'
import { prepararExportacao, neutralizarFormula, htmlRelatorio } from '../../utils/tabelaPar'
import { BotaoPar, useTokens, COR } from './ui'
import { carimboEmissao } from '../../utils/carimbo'

/**
 * linhas: já filtradas e ordenadas. colunas: as visíveis. opcoesAgrupar: [{ rotulo: 'Cliente', get: (linha) => texto }].
 * cartoes: os mesmos itens do CardsResumo da tela ({ rotulo, valor, sub, tom }); saem no topo do PDF (no Excel não).
 * nomeArquivo sem extensão. descricaoFiltro: texto curto do que está filtrado, vai no PDF.
 */
export default function ExportarPar({ titulo, nomeArquivo, linhas, colunas, opcoesAgrupar = [], descricaoFiltro = '', desabilitado, cartoes = [] }) {
  const t = useTokens()
  const [pergunta, setPergunta] = useState(null) // 'excel' | 'pdf'
  const [agrupar, setAgrupar] = useState('')

  const opc = opcoesAgrupar.find((o) => o.rotulo === agrupar)

  function exportar() {
    const carimbo = carimboEmissao() // data e hora no nome do arquivo: um relatório não salva por cima do outro
    const preparado = prepararExportacao({ linhas, colunas, getGrupo: opc ? opc.get : null })
    if (pergunta === 'excel') {
      const aoa = [preparado.cabecalho]
      for (const g of preparado.grupos) {
        if (g.titulo) {
          const aviso = `${opc.rotulo}: ${g.titulo} (${g.linhas.length})`
          const k = (g.somas || []).findIndex((v) => v !== null)
          // Grupo com mais de um item mostra a soma na própria linha do grupo (grupo de um item só não precisa)
          if (g.linhas.length > 1 && k > 0) aoa.push(g.somas.map((v, i) => (i === 0 ? aviso : v === null ? '' : v)))
          else aoa.push([aviso])
        }
        g.linhas.forEach((l, li) => aoa.push(l.map((v, i) => { const n = g.numeros && g.numeros[li][i]; return n !== null && n !== undefined ? n : neutralizarFormula(v) })))
      }
      const k0 = (preparado.totais || []).findIndex((v) => v !== null)
      if (k0 > 0 && preparado.grupos.reduce((n, g) => n + g.linhas.length, 0) > 1) aoa.push(preparado.totais.map((v, i) => (i === 0 ? 'Total geral' : v === null ? '' : v)))
      const ws = XLSX.utils.aoa_to_sheet(aoa)
      ws['!cols'] = preparado.colunas.map((c) => ({ wch: Math.max(10, Math.round((c.largura || 120) / 7)) }))
      ws['!freeze'] = { xSplit: 0, ySplit: 1 }
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, titulo.slice(0, 31).replace(/[\\/?*[\]:]/g, ' '))
      XLSX.writeFile(wb, `${nomeArquivo}_${carimbo.arquivo}.xlsx`)
    } else {
      const w = window.open('', '_blank')
      if (!w) { toast.error('O navegador bloqueou a janela. Libere pop-ups para este site.'); return }
      w.document.write(htmlRelatorio({ titulo, subtitulo: descricaoFiltro, preparado, agruparPor: opc ? opc.rotulo : '', emitidoEm: carimbo.legivel, carimbo: carimbo.titulo, cartoes }))
      w.document.close()
    }
    setPergunta(null)
  }

  return (
    <div style={{ position: 'relative', display: 'flex', gap: 8 }}>
      <BotaoPar onClick={() => setPergunta(pergunta === 'excel' ? null : 'excel')} disabled={desabilitado || !linhas.length}>Excel</BotaoPar>
      <BotaoPar onClick={() => setPergunta(pergunta === 'pdf' ? null : 'pdf')} disabled={desabilitado || !linhas.length}>PDF</BotaoPar>
      {pergunta && (
        <div role="dialog" aria-label="Exportar" style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', zIndex: 30, minWidth: 250, background: t.card, border: `1px solid ${t.borda}`, borderRadius: 12, padding: 14, boxShadow: '0 8px 24px rgba(30,27,43,0.14)' }}>
          <div style={{ fontWeight: 800, fontSize: 13, color: t.texto, marginBottom: 2 }}>Exportar para {pergunta === 'excel' ? 'Excel' : 'PDF'}</div>
          <div style={{ fontSize: 12, color: t.cinza, marginBottom: 10 }}>{linhas.length} linhas, no filtro e na ordem que estão na tela.</div>
          <div style={{ fontSize: 11, fontWeight: 800, color: t.cinza, textTransform: 'uppercase', marginBottom: 4 }}>Agrupar</div>
          {[{ rotulo: '' }, ...opcoesAgrupar].map((o) => (
            <label key={o.rotulo || 'nenhum'} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0', fontSize: 13, color: t.texto }}>
              <input type="radio" name="agrupar-par" checked={agrupar === o.rotulo} onChange={() => setAgrupar(o.rotulo)} />
              {o.rotulo ? `Por ${o.rotulo.toLowerCase()}` : 'Não agrupar'}
            </label>
          ))}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
            <BotaoPar onClick={() => setPergunta(null)} style={{ padding: '6px 12px' }}>Cancelar</BotaoPar>
            <BotaoPar variante="primario" onClick={exportar} style={{ padding: '6px 14px', background: COR.acao }}>Exportar</BotaoPar>
          </div>
        </div>
      )}
    </div>
  )
}
