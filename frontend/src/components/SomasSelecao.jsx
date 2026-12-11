import { reais } from '../utils/reuniaoFormat'

/**
 * Somas que acompanham a seleção (pedido do Beto, 09/12/2026): Solicitado (tudo o que foi pedido), Valor para aprovação (o que está
 * selecionado agora) e Saldo p/ adiar (o que sobra). Usa a mesma conta na montagem da lista, na ciência do Paulo e na decisão da Diretoria.
 * Valores em CENTAVOS. Saldo negativo quer dizer que se aprovou além do solicitado (item incluído pela Diretoria).
 */
export function somasSelecao(solicitadoCentavos, selecionadoCentavos) {
  const s = Number(solicitadoCentavos) || 0; const a = Number(selecionadoCentavos) || 0
  return { solicitado: s, aprovacao: a, saldo: s - a }
}

export default function SomasSelecao({ saldoCentavos = null, solicitadoCentavos, selecionadoCentavos, c, rotuloSolicitado = 'Solicitado', qtdSolicitado, qtdSelecionado }) {
  const v = somasSelecao(solicitadoCentavos, selecionadoCentavos)
  const caixa = { border: `1px solid ${c.borda}`, borderRadius: 10, padding: '8px 14px', minWidth: 170, background: c.card }
  const rot = { fontSize: 10, fontWeight: 700, color: c.suave, textTransform: 'uppercase', letterSpacing: '0.06em' }
  const num = { fontSize: 18, fontWeight: 800, marginTop: 2 }
  return (
    <div className="nao-imprime" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', margin: '10px 0' }} aria-label="Somas da seleção">
      <div style={caixa}><div style={rot}>{rotuloSolicitado}</div><div style={{ ...num, color: c.texto }}>{reais(v.solicitado)}</div>{qtdSolicitado != null && <div style={{ fontSize: 11, color: c.suave }}>{qtdSolicitado} pagamento(s)</div>}</div>
      <div style={caixa}><div style={rot}>Valor para aprovação</div><div style={{ ...num, color: '#15803D' }}>{reais(v.aprovacao)}</div>{qtdSelecionado != null && <div style={{ fontSize: 11, color: c.suave }}>{qtdSelecionado} selecionado(s)</div>}</div>
      {saldoCentavos != null && (() => {
        const proj = saldoCentavos - v.aprovacao; const neg = proj < 0
        return (
          <>
            <div style={caixa}><div style={rot}>Saldo das contas hoje</div><div style={{ ...num, color: saldoCentavos < 0 ? '#B91C1C' : c.texto }}>{reais(saldoCentavos)}</div><div style={{ fontSize: 11, color: c.suave }}>lido no OPP</div></div>
            <div style={{ ...caixa, border: `2px solid ${neg ? '#B91C1C' : c.borda}`, background: neg ? '#FEE2E2' : c.card }} aria-label="Saldo projetado"><div style={{ ...rot, color: neg ? '#991B1B' : c.suave }}>Saldo projetado</div><div style={{ ...num, color: neg ? '#B91C1C' : '#15803D' }}>{reais(proj)}</div><div style={{ fontSize: 11, color: neg ? '#991B1B' : c.suave }}>{neg ? 'FICA NEGATIVO se aprovar isto' : 'saldo menos o valor para aprovação'}</div></div>
          </>
        )
      })()}
      <div style={caixa}><div style={rot}>Saldo p/ adiar</div><div style={{ ...num, color: v.saldo < 0 ? '#B91C1C' : '#B45309' }}>{reais(v.saldo)}</div>{v.saldo < 0 && <div style={{ fontSize: 11, color: '#B91C1C' }}>acima do solicitado</div>}</div>
    </div>
  )
}
