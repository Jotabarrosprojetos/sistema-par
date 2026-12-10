import { useState, useEffect, useMemo } from "react"
import { Link2, Check, RefreshCw, X, AlertCircle, Search } from "lucide-react"
import toast from "react-hot-toast"
import api from "../utils/api"
import { useTheme } from "../contexts/ThemeContext"
import { useAuth } from "../contexts/AuthContext"
import { perfilReal } from "../utils/acessoTelas"
import { formatarMoeda, parseDinheiro } from "../utils/dinheiro"
import ExportarPar from "../components/tabelaPar/ExportarPar"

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
  // Tudo o que está na tela (no filtro), em linhas simples, para o Excel e o PDF do padrão do Par.
  const AVISO = { "item-removido": "Item saiu do plano", "item-mudou": "Item mudou de posição", "plano-em-replanejamento": "Plano em replanejamento" }
  const linhasExportar = useMemo(() => {
    const l = []
    for (const p of projetos) {
      const base = { projeto: p.nome, setor: p.setor, cliente: p.cliente }
      for (const c of p.semItem) l.push({ ...base, situacao: c.nova ? "Solicitação nova sem vínculo" : "Contratado sem item do plano", servico: c.servico, fornecedor: c.fornecedor, oc: c.oc, valor: c.valorContratado, item: c.sugestao ? `Sugestão: ${c.sugestao.nome}` : "", nota: c.motivo })
      for (const v of p.vinculados) l.push({ ...base, situacao: "Vinculado", servico: v.servico, fornecedor: v.fornecedor, oc: v.oc, valor: v.valorContratado, item: v.item, nota: [AVISO[v.situacaoItem], v.excecao && `Exceção: ${v.justificativa}`, `${v.origem === "automatico" ? "Vinculado sozinho pelo Par" : `Confirmado por ${v.confirmadoPor}`} em ${String(v.confirmadoEm || "").slice(0, 10)}`].filter(Boolean).join(". ") })
      for (const i of p.itensSemContrato) l.push({ ...base, situacao: "Item ainda sem contrato", servico: "", fornecedor: "", oc: "", valor: "", item: i.nome, nota: i.nota })
    }
    const q = busca.trim().toLowerCase()
    for (const c of (dados?.semProjeto || [])) if (!q) l.push({ projeto: "(sem projeto)", setor: c.setor, cliente: "", situacao: "Contrato sem projeto", servico: c.servico, fornecedor: c.fornecedor, oc: c.oc, valor: c.valorContratado, item: "", nota: "Ligar a tarefa comercial ao projeto no ClickUp" })
    return l
  }, [projetos, dados, busca])
  const colunasExportar = [
    { chave: "projeto", titulo: "Projeto", largura: 260 }, { chave: "setor", titulo: "Setor", largura: 110 }, { chave: "cliente", titulo: "Cliente", largura: 180 },
    { chave: "situacao", titulo: "Situação", largura: 190 }, { chave: "servico", titulo: "Serviço contratado", largura: 240 }, { chave: "fornecedor", titulo: "Fornecedor", largura: 180 },
    { chave: "oc", titulo: "OC", largura: 80 }, { chave: "valor", titulo: "Valor contratado", largura: 130, valor: (r) => brl(r.valor) },
    { chave: "item", titulo: "Item do plano", largura: 240 }, { chave: "nota", titulo: "Observação", largura: 300 },
  ]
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
          <div style={{ marginLeft: "auto", display: "flex", gap: 8, alignItems: "center" }}>
            {!desligado && dados && <ExportarPar cartoes={[["Contratados", dados.cartoes.contratados], ["Vinculados", dados.cartoes.vinculados], ["Sem item do plano", dados.cartoes.semItem], ["Itens ainda sem contrato", dados.cartoes.itensSemContrato], ["Contratos sem projeto", dados.cartoes.semProjeto ?? 0]].map(([rotulo, valor]) => ({ rotulo, valor }))} titulo="Vínculo de terceirização" nomeArquivo="Vinculo_de_terceirizacao" linhas={linhasExportar} colunas={colunasExportar}
              opcoesAgrupar={[{ rotulo: "Projeto", get: (r) => r.projeto }, { rotulo: "Setor", get: (r) => r.setor }, { rotulo: "Situação", get: (r) => r.situacao }]}
              descricaoFiltro={[setor && `Setor: ${setor}`, busca && `Busca: ${busca}`].filter(Boolean).join(" · ")} />}
            <button className="press-feedback" onClick={carregar} disabled={loading} style={{ ...btn(card), color: txt, border: `1px solid ${brd}` }}><RefreshCw size={14} /> Atualizar</button>
          </div>
        </div>

        {desligado && (
          <div style={{ background: card, border: `1px solid ${brd}`, borderRadius: 12, padding: 20, display: "flex", gap: 10, alignItems: "center" }}>
            <AlertCircle size={18} color="#D97706" /> Esta tela ainda não foi ligada. Ela será liberada depois da revisão e da autorização da Diretoria.
          </div>
        )}

        {!desligado && dados && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginBottom: 16 }}>
              {[["Contratados", dados.cartoes.contratados], ["Vinculados", dados.cartoes.vinculados], ["Sem item do plano", dados.cartoes.semItem], ["Itens ainda sem contrato", dados.cartoes.itensSemContrato], ["Contratos sem projeto", dados.cartoes.semProjeto ?? 0]].map(([t, v]) => (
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

            {projetos.length === 0 && !(dados.semProjeto || []).length && <p style={{ color: sub }}>Nada a mostrar neste filtro.</p>}
            {projetos.map((p) => (
              <section key={p.idProjeto} style={{ background: card, border: `1px solid ${brd}`, borderRadius: 12, padding: 16, marginBottom: 16 }}>
                <h2 style={{ margin: "0 0 4px", fontSize: 16 }}>{p.nome}</h2>
                <div style={{ fontSize: 12, color: sub, marginBottom: 12 }}>{[p.setor, p.cliente].filter(Boolean).join(" · ")}</div>
                {p.planoEmReplanejamento && <div style={{ fontSize: 12, color: "#D97706", marginBottom: 8 }}>O plano deste projeto está em replanejamento. Os vínculos continuam guardados; a conferência com os itens volta quando o plano for aprovado.</div>}

                {p.travaPlanoAntigo && <div style={{ fontSize: 12, color: "#DC2626", marginBottom: 8 }}>Há vínculo de plano antigo cujo item mudou de nome ou de posição (em vermelho abaixo). Enquanto ele não for desfeito, este projeto não aceita vínculo novo.</div>}

                {p.saldo && p.saldo.itens.length > 0 && (
                  <div style={{ marginBottom: 14 }}>
                    <h3 style={{ fontSize: 13, margin: "0 0 6px" }}>Saldo de terceirizados (planejado x contratado)</h3>
                    <div style={{ fontSize: 11, color: sub, marginBottom: 6 }}>Contratado = valor da ordem de compra do contrato ligado ao item (sem OC lida no OPP, vale o valor gravado no Par). Saldo negativo = contratou acima do planejado.</div>
                    <div style={{ overflowX: "auto" }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                        <thead><tr style={{ textAlign: "left", color: sub }}><th style={{ padding: "4px 6px" }}>Item do plano</th><th style={{ padding: "4px 6px", textAlign: "right" }}>Planejado</th><th style={{ padding: "4px 6px", textAlign: "right" }}>Contratado</th><th style={{ padding: "4px 6px", textAlign: "right" }}>Saldo</th></tr></thead>
                        <tbody>
                          {p.saldo.itens.map((i) => (
                            <tr key={i.chave} style={{ borderTop: `1px solid ${brd}` }}>
                              <td style={{ padding: "4px 6px" }}>{i.nome || "(sem nome)"}{i.contratos === 0 ? <span style={{ color: sub }}> · ainda sem contrato</span> : null}{i.contratosSemValor > 0 ? <span style={{ color: "#D97706" }}> · {i.contratosSemValor} contrato(s) sem valor</span> : null}</td>
                              <td style={{ padding: "4px 6px", textAlign: "right", whiteSpace: "nowrap" }}>{formatarMoeda(i.planejado)}</td>
                              <td style={{ padding: "4px 6px", textAlign: "right", whiteSpace: "nowrap" }}>{formatarMoeda(i.contratado)}</td>
                              <td style={{ padding: "4px 6px", textAlign: "right", whiteSpace: "nowrap", fontWeight: 700, color: i.saldo < 0 ? "#DC2626" : undefined }}>{formatarMoeda(i.saldo)}</td>
                            </tr>
                          ))}
                          <tr style={{ borderTop: `2px solid ${brd}`, fontWeight: 800 }}>
                            <td style={{ padding: "6px" }}>Saldo geral{p.saldo.geral.contratosSemItem > 0 ? <span style={{ fontWeight: 400, color: sub }}> (inclui {p.saldo.geral.contratosSemItem} contrato(s) ainda sem item: {formatarMoeda(p.saldo.geral.contratadoSemItem)})</span> : null}</td>
                            <td style={{ padding: "6px", textAlign: "right", whiteSpace: "nowrap" }}>{formatarMoeda(p.saldo.geral.planejado)}</td>
                            <td style={{ padding: "6px", textAlign: "right", whiteSpace: "nowrap" }}>{formatarMoeda(p.saldo.geral.contratadoNosItens + p.saldo.geral.contratadoSemItem)}</td>
                            <td style={{ padding: "6px", textAlign: "right", whiteSpace: "nowrap", color: p.saldo.geral.saldo < 0 ? "#DC2626" : undefined }}>{formatarMoeda(p.saldo.geral.saldo)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {p.semItem.length > 0 && (
                  <>
                    <h3 style={{ fontSize: 13, margin: "0 0 6px" }}>Contratados sem item do plano</h3>
                    {p.semItem.map((c) => {
                      const chave = escolha[c.idTerceirizado] ?? c.sugestao?.chave ?? ""
                      return (
                        <div key={c.idTerceirizado} style={{ borderTop: `1px solid ${brd}`, padding: "8px 0", display: "grid", gridTemplateColumns: "minmax(220px,2fr) minmax(220px,2fr) auto", gap: 12, alignItems: "center" }}>
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 13 }}>{c.servico || "(sem nome)"}{c.nova && <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 700, color: "#DC2626" }}>SOLICITAÇÃO NOVA: não vinculou sozinha</span>}</div>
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
                          <span style={{ color: sub }}> · {v.origem === "automatico" ? "vinculado sozinho pelo Par" : `confirmado por ${v.confirmadoPor}`} em {String(v.confirmadoEm || "").slice(0, 10)}</span>
                          <div style={{ fontSize: 12, color: sub }}>Contrato: {[v.servico || "(sem nome)", v.fornecedor, v.oc && `OC ${v.oc}`, brl(v.valorContratado), v.statusContrato === "Cancelado" && "CANCELADO"].filter(Boolean).join(" · ")}</div>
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
            {!busca.trim() && (dados.semProjeto || []).length > 0 && (
              <section style={{ background: card, border: `1px solid ${brd}`, borderRadius: 12, padding: 16, marginBottom: 16 }}>
                <h2 style={{ margin: "0 0 4px", fontSize: 16 }}>Contratos sem projeto</h2>
                <div style={{ fontSize: 12, color: sub, marginBottom: 8 }}>A tarefa comercial não está ligada a nenhum projeto no ClickUp. Ligue lá (tarefa ligada ou "Local da Tarefa no projeto"); depois da sincronização o contrato aparece no projeto.</div>
                {dados.semProjeto.map((c) => (
                  <div key={c.idTerceirizado} style={{ borderTop: `1px solid ${brd}`, padding: "6px 0", fontSize: 13 }}>
                    <b>{c.servico || "(sem nome)"}</b> <span style={{ color: sub, fontSize: 12 }}>· {[c.setor, c.fornecedor, c.oc && `OC ${c.oc}`, brl(c.valorContratado)].filter(Boolean).join(" · ")}</span>
                  </div>
                ))}
              </section>
            )}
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
