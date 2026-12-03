import { useAuth } from '../contexts/AuthContext'
import { perfilReal } from '../utils/acessoTelas'
import cartilhas from '../data/cartilhas.json'

// Cartilha do Par 2.0 por perfil: cada pessoa vê só a do seu perfil (texto em src/data/cartilhas.json, gerado de Memoria/transformacao-digital/cartilha-par).
// Os prints usam dados fictícios. Perfis de leitura não veem as telas dos relatórios, por isso ficam sem cartilha por enquanto.
const SLUG = {
  PO: 'po', Financeiro: 'financeiro', Comercial: 'comercial', Coordenador: 'coordenador', Diretoria: 'diretoria',
}
const BASE = '/cartilha/'

const card = { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 18, marginBottom: 16 }
const h2 = { fontSize: 16, fontWeight: 700, color: 'var(--navy)', margin: '0 0 12px', paddingBottom: 6, borderBottom: '3px solid #F5B800' }

export default function Cartilha() {
  const { user } = useAuth()
  const perfil = perfilReal(user)
  const slug = SLUG[perfil]
  const c = slug ? cartilhas.perfis[slug] : null

  if (!c) {
    return (
      <div style={{ ...card, maxWidth: 720, margin: '24px auto' }}>
        <h1 style={{ fontSize: 20, fontWeight: 800, color: 'var(--navy)' }}>Cartilha do Par</h1>
        <p style={{ color: 'var(--text-muted)' }}>Ainda não há cartilha para o seu perfil ({perfil || 'sem perfil'}). Fale com o Beto se precisar.</p>
      </div>
    )
  }

  return (
    <div style={{ maxWidth: 1000, margin: '0 auto' }}>
      <div style={{ ...card, display: 'flex', gap: 22, alignItems: 'center', background: 'linear-gradient(135deg,#2A1C47,#5B4B8A)', color: '#fff', border: 'none', flexWrap: 'wrap' }}>
        <img src={BASE + 'jota.svg'} alt="Jota, o engenheiro que apresenta o Par 2.0" style={{ height: 170, width: 'auto' }} />
        <div style={{ flex: 1, minWidth: 260 }}>
          <span style={{ display: 'inline-block', background: '#F5B800', color: '#2A1C47', fontWeight: 700, fontSize: 11, padding: '3px 10px', borderRadius: 20, marginBottom: 8 }}>PAR 2.0 · {cartilhas.versao}</span>
          <h1 style={{ margin: '0 0 2px', fontSize: 28, fontWeight: 800, lineHeight: 1.1 }}>{c.titulo}</h1>
          <div style={{ opacity: 0.9, marginBottom: 12 }}>{c.sub}</div>
          <div style={{ background: '#fff', color: '#2A1C47', borderRadius: 14, padding: '10px 14px', fontSize: 14 }}><b style={{ color: '#5B4B8A' }}>Jota:</b> {c.jota}</div>
          <a href={`${BASE}Cartilha-Par-2.0-${c.nome}.pdf`} target="_blank" rel="noreferrer" style={{ display: 'inline-block', marginTop: 12, color: '#fff', fontSize: 13, textDecoration: 'underline' }}>Baixar em PDF para imprimir</a>
        </div>
      </div>

      <div style={card}>
        <h2 style={h2}>O que muda para você</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 10 }}>
          {c.muda.map(([t, d]) => (
            <div key={t} style={{ background: '#F6F4FB', borderLeft: '5px solid #5B4B8A', borderRadius: 8, padding: '9px 12px' }}>
              <div style={{ fontWeight: 700, color: '#2A1C47', marginBottom: 3 }}>{t}</div>
              <div style={{ fontSize: 13 }}>{d}</div>
            </div>
          ))}
        </div>
      </div>

      <div style={card}>
        <h2 style={h2}>Seus relatórios</h2>
        <div style={{ background: '#FFF7DB', border: '1px solid #F5B800', borderRadius: 8, padding: '8px 12px', fontSize: 13 }}>{c.relatorios}</div>
      </div>

      <div style={card}>
        <h2 style={h2}>Passo a passo</h2>
        <ol style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {c.passos.map((t, i) => (
            <li key={i} style={{ display: 'flex', gap: 10, marginBottom: 8, alignItems: 'flex-start' }}>
              <span style={{ flex: 'none', width: 24, height: 24, borderRadius: '50%', background: '#2A1C47', color: '#fff', fontWeight: 700, textAlign: 'center', lineHeight: '24px', fontSize: 12 }}>{i + 1}</span>
              <span style={{ fontSize: 14 }}>{t}</span>
            </li>
          ))}
        </ol>
      </div>

      {(c.extras || []).map(([titulo, itens]) => (
        <div key={titulo} style={card}>
          <h2 style={h2}>{titulo}</h2>
          <ol style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {itens.map((t, i) => (
              <li key={i} style={{ display: 'flex', gap: 10, marginBottom: 8, alignItems: 'flex-start' }}>
                <span style={{ flex: 'none', width: 24, height: 24, borderRadius: '50%', background: '#2A1C47', color: '#fff', fontWeight: 700, textAlign: 'center', lineHeight: '24px', fontSize: 12 }}>{i + 1}</span>
                <span style={{ fontSize: 14 }}>{t}</span>
              </li>
            ))}
          </ol>
        </div>
      ))}

      <div style={card}>
        <h2 style={h2}>Como as telas aparecem</h2>
        {c.prints.map((p) => (
          <figure key={p.arquivo} style={{ margin: '0 0 16px' }}>
            <img src={BASE + 'prints/' + p.arquivo} alt={p.legenda} style={{ width: '100%', border: '1px solid var(--border)', borderRadius: 8 }} />
            <figcaption style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{p.legenda}</figcaption>
          </figure>
        ))}
        <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: 0 }}>Os prints usam dados fictícios, e os valores não fecham entre si de propósito. Nomes, clientes, valores e números dos seus projetos são outros.</p>
      </div>

      <div style={card}>
        <h2 style={h2}>Dúvidas comuns</h2>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <tbody>
            {c.duvidas.map(([a, b]) => (
              <tr key={a}>
                <td style={{ border: '1px solid var(--border)', padding: '6px 8px', width: '36%', fontWeight: 700, background: '#F6F4FB', verticalAlign: 'top' }}>{a}</td>
                <td style={{ border: '1px solid var(--border)', padding: '6px 8px', verticalAlign: 'top' }}>{b}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={card}>
        <h2 style={h2}>O que ainda não está pronto</h2>
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>{cartilhas.naoPronto.map((t) => <li key={t}>{t}</li>)}</ul>
      </div>
    </div>
  )
}
