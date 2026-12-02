import { useState } from 'react'
import { toast } from 'react-hot-toast'
import api from '../utils/api'
import { reais, dataBR, saldoLegivel } from '../utils/reuniaoFormat'

// Saldos das contas e do investimento, lançados à mão (Beto, 01/12/2026). Mostra o último saldo de cada conta e o formulário
// para lançar os de hoje. A Roberta (Financeiro) e a Diretoria lançam; o servidor confere o perfil.
export default function SaldosReuniao({ c, saldos, aoSalvar }) {
  const hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10)
  const nomes = saldos.map((s) => s.conta)
  const vazio = () => nomes.length ? nomes.map((n) => ({ conta: n, saldo: '', observacao: '' })) : [{ conta: '', saldo: '', observacao: '' }]
  const [aberto, setAberto] = useState(false)
  const [data, setData] = useState(hoje)
  const [linhas, setLinhas] = useState(vazio)
  const [salvando, setSalvando] = useState(false)
  const entrada = { padding: '6px 8px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto, fontSize: 13, width: '100%', boxSizing: 'border-box' }

  function muda(i, campo, v) { setLinhas((ls) => ls.map((l, k) => (k === i ? { ...l, [campo]: v } : l))) }

  async function salvar() {
    const preenchidas = linhas.filter((l) => l.conta.trim() || l.saldo.trim())
    if (!preenchidas.length) return toast.error('Preencha ao menos uma conta.')
    for (const l of preenchidas) {
      if (!l.conta.trim()) return toast.error('Há saldo sem o nome da conta.')
      if (!saldoLegivel(l.saldo)) return toast.error(`Saldo ilegível em "${l.conta}". Use o formato 257.863,50.`)
    }
    setSalvando(true)
    try {
      await api.post('/diretoria/saldos', { data, contas: preenchidas })
      toast.success('Saldos lançados.')
      setAberto(false); setLinhas(vazio())
      aoSalvar && aoSalvar()
    } catch (e) {
      toast.error(e.response?.data?.error || 'Erro ao lançar os saldos')
    } finally { setSalvando(false) }
  }

  return (
    <div>
      {saldos.length === 0 ? <div style={{ fontSize: 13, color: c.suave, marginBottom: 10 }}>Nenhum saldo lançado ainda.</div> : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, marginBottom: 12 }}>
          <thead><tr style={{ textAlign: 'left', color: c.fraco }}><th style={{ padding: '6px 8px' }}>Conta</th><th style={{ padding: '6px 8px' }}>Saldo</th><th style={{ padding: '6px 8px' }}>Em</th><th style={{ padding: '6px 8px' }}>Lançado por</th><th style={{ padding: '6px 8px' }}>Obs.</th></tr></thead>
          <tbody>
            {saldos.map((s) => (
              <tr key={s.conta} style={{ borderTop: `1px solid ${c.borda}`, color: c.texto }}>
                <td style={{ padding: '6px 8px', fontWeight: 700 }}>{s.conta}</td>
                <td style={{ padding: '6px 8px', fontWeight: 800, color: s.saldoCentavos < 0 ? c.ruim : c.texto }}>{reais(s.saldoCentavos)}</td>
                <td style={{ padding: '6px 8px' }}>{dataBR(s.data)}</td>
                <td style={{ padding: '6px 8px' }}>{s.lancadoPor}</td>
                <td style={{ padding: '6px 8px', color: c.suave }}>{s.observacao}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {!aberto ? (
        <button onClick={() => setAberto(true)} style={{ padding: '7px 14px', borderRadius: 8, border: `1.5px solid ${c.destaque}`, background: '#EDE9FE', color: c.destaque, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>Lançar saldos de hoje</button>
      ) : (
        <div style={{ border: `1px solid ${c.borda}`, borderRadius: 10, padding: 12 }}>
          <label style={{ fontSize: 12, color: c.suave }}>Data do saldo <input type="date" value={data} onChange={(e) => setData(e.target.value)} style={{ marginLeft: 6, ...entrada, width: 160 }} /></label>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1.2fr 2fr', gap: 8, marginTop: 10 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: c.fraco }}>CONTA</div><div style={{ fontSize: 11, fontWeight: 700, color: c.fraco }}>SALDO (R$)</div><div style={{ fontSize: 11, fontWeight: 700, color: c.fraco }}>OBSERVAÇÃO</div>
            {linhas.map((l, i) => (
              <div key={i} style={{ display: 'contents' }}>
                <input value={l.conta} onChange={(e) => muda(i, 'conta', e.target.value)} placeholder="Ex.: Itaú, Bradesco, BNB, Investimento Itaú" style={entrada} />
                <input value={l.saldo} onChange={(e) => muda(i, 'saldo', e.target.value)} placeholder="257.863,50" inputMode="decimal" style={entrada} />
                <input value={l.observacao} onChange={(e) => muda(i, 'observacao', e.target.value)} placeholder="opcional" style={entrada} />
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button onClick={() => setLinhas((ls) => [...ls, { conta: '', saldo: '', observacao: '' }])} style={{ padding: '6px 12px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.texto, fontSize: 12, cursor: 'pointer' }}>+ Conta</button>
            <button onClick={salvar} disabled={salvando} style={{ padding: '6px 14px', borderRadius: 8, border: 'none', background: c.destaque, color: '#fff', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>{salvando ? 'Salvando...' : 'Salvar saldos'}</button>
            <button onClick={() => setAberto(false)} style={{ padding: '6px 12px', borderRadius: 8, border: `1px solid ${c.borda}`, background: c.card, color: c.suave, fontSize: 12, cursor: 'pointer' }}>Cancelar</button>
          </div>
        </div>
      )}
    </div>
  )
}
