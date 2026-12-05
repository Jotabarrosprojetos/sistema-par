// Um botão só para exportar o relatório da semana (pedido do Beto, 05/12/2026): escolhe Excel ou PDF e quais grupos entram;
// "Completo" marca todos. Grupo sem linhas entra como "Nada a informar". O PDF leva o nome de quem emitiu e cada exportação
// fica registrada na auditoria (quem, formato, grupos).
import { useState } from 'react'
import * as XLSX from 'xlsx'
import { toast } from 'react-hot-toast'
import api from '../../utils/api'
import { neutralizarFormula, htmlRelatorioSecoes } from '../../utils/tabelaPar'
import { AGRUPAMENTOS, prepararSecoes } from '../../utils/relatorioSemanalExport'
import { carimboEmissao } from '../../utils/carimbo'
import { BotaoPar, useTokens, COR } from '../tabelaPar/ui'

const nomeAba = (titulo, usados) => {
  let base = titulo.slice(0, 31).replace(/[\\/?*[\]:]/g, ' ')
  let n = base; let k = 2
  while (usados.has(n)) { n = `${base.slice(0, 28)} ${k++}` }
  usados.add(n)
  return n
}

function montarExcel(prontas) {
  const wb = XLSX.utils.book_new()
  const usados = new Set()
  for (const s of prontas) {
    const { preparado, agruparPor } = s
    const total = preparado.grupos.reduce((n, g) => n + g.linhas.length, 0)
    const aoa = [preparado.cabecalho]
    if (!total) aoa.push(['Nada a informar'])
    for (const g of preparado.grupos) {
      if (g.titulo) aoa.push([`${agruparPor}: ${g.titulo} (${g.linhas.length})`])
      g.linhas.forEach((l) => aoa.push(l.map((v) => neutralizarFormula(v))))
    }
    const ws = XLSX.utils.aoa_to_sheet(aoa)
    ws['!cols'] = preparado.colunas.map((c) => ({ wch: Math.max(10, Math.round((c.largura || 120) / 7)) }))
    ws['!freeze'] = { xSplit: 0, ySplit: 1 }
    XLSX.utils.book_append_sheet(wb, ws, nomeAba(s.titulo, usados))
  }
  return wb
}

/**
 * secoes: [{ chave, titulo, colunas, linhas, agrupavel }] (as linhas já no filtro da tela). referencia: texto de data para o subtítulo.
 * setor: filtro de setor ativo ('' = todos), vai para a auditoria e para o subtítulo.
 */
export default function ExportarRelatorioSemanal({ secoes, cartoes = [], referencia, setor }) {
  const t = useTokens()
  const todas = secoes.map((s) => s.chave)
  const [aberto, setAberto] = useState(false)
  const [formato, setFormato] = useState('pdf')
  const [marcadas, setMarcadas] = useState(todas)
  const [agrupamento, setAgrupamento] = useState('Setor e cliente')

  const completo = todas.every((c) => marcadas.includes(c))
  const alternar = (chave) => setMarcadas((m) => (m.includes(chave) ? m.filter((c) => c !== chave) : [...m, chave]))

  function exportar() {
    if (!marcadas.length) return
    const carimbo = carimboEmissao()
    const prontas = prepararSecoes(secoes, marcadas, agrupamento)
    const subtitulo = `Referência ${referencia}${setor ? ` · setor ${setor}` : ' · todos os setores'}`
    if (formato === 'pdf') {
      // A janela abre dentro do clique, antes de qualquer chamada ao servidor, para o navegador não bloquear.
      const w = window.open('', '_blank')
      if (!w) { toast.error('O navegador bloqueou a janela. Libere pop-ups para este site.'); return }
      w.document.write(htmlRelatorioSecoes({ titulo: 'Relatório da semana', subtitulo, secoes: prontas, cartoes: cartoes.filter((c) => marcadas.includes(c.chave)), emitidoEm: carimbo.legivel, carimbo: carimbo.titulo }))
      w.document.close()
    } else {
      XLSX.writeFile(montarExcel(prontas), `Relatorio_da_semana_${carimbo.arquivo}.xlsx`)
    }
    // Registro de quem exportou: a exportação já saiu; se o registro falhar, avisa em vez de esconder.
    api.post('/relatorio-semanal/exportacao', { formato, grupos: marcadas, setor }).catch(() => toast.error('O relatório saiu, mas o registro da exportação falhou.'))
    setAberto(false)
  }

  const linhaOpcao = { display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0', fontSize: 13, color: t.texto }
  const titulinho = { fontSize: 11, fontWeight: 800, color: t.cinza, textTransform: 'uppercase', margin: '10px 0 4px' }
  return (
    <div style={{ position: 'relative' }}>
      <BotaoPar onClick={() => setAberto((v) => !v)}>Exportar</BotaoPar>
      {aberto && (
        <div role="dialog" aria-label="Exportar relatório da semana" style={{ position: 'absolute', right: 0, top: 'calc(100% + 6px)', zIndex: 30, minWidth: 300, background: t.card, border: `1px solid ${t.borda}`, borderRadius: 12, padding: 14, boxShadow: '0 8px 24px rgba(30,27,43,0.14)' }}>
          <div style={{ fontWeight: 800, fontSize: 13, color: t.texto }}>Exportar o relatório da semana</div>
          <div style={{ fontSize: 12, color: t.cinza }}>{setor ? `Setor ${setor}, como está na tela.` : 'Todos os setores, como está na tela.'}</div>

          <div style={titulinho}>Formato</div>
          <div style={{ display: 'flex', gap: 16 }}>
            {[['pdf', 'PDF'], ['excel', 'Excel']].map(([v, r]) => (
              <label key={v} style={linhaOpcao}><input type="radio" name="formato-semana" checked={formato === v} onChange={() => setFormato(v)} />{r}</label>
            ))}
          </div>

          <div style={titulinho}>O que entra</div>
          <label style={{ ...linhaOpcao, fontWeight: 800 }}>
            <input type="checkbox" checked={completo} onChange={() => setMarcadas(completo ? [] : todas)} />Completo
          </label>
          {secoes.map((s) => (
            <label key={s.chave} style={{ ...linhaOpcao, paddingLeft: 18 }}>
              <input type="checkbox" checked={marcadas.includes(s.chave)} onChange={() => alternar(s.chave)} />
              {s.titulo} <span style={{ color: t.cinza }}>({s.linhas.length})</span>
            </label>
          ))}

          <>
              <div style={titulinho}>Agrupar Aprovações e Medições</div>
              {[...AGRUPAMENTOS.map((a) => a.rotulo), ''].map((r) => (
                <label key={r || 'nenhum'} style={linhaOpcao}>
                  <input type="radio" name="agrupar-semana" checked={agrupamento === r} onChange={() => setAgrupamento(r)} />{r || 'Não agrupar'}
                </label>
              ))}
          </>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
            <BotaoPar onClick={() => setAberto(false)} style={{ padding: '6px 12px' }}>Cancelar</BotaoPar>
            <BotaoPar variante="primario" onClick={exportar} disabled={!marcadas.length} style={{ padding: '6px 14px', background: COR.acao }}>Exportar</BotaoPar>
          </div>
        </div>
      )}
    </div>
  )
}
