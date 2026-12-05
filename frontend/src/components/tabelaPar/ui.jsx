// Peças visuais padrão do Par (botões, chips, cards de resumo), na identidade da Jota Barros (Contexto/identidade-visual.md).
// Uma cor de ação só: índigo médio. Vermelho só para o que apaga ou é crítico. Vale para todas as telas.
import { useTheme } from '../../contexts/ThemeContext'

export const COR = {
  indigo: '#2A1C47', acao: '#5B4B8A', acaoEscura: '#4B3B74', nevoa: '#F1EFF6', destaque: '#DCD7EA',
  borda: '#E6E3EE', texto: '#1E1B2B', cinza: '#66667A', ambar: '#8A5A00', ambarFundo: '#FBF0D9',
  vermelho: '#A4262C', vermelhoFundo: '#F8E5E6', verde: '#2F7D4F', verdeFundo: '#E3F1E8',
}

export function useTokens() {
  const { isDark } = useTheme()
  return {
    isDark,
    card: isDark ? '#1E293B' : '#FFFFFF',
    fundo: isDark ? '#0F172A' : '#F8F7FB',
    borda: isDark ? '#334155' : COR.borda,
    texto: isDark ? '#F1F5F9' : COR.texto,
    cinza: isDark ? '#94A3B8' : COR.cinza,
    cabecalho: isDark ? '#0F172A' : COR.nevoa,
    hover: isDark ? '#243048' : '#FAF9FC',
  }
}

/** variante: 'primario' (ação principal, só uma por tela), 'secundario' (padrão), 'perigo' (apaga). */
export function BotaoPar({ variante = 'secundario', children, style, icone, ...rest }) {
  const t = useTokens()
  const base = {
    display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 8, fontSize: 13, fontWeight: 700,
    cursor: rest.disabled ? 'not-allowed' : 'pointer', fontFamily: 'inherit', opacity: rest.disabled ? 0.5 : 1, whiteSpace: 'nowrap',
  }
  const v = variante === 'primario'
    ? { background: COR.acao, color: '#fff', border: `1.5px solid ${COR.acao}` }
    : variante === 'perigo'
    ? { background: COR.vermelhoFundo, color: COR.vermelho, border: `1.5px solid ${COR.vermelhoFundo}` }
    : { background: t.card, color: t.texto, border: `1.5px solid ${t.borda}` }
  return <button type="button" {...rest} style={{ ...base, ...v, ...style }}>{icone}{children}</button>
}

/** Chip de filtro: ativo em índigo. */
export function ChipPar({ ativo, onClick, children, title }) {
  const t = useTokens()
  return (
    <button type="button" onClick={onClick} title={title} aria-pressed={!!ativo} style={{
      padding: '5px 14px', borderRadius: 20, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
      border: `1.5px solid ${ativo ? '#5B4B8A' : t.borda}`, background: ativo ? 'rgba(91,75,138,0.10)' : t.card, color: ativo ? '#4B3B74' : t.cinza,
    }}>{children}</button>
  )
}

/**
 * Cards de resumo no topo da tela. itens: [{ rotulo, valor, tom: 'ok'|'atencao'|'critico'|undefined, ativo, onClick, dica }].
 * Com onClick o card vira filtro (e fica marcado quando ativo).
 */
export function CardsResumo({ itens }) {
  const t = useTokens()
  const cor = { ok: COR.verde, atencao: COR.ambar, critico: COR.vermelho }
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
      {itens.map((i) => {
        const c = cor[i.tom] || t.texto
        const clicavel = !!i.onClick
        return (
          <div key={i.rotulo} role={clicavel ? 'button' : undefined} tabIndex={clicavel ? 0 : undefined} title={i.dica}
            onClick={i.onClick}
            onKeyDown={clicavel ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); i.onClick() } } : undefined}
            style={{
              background: t.card, border: `1.5px solid ${i.ativo ? '#5B4B8A' : t.borda}`, borderRadius: 12, padding: '10px 14px',
              cursor: clicavel ? 'pointer' : 'default', boxShadow: i.ativo ? '0 0 0 2px rgba(91,75,138,0.18)' : 'none',
            }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: t.cinza, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{i.rotulo}</div>
            <div style={{ fontSize: 24, fontWeight: 800, color: c, lineHeight: 1.2 }}>{i.valor}</div>
            {i.sub && <div style={{ fontSize: 11, color: t.cinza }}>{i.sub}</div>}
          </div>
        )
      })}
    </div>
  )
}

/**
 * Bloco numerado que recolhe e expande com um clique (padrão dos relatórios do Par, igual à Reunião da Diretoria: "1. Título",
 * seta ▾ aberto, ▸ recolhido). O estado fica na tela (aberto/onAlternar) para ela poder recolher ou expandir tudo.
 * resumo: texto curto que aparece no cabeçalho quando recolhido (ex.: "12 itens").
 */
export function BlocoPar({ id, titulo, subtitulo, resumo, aberto, onAlternar, children }) {
  const t = useTokens()
  return (
    <section id={id} style={{ background: t.card, border: `1px solid ${t.borda}`, borderRadius: 14, marginBottom: 18, overflow: 'hidden', scrollMarginTop: 12 }}>
      <div role="button" tabIndex={0} aria-expanded={aberto} onClick={onAlternar}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onAlternar() } }}
        style={{ padding: '14px 20px', borderBottom: aberto ? `1px solid ${t.borda}` : 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={{ flex: 1 }}>
          <h2 style={{ margin: 0, fontWeight: 800, fontSize: 15, color: t.texto }}><span style={{ color: t.cinza, marginRight: 8 }}>{aberto ? '▾' : '▸'}</span>{titulo}</h2>
          {subtitulo && <div style={{ fontSize: 12, color: t.cinza, marginTop: 2 }}>{subtitulo}</div>}
        </div>
        {!aberto && resumo && <div style={{ fontSize: 12, fontWeight: 700, color: t.cinza, whiteSpace: 'nowrap' }}>{resumo}</div>}
      </div>
      {aberto && <div style={{ padding: '14px 20px' }}>{children}</div>}
    </section>
  )
}
