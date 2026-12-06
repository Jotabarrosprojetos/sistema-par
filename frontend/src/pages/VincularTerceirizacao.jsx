import { useState, useEffect, useMemo } from "react"
import { Link2, Check, RefreshCw, X, AlertCircle, Search } from "lucide-react"
import toast from "react-hot-toast"
import api from "../utils/api"
import { useTheme } from "../contexts/ThemeContext"
import { useAuth } from "../contexts/AuthContext"
import { perfilReal } from "../utils/acessoTelas"
import { formatarMoeda, parseDinheiro } from "../utils/dinheiro"

// Vínculo de terceirização (bloco 2.2, desenho aprovado em 06/12/2026): item do plano (tarefa física) x contrato do Par (tarefa comercial).
// Confirmam: Comercial e Diretoria. Exceção ao um para um: só Diretoria, com justificativa. Nada é escrito no ClickUp nem no OPP.
const brl = (v) => { const n = parseDinheiro(v); return v === "" || v == null || !Number.isFinite(n) ? "" : formatarMoeda(n) }
const CONFIANCA = { alta: "Tarefa ligada no ClickUp", baixa: "Só o nome é parecido" }

export default function VincularTerceirizacao() {
  const { dark } = useTheme()
  const { user } = useAuth()
  const perfil = perfilReal(user)
  const podeConfirmar = ["Comercial", "Diretoria"].includes(perfil)
  const ehDiretoria = perfil === "Diretoria"
  const [dados, setDados] = useState(null)
  const [desligado, setDesligado] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busca, setBusca] = useState("")
  const [setor, setSetor] = useState("")
  const [escolha, setEscolha] = useState({})   // idTerceirizado -> chave do item escolhido à mão
  const [excecao, setExcecao] = useState(null) // { idTerceirizado, chave, texto, erro }
  const [salvando, setSalvando] = useState(false)

  async function carregar() {
    setLoading(true)
    try {
      const { data } = await api.get("/vinculo-terceirizacao", { params: setor ? { setor } : {} })
      setDados(data); setDesligado(false)
    } catch (e) {
      if (e?.response?.data?.codigo === "DESLIGADO") setDesligado(true)
      else toast.error("Erro ao carregar os vínculos de terceirização")
    }
    setLoading(false)
  }
  useEffect(() => { carregar() }, [setor])

  async function confirmar(idTerceirizado, chave, justificativa) {
    setSalvando(true)
    try {
      await api.post("/vinculo-terceirizacao/confirmar", { idTerceirizado, chave, ...(justificativa ? { excecao: { justificativa } } : {}) })
      toast.success("Vínculo confirmado")
      setExcecao(null)
      await carregar()
    } catch (e) {
      const r = e?.response?.data || {}
      if (r.exigeExcecao && ehDiretoria) setExcecao({ idTerceirizado, chave, texto: justificativa || "", erro: r.error })
      else toast.error(r.error || "Não foi possível confirmar")
    }
    setSalvando(false)
  }

  async function desfazer(idVinculo) {
    const motivo = window.prompt("Motivo para desfazer o vínculo (pelo menos 5 letras):")
    if (!motivo) return
    setSalvando(true)
    try {
      await api.post("/vinculo-terceirizacao/desfazer", { idVinculo, motivo })
      toast.success("Vínculo desfeito")
      await carregar()
    } catch (e) { toast.error(e?.response?.data?.error || "Não foi possível desfazer") }
    setSalvando(false)
  }

  const bg = dark ? "#0F172A" : "#F8FAFC", card = dark ? "#1E293B" : "#FFFFFF", brd = dark ? "#334155" : "#E2E8F0"
  const txt = dark ? "#F1F5F9" : "#1E293B", sub = dark ? "#94A3B8" : "#64748B"
  const btn = (cor) => ({ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px", background: cor, border: "none", borderRadius: 8, color: "#fff", cursor: "pointer", fontSize: 12, fontWeight: 600 })

  const projetos = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return (dados?.projetos || []).filter((p) => !q || p.nome.toLowerCase().includes(q) || (p.cliente || "").toLowerCase().includes(q))
  }, [dados, busca])
  const setores = useMemo(() => [...new Set((dados?.projetos || []).map((p) => p.setor).filter(Boolean))].sort(), [dados])

  return (
    <div style={{ minHeight: "100vh", background: bg, padding: 24, color: txt }}>
      <div style={{ maxWidth: 1400, margin: "0 auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
          <Link2 size={24} color="#5B4B8A" />
          <div>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>Vincular terceirização</h1>
            <p style={{ margin: 0, fontSize: 13, color: sub }}>Liga cada item do plano (tarefa física) ao contrato do Par (tarefa comercial). Um item, um contrato.</p>
          </div>
          <button className="press-feedback" onClick={carregar} disabled={loading} style={{ ...btn(card), marginLeft: "auto", color: txt, border: `1px solid ${brd}` }}><RefreshCw size={14} /> Atualizar</button>
        </div>

        {desligado && (
          <div style={{ background: card, border: `1px solid ${brd}`, borderRadius: 12, padding: 20, display: "flex", gap: 10, alignItems: "center" }}>
            <AlertCircle size={18} color="#D97706" /> Esta tela ainda não foi ligada. Ela será liberada depois da revisão e da autorização da Diretoria.
          </div>
        )}

        {!desligado && dados && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginBottom: 16 }}>
              {[["Contratados", dados.cartoes.contratados], ["Vinculados", dados.cartoes.vinculados], ["Sem item do plano", dados.cartoes.semItem], ["Itens ainda sem contrato", dados.cartoes.itensSemContrato]].map(([t, v]) => (
                <div key={t} style={{ background: card, border: `1px solid ${brd}`, borderRadius: 12, padding: "12px 16px" }}>
                  <div style={{ fontSize: 12, color: sub }}>{t}</div><div style={{ fontSize: 24, fontWeight: 700 }}>{v}</div>
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
              <div style={{ position: "relative" }}>
                <Search size={14} style={{ position: "absolute", left: 10, top: 10, color: sub }} />
                <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Projeto ou cliente" style={{ padding: "7px 10px 7px 30px", background: card, border: `1px solid ${brd}`, borderRadius: 8, color: txt, fontSize: 13, minWidth: 260 }} />
              </div>
              <select value={setor} onChange={(e) => setSetor(e.target.value)} style={{ padding: "7px 10px", background: card, border: `1px solid ${brd}`, borderRadius: 8, color: txt, fontSize: 13 }}>
                <option value="">Todos os setores</option>
                {["Arquitetura", "Infraestrutura", "Saneamento", ...setores.filter((s) => !["Arquitetura", "Infraestrutura", "Saneamento"].includes(s))].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            {!podeConfirmar && <p style={{ fontSize: 12, color: sub }}>Você pode consultar. Quem confirma o vínculo é o Comercial e a Diretoria.</p>}

            {projetos.length === 0 && <p style={{ color: sub }}>Nada a mostrar neste filtro.</p>}
            {projetos.map((p) => (
              <section key={p.idProjeto} style={{ background: card, border: `1px solid ${brd}`, borderRadius: 12, padding: 16, marginBottom: 16 }}>
                <h2 style={{ margin: "0 0 4px", fontSize: 16 }}>{p.nome}</h2>
                <div style={{ fontSize: 12, color: sub, marginBottom: 12 }}>{[p.setor, p.cliente].filter(Boolean).join(" · ")}</div>

                {p.semItem.length > 0 && (
                  <>
                    <h3 style={{ fontSize: 13, margin: "0 0 6px" }}>Contratados sem item do plano</h3>
                    {p.semItem.map((c) => {
                      const chave = escolha[c.idTerceirizado] ?? c.sugestao?.chave ?? ""
                      return (
                        <div key={c.idTerceirizado} style={{ borderTop: `1px solid ${brd}`, padding: "8px 0", display: "grid", gridTemplateColumns: "minmax(220px,2fr) minmax(220px,2fr) auto", gap: 12, alignItems: "center" }}>
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 13 }}>{c.servico || "(sem nome)"}</div>
                            <div style={{ fontSize: 12, color: sub }}>{[c.fornecedor, c.oc && `OC ${c.oc}`, brl(c.valorContratado)].filter(Boolean).join(" · ")}</div>
                          </div>
                          <div>
                            <select value={chave} onChange={(e) => setEscolha({ ...escolha, [c.idTerceirizado]: e.target.value })} disabled={!podeConfirmar} style={{ width: "100%", padding: "6px 8px", background: bg, border: `1px solid ${brd}`, borderRadius: 8, color: txt, fontSize: 12 }}>
                              <option value="">Escolha o item do plano</option>
                              {p.itens.map((i) => <option key={i.chave} value={i.chave}>{i.nome || "(item sem nome)"}</option>)}
                            </select>
                            <div style={{ fontSize: 11, color: sub, marginTop: 3 }}>{c.sugestao && chave === c.sugestao.chave ? `Sugestão: ${CONFIANCA[c.sugestao.confianca] || c.sugestao.confianca}` : c.motivo}</div>
                          </div>
                          <div>{podeConfirmar && <button className="press-feedback" disabled={!chave || salvando} onClick={() => confirmar(c.idTerceirizado, chave)} style={{ ...btn(chave ? "#059669" : "#94A3B8") }}><Check size={13} /> Confirmar</button>}</div>
                        </div>
                      )
                    })}
                  </>
                )}

                {p.vinculados.length > 0 && (
                  <>
                    <h3 style={{ fontSize: 13, margin: "14px 0 6px" }}>Vinculados</h3>
                    {p.vinculados.map((v) => (
                      <div key={v.idVinculo} style={{ borderTop: `1px solid ${brd}`, padding: "8px 0", display: "flex", gap: 12, alignItems: "center", fontSize: 13 }}>
                        <div style={{ flex: 1 }}>
                          <b>{v.item || "(item)"}</b>
                          <span style={{ color: sub }}> · confirmado por {v.confirmadoPor} em {String(v.confirmadoEm || "").slice(0, 10)}</span>
                          {v.situacaoItem === "item-removido" && <div style={{ fontSize: 12, color: "#DC2626" }}>O item saiu do plano aprovado. Confira e desfaça se for o caso.</div>}
                          {v.situacaoItem === "item-mudou" && <div style={{ fontSize: 12, color: "#DC2626" }}>O item desta posição do plano mudou depois da confirmação. Confira.</div>}
                          {v.excecao && <div style={{ fontSize: 12, color: "#D97706" }}>Exceção da Diretoria: {v.justificativa}</div>}
                        </div>
                        {podeConfirmar && <button className="press-feedback" disabled={salvando} onClick={() => desfazer(v.idVinculo)} style={btn("#DC2626")}><X size={13} /> Desfazer</button>}
                      </div>
                    ))}
                  </>
                )}

                {p.itensSemContrato.length > 0 && (
                  <>
                    <h3 style={{ fontSize: 13, margin: "14px 0 6px" }}>Itens do plano ainda sem contrato</h3>
                    {p.itensSemContrato.map((i) => (
                      <div key={i.chave} style={{ borderTop: `1px solid ${brd}`, padding: "6px 0", fontSize: 13 }}>{i.nome || "(item sem nome)"} <span style={{ color: sub, fontSize: 12 }}>· {i.nota}</span></div>
                    ))}
                  </>
                )}
              </section>
            ))}
          </>
        )}
        {loading && !dados && !desligado && <p style={{ color: sub }}>Carregando…</p>}

        {excecao && (
          <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50 }}>
            <div style={{ background: card, border: `1px solid ${brd}`, borderRadius: 12, padding: 20, width: 460, maxWidth: "92vw" }}>
              <h3 style={{ marginTop: 0 }}>Exceção ao um para um</h3>
              <p style={{ fontSize: 13, color: sub }}>{excecao.erro}</p>
              <textarea value={excecao.texto} onChange={(e) => setExcecao({ ...excecao, texto: e.target.value })} rows={4} placeholder="Justificativa (pelo menos 10 caracteres)" style={{ width: "100%", padding: 8, background: bg, border: `1px solid ${brd}`, borderRadius: 8, color: txt, fontSize: 13 }} />
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
                <button className="press-feedback" onClick={() => setExcecao(null)} style={{ ...btn(card), color: txt, border: `1px solid ${brd}` }}>Cancelar</button>
                <button className="press-feedback" disabled={salvando || excecao.texto.trim().length < 10} onClick={() => confirmar(excecao.idTerceirizado, excecao.chave, excecao.texto.trim())} style={btn("#059669")}>Confirmar exceção</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
