import { useState, useEffect, useCallback, useMemo, useRef } from "react"
import { toast } from "react-hot-toast"
import { ArrowPathIcon, XMarkIcon, BuildingOffice2Icon, BanknotesIcon, FolderIcon } from "@heroicons/react/24/outline"
import ListaPadrao from "../components/tabelaPar/ListaPadrao"
import { BotaoPar } from "../components/tabelaPar/ui"
import { mascararDocumento } from "../utils/mascaraDocumento"
import api from "../utils/api"
import { useAuth } from "../contexts/AuthContext"
import { parseDinheiro } from '../utils/dinheiro'

const fmt = (v) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v || 0)
const parseBR = (v) => parseDinheiro(v)

function Chip({ label, active, onClick }) {
  return (
    <button onClick={onClick} style={{
      padding: "5px 12px", borderRadius: 20, border: `1.5px solid ${active ? "#7C3AED" : "#E2E8F0"}`,
      background: active ? "#EEF2FF" : "#F8FAFC", color: active ? "#7C3AED" : "#64748B",
      fontWeight: active ? 700 : 600, fontSize: 12, cursor: "pointer", transition: "all 0.15s",
    }}>{label}</button>
  )
}

function StatCard({ label, value, color = "#7C3AED" }) { // mantido para uso futuro nos totais
  return (
    <div style={{ background: "#fff", borderRadius: 12, padding: "16px 20px", border: "1px solid #E2E8F0", boxShadow: "0 1px 4px rgba(0,0,0,0.04)" }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: "#64748B", textTransform: "uppercase", letterSpacing: "0.07em", marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 900, color }}>{value}</div>
    </div>
  )
}

export default function Comercial() {
  const { user } = useAuth()
  const [clientes, setClientes] = useState([])
  const [loading, setLoading] = useState(true)
  const [syncLoading, setSyncLoading] = useState(false)
  const [clienteSelecionado, setClienteSelecionado] = useState(null)
  const [detalhe, setDetalhe] = useState(null)
  const [detalheLoading, setDetalheLoading] = useState(false)

  // Clientes filters
  const [filtroSituacao, setFiltroSituacao] = useState("Ativo")
  const [filtroTipo, setFiltroTipo] = useState("")

  const padraoAplicado = useRef(false)

  const carregarClientes = useCallback(async () => {
    setLoading(true)
    try {
      const r = await api.get("/opp/clientes")
      const lista = Array.isArray(r.data) ? r.data : r.data?.data || []
      setClientes(lista)
      // Padrão de abertura: Ativo + Fornecedor (decisão de 30/11), só se a base tiver esse tipo
      if (!padraoAplicado.current) {
        padraoAplicado.current = true
        const tipos = new Set(lista.map(c => c.tipo_cadastro).filter(Boolean))
        const forn = [...tipos].find(t => String(t).toLowerCase() === "fornecedor")
        if (forn) setFiltroTipo(forn)
      }
    } catch { toast.error("Erro ao carregar clientes OPP") }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { carregarClientes() }, [carregarClientes])

  // Comercial x físico: tarefas comerciais de terceirizado sem terceirização do planejamento físico ligada (só leitura)
  const [semFisico, setSemFisico] = useState(null) // null = ainda não leu; { lidas, semFisicaLigada, ligadasAoFisico } ou { erro }
  const [lendoSemFisico, setLendoSemFisico] = useState(false)
  const carregarSemFisico = useCallback(async () => {
    setLendoSemFisico(true)
    try {
      const r = await api.get("/fisico-financeiro/comercial")
      setSemFisico(r.data)
    } catch (e) {
      setSemFisico({ erro: e?.response?.status === 403 ? "sem-permissao" : "falha" })
    } finally { setLendoSemFisico(false) }
  }, [])
  useEffect(() => { carregarSemFisico() }, [carregarSemFisico])

  async function syncOPP() {
    setSyncLoading(true)
    try {
      const res = await api.post("/opp/sync")
      toast.success(`Sync concluido: ${res.data.totalReceitas || 0} receitas, ${res.data.totalDespesas || 0} despesas`)
    } catch { toast.error("Erro ao sincronizar OPP") }
    finally { setSyncLoading(false) }
  }

  const clientesFiltrados = useMemo(() => clientes.filter(c => {
    const matchSituacao = !filtroSituacao || c.situacao_cliente === filtroSituacao
    const matchTipo = !filtroTipo || c.tipo_cadastro === filtroTipo
    return matchSituacao && matchTipo
  }), [clientes, filtroSituacao, filtroTipo])
  const tiposDaBase = useMemo(() => [...new Set(clientes.map(c => c.tipo_cadastro).filter(Boolean))].sort(), [clientes])

  const colunas = [
    { chave: "razao", titulo: "Razão social", largura: 300, fixa: true, valor: (c) => c.razao_cliente || "", render: (c) => <b>{c.razao_cliente || "—"}</b> },
    { chave: "fantasia", titulo: "Fantasia", largura: 220, valor: (c) => c.fantasia_cliente || "" },
    { chave: "doc", titulo: "CNPJ/CPF", largura: 170, valor: (c) => mascararDocumento(c.cnpj_cliente || c.cpf_cliente) || "" },
    { chave: "tipo", titulo: "Tipo", largura: 130, valor: (c) => c.tipo_cadastro || "" },
    { chave: "sit", titulo: "Situação", largura: 110, valor: (c) => c.situacao_cliente || "",
      render: (c) => <span style={{ fontSize: 11, fontWeight: 700, padding: "3px 8px", borderRadius: 6, background: c.situacao_cliente === "Ativo" ? "#DCFCE7" : "#F1F5F9", color: c.situacao_cliente === "Ativo" ? "#15803D" : "#64748B" }}>{c.situacao_cliente || "—"}</span> },
    { chave: "contato", titulo: "Contato", largura: 240, valor: (c) => c.contato_cliente || c.email_cliente || "",
      render: (c) => <><div>{c.contato_cliente || c.email_cliente || "—"}</div>{(c.fone_cliente || c.celular_cliente) && <div style={{ fontSize: 11, color: "#94A3B8" }}>{c.fone_cliente || c.celular_cliente}</div>}</>,
      exportar: (c) => [c.contato_cliente || c.email_cliente, c.fone_cliente || c.celular_cliente].filter(Boolean).join(" · ") },
    { chave: "cidade", titulo: "Cidade/UF", largura: 190, valor: (c) => [c.cidade_cliente, c.uf_cliente].filter(Boolean).join("/") },
  ]

  async function abrirDetalhe(cliente) {
    setClienteSelecionado(cliente)
    setDetalhe(null)
    setDetalheLoading(true)
    try {
      const nomeCliente = (cliente.razao_cliente || cliente.fantasia_cliente || "").toLowerCase()
      const idCliente = cliente.id_cliente ? String(cliente.id_cliente) : ""
      const qs = idCliente ? `idCliente=${encodeURIComponent(idCliente)}` : `nome=${encodeURIComponent(nomeCliente)}`
      const [finRes, projRes] = await Promise.all([
        api.get(`/opp/financeiro-cliente?${qs}`).catch(() => ({ data: { receitas: [], despesas: [] } })),
        api.get(`/projetos`).catch(() => ({ data: { projetos: [] } })),
      ])
      // Agrupa por Nr_Documento (mesma NF pode ter múltiplas baixas no OPP)
      const agrupar = (lista) => {
        const mapa = {}
        for (const t of lista) {
          const chave = t.Nr_Documento || t.ID_OPP
          if (!mapa[chave]) { mapa[chave] = { ...t, Valor: parseBR(t.Valor) } }
          else { mapa[chave].Valor += parseBR(t.Valor) }
        }
        return Object.values(mapa).map(t => ({ ...t, Valor: t.Valor.toString() }))
      }
      const receitas = agrupar(finRes.data?.receitas || [])
      const despesas = agrupar(finRes.data?.despesas || [])
      const projetos = (projRes.data?.projetos || []).filter(p => {
        const pc = (p.Cliente || "").toLowerCase().trim()
        return pc.length > 0 && (pc.includes(nomeCliente) || nomeCliente.includes(pc))
      })
      setDetalhe({ receitas, despesas, projetos })
    } catch {
      toast.error("Erro ao carregar detalhes")
    } finally {
      setDetalheLoading(false)
    }
  }

  return (
    <div style={{ padding: "28px 32px", maxWidth: 1400, margin: "0 auto" }}>
      {/* Header */}
      <div style={{ marginBottom: 24, display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: "#0F172A" }}>Fornecedores e clientes (OPP)</h1>
          <p style={{ margin: "6px 0 0", fontSize: 13, color: "#64748B" }}>Cadastro do OPP. As demandas de terceirização estão em Comercial &gt; Terceirizados.</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
        <button onClick={syncOPP} disabled={syncLoading} style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 18px", borderRadius: 10, border: "1px solid #E2E8F0", background: "#fff", color: "#475569", fontWeight: 700, fontSize: 13, cursor: syncLoading ? "wait" : "pointer" }}>
          <ArrowPathIcon style={{ width: 16, height: 16, animation: syncLoading ? "spin 1s linear infinite" : "none" }} />
          {syncLoading ? "Sincronizando..." : "Sync OPP"}
        </button>
        </div>
      </div>

      {/* CLIENTES TAB */}
      {(
        <>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.06em" }}>Situação</span>
            <Chip label="Todos" active={!filtroSituacao} onClick={() => setFiltroSituacao("")} />
            <Chip label="Ativo" active={filtroSituacao === "Ativo"} onClick={() => setFiltroSituacao("Ativo")} />
            <Chip label="Inativo" active={filtroSituacao === "Inativo"} onClick={() => setFiltroSituacao("Inativo")} />
            <span style={{ width: 12 }} />
            <Chip label="Todos os tipos" active={!filtroTipo} onClick={() => setFiltroTipo("")} />
            {tiposDaBase.map(t => <Chip key={t} label={t} active={filtroTipo === t} onClick={() => setFiltroTipo(t)} />)}
          </div>
          <ListaPadrao idTela="fornecedores-clientes" titulo="Fornecedores e clientes (OPP)" nomeArquivo="Fornecedores_e_clientes_OPP" linhas={clientesFiltrados} colunas={colunas}
            chaveLinha={(c) => c.id_cliente || c.cnpj_cliente || c.cpf_cliente || c.razao_cliente} onLinhaClick={abrirDetalhe} carregando={loading} vazio="Nenhum cliente encontrado"
            busca={(c) => [c.razao_cliente, c.fantasia_cliente, c.cidade_cliente].join(" ")} textoBusca="Buscar por nome, fantasia ou cidade"
            selecoes={[{ chave: "uf", rotulo: "UF", get: (c) => c.uf_cliente }]}
            chips={[{ chave: "tipo", rotulo: "Tipo", get: (c) => c.tipo_cadastro }]}
            agrupar={[{ rotulo: "Tipo", get: (c) => c.tipo_cadastro || "Sem tipo" }, { rotulo: "UF", get: (c) => c.uf_cliente || "Sem UF" }]}
            cards={(ls) => [
              { rotulo: "Cadastros no filtro", valor: ls.length, sub: "de " + clientes.length },
              { rotulo: "Ativos", valor: ls.filter((c) => c.situacao_cliente === "Ativo").length, tom: "ok", filtro: (c) => c.situacao_cliente === "Ativo" },
              { rotulo: "Inativos", valor: ls.filter((c) => c.situacao_cliente !== "Ativo").length, filtro: (c) => c.situacao_cliente !== "Ativo" },
            ]} />
        </>
      )}

      {/* COMERCIAL x FÍSICO */}
      {semFisico && semFisico.erro !== "sem-permissao" && (
        <div style={{ marginTop: 32 }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: "#0F172A" }}>Terceirizados do comercial sem terceirização no físico</div>
          <p style={{ margin: "4px 0 12px", fontSize: 12.5, color: "#64748B" }}>
            {semFisico.erro ? "Não consegui ler o ClickUp agora. Tente de novo em instantes." : `Lidas ${semFisico.lidas} tarefas comerciais de terceirizado (projetos concluídos ou arquivados ficam de fora). ${semFisico.ligadasAoFisico} já têm a terceirização do físico ligada; as abaixo ainda não têm. Só leitura: a ligação é feita no ClickUp.`}
          </p>
          {!semFisico.erro && (
            <ListaPadrao idTela="comercial-sem-fisico" titulo="Comercial sem terceirização no físico" nomeArquivo="Comercial_sem_terceirizacao_no_fisico" linhas={semFisico.semFisicaLigada || []}
              colunas={[
                { chave: "nome", titulo: "Tarefa do comercial", largura: 520, fixa: true, valor: (t) => t.nome || "" },
                { chave: "status", titulo: "Status", largura: 200, valor: (t) => t.status || "" },
                { chave: "id", titulo: "Abrir no ClickUp", largura: 160, valor: (t) => t.id, render: (t) => <a href={`https://app.clickup.com/t/${t.id}`} target="_blank" rel="noreferrer" style={{ color: "#5B4B8A", fontWeight: 700 }}>{t.id}</a> },
              ]}
              chaveLinha={(t) => t.id} carregando={lendoSemFisico} vazio="Todas as tarefas comerciais têm terceirização ligada no físico"
              busca={(t) => t.nome} textoBusca="Buscar tarefa"
              agrupar={[{ rotulo: "Status", get: (t) => t.status || "Sem status" }]}
              cards={(ls) => [{ rotulo: "Sem terceirização no físico", valor: ls.length, tom: ls.length > 0 ? "atencao" : "ok" }]} />
          )}
        </div>
      )}

      {/* DRAWER: Detalhe do Cliente */}
      {clienteSelecionado && (
        <>
          {/* Overlay */}
          <div onClick={() => setClienteSelecionado(null)} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.35)", zIndex: 40, backdropFilter: "blur(2px)" }} />
          {/* Panel */}
          <div style={{ position: "fixed", top: 0, right: 0, bottom: 0, width: 560, background: "#fff", zIndex: 50, boxShadow: "-8px 0 40px rgba(0,0,0,0.15)", display: "flex", flexDirection: "column", overflowY: "auto" }}>
            {/* Header do drawer */}
            <div style={{ padding: "20px 24px 16px", borderBottom: "1px solid #E2E8F0", display: "flex", justifyContent: "space-between", alignItems: "flex-start", position: "sticky", top: 0, background: "#fff", zIndex: 1 }}>
              <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                <div style={{ width: 40, height: 40, borderRadius: 10, background: "#EEF2FF", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <BuildingOffice2Icon style={{ width: 22, height: 22, color: "#7C3AED" }} />
                </div>
                <div>
                  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "#0F172A" }}>{clienteSelecionado.razao_cliente || "Cliente"}</h2>
                  {clienteSelecionado.fantasia_cliente && <p style={{ margin: "2px 0 0", fontSize: 12, color: "#64748B" }}>{clienteSelecionado.fantasia_cliente}</p>}
                </div>
              </div>
              <button onClick={() => setClienteSelecionado(null)} style={{ background: "none", border: "none", cursor: "pointer", padding: 4, borderRadius: 6, color: "#94A3B8" }}>
                <XMarkIcon style={{ width: 20, height: 20 }} />
              </button>
            </div>

            <div style={{ padding: "20px 24px", flex: 1 }}>
              {/* Info do cliente */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 20 }}>
                {[
                  ["CNPJ/CPF", clienteSelecionado.cnpj_cliente || clienteSelecionado.cpf_cliente],
                  ["Situacao", clienteSelecionado.situacao_cliente],
                  ["Tipo", clienteSelecionado.tipo_cadastro],
                  ["Cidade/UF", [clienteSelecionado.cidade_cliente, clienteSelecionado.uf_cliente].filter(Boolean).join("/")],
                  ["Telefone", clienteSelecionado.telefone_cliente || clienteSelecionado.celular_cliente],
                  ["Email", clienteSelecionado.email_cliente],
                ].filter(([, v]) => v).map(([label, value]) => (
                  <div key={label} style={{ background: "#F8FAFC", borderRadius: 8, padding: "10px 12px" }}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 3 }}>{label}</div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "#334155" }}>{value}</div>
                  </div>
                ))}
              </div>

              {detalheLoading ? (
                <div style={{ padding: "40px 0", textAlign: "center", color: "#94A3B8" }}>Carregando historico financeiro...</div>
              ) : detalhe ? (
                <>
                  {/* Resumo financeiro */}
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginBottom: 20 }}>
                    <div style={{ background: "#F0FDF4", borderRadius: 10, padding: "12px 14px", border: "1px solid #BBF7D0" }}>
                      <div style={{ fontSize: 10, fontWeight: 700, color: "#15803D", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 4 }}>Receitas OPP</div>
                      <div style={{ fontSize: 20, fontWeight: 900, color: "#15803D" }}>{fmt(detalhe.receitas.reduce((s, t) => s + parseBR(t.Valor), 0))}</div>
                      <div style={{ fontSize: 11, color: "#4ADE80" }}>{detalhe.receitas.length} lancamentos</div>
                    </div>
                    <div style={{ background: "#FFF7ED", borderRadius: 10, padding: "12px 14px", border: "1px solid #FED7AA" }}>
                      <div style={{ fontSize: 10, fontWeight: 700, color: "#C2410C", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 4 }}>Despesas OPP</div>
                      <div style={{ fontSize: 20, fontWeight: 900, color: "#C2410C" }}>{fmt(detalhe.despesas.reduce((s, t) => s + parseBR(t.Valor), 0))}</div>
                      <div style={{ fontSize: 11, color: "#FB923C" }}>{detalhe.despesas.length} lancamentos</div>
                    </div>
                    <div style={{ background: "#EEF2FF", borderRadius: 10, padding: "12px 14px", border: "1px solid #C7D2FE" }}>
                      <div style={{ fontSize: 10, fontWeight: 700, color: "#4338CA", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 4 }}>Projetos PAR</div>
                      <div style={{ fontSize: 20, fontWeight: 900, color: "#4338CA" }}>{detalhe.projetos.length}</div>
                      <div style={{ fontSize: 11, color: "#818CF8" }}>vinculados</div>
                    </div>
                  </div>

                  {/* Projetos PAR */}
                  {detalhe.projetos.length > 0 && (
                    <div style={{ marginBottom: 20 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                        <FolderIcon style={{ width: 15, height: 15, color: "#7C3AED" }} />
                        <span style={{ fontSize: 12, fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.06em" }}>Projetos no Sistema PAR</span>
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                        {detalhe.projetos.map((p, i) => (
                          <div key={i} style={{ background: "#F8FAFC", borderRadius: 8, padding: "10px 14px", border: "1px solid #E2E8F0", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <div>
                              <div style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>{p.Nome || p.ID_Projeto}</div>
                              <div style={{ fontSize: 11, color: "#64748B" }}>{[p.Setor, p.Status_Projeto].filter(Boolean).join(" · ")}</div>
                            </div>
                            <div style={{ fontSize: 13, fontWeight: 700, color: "#7C3AED" }}>{fmt(parseBR(p.Valor_Contrato))}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Historico financeiro */}
                  {(detalhe.receitas.length > 0 || detalhe.despesas.length > 0) && (
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                        <BanknotesIcon style={{ width: 15, height: 15, color: "#7C3AED" }} />
                        <span style={{ fontSize: 12, fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.06em" }}>Historico Financeiro OPP</span>
                      </div>
                      <div style={{ borderRadius: 10, overflow: "hidden", border: "1px solid #E2E8F0" }}>
                        <table style={{ width: "100%", borderCollapse: "collapse" }}>
                          <thead>
                            <tr style={{ background: "#F8FAFC" }}>
                              {["Tipo", "Descricao", "Vencimento", "Valor", "Status"].map(h => (
                                <th key={h} style={{ padding: "8px 12px", fontSize: 10, fontWeight: 700, color: "#94A3B8", textTransform: "uppercase", textAlign: "left" }}>{h}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {[...detalhe.receitas, ...detalhe.despesas].sort((a, b) => new Date(b.Data_Vencimento || 0) - new Date(a.Data_Vencimento || 0)).slice(0, 30).map((t, i) => (
                              <tr key={i} style={{ borderTop: "1px solid #F1F5F9" }}>
                                <td style={{ padding: "8px 12px" }}>
                                  <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 6px", borderRadius: 4, background: (t.Tipo || '').toLowerCase() === "receita" ? "#DCFCE7" : "#FEE2E2", color: (t.Tipo || '').toLowerCase() === "receita" ? "#15803D" : "#DC2626" }}>{t.Tipo}</span>
                                </td>
                                <td style={{ padding: "8px 12px", fontSize: 12, color: "#334155", maxWidth: 140, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.Descricao || t.Categoria || "—"}</td>
                                <td style={{ padding: "8px 12px", fontSize: 12, color: "#64748B" }}>{t.Data_Vencimento ? new Date(t.Data_Vencimento + 'T00:00:00').toLocaleDateString("pt-BR") : "—"}</td>
                                <td style={{ padding: "8px 12px", fontSize: 12, fontWeight: 700, color: (t.Tipo || '').toLowerCase() === "receita" ? "#15803D" : "#DC2626" }}>{fmt(t.Valor)}</td>
                                <td style={{ padding: "8px 12px" }}>
                                  <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 6px", borderRadius: 4, background: t.Situacao === "Recebido" || t.Situacao === "Pago" ? "#DCFCE7" : t.Situacao === "Atrasado" ? "#FEE2E2" : "#F1F5F9", color: t.Situacao === "Recebido" || t.Situacao === "Pago" ? "#15803D" : t.Situacao === "Atrasado" ? "#DC2626" : "#64748B" }}>{t.Situacao || "—"}</span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {(detalhe.receitas.length + detalhe.despesas.length) > 30 && (
                          <div style={{ padding: "8px 12px", fontSize: 11, color: "#94A3B8" }}>Exibindo 30 de {detalhe.receitas.length + detalhe.despesas.length} lancamentos</div>
                        )}
                      </div>
                    </div>
                  )}

                  {detalhe.receitas.length === 0 && detalhe.despesas.length === 0 && detalhe.projetos.length === 0 && (
                    <div style={{ padding: "40px 0", textAlign: "center", color: "#94A3B8" }}>
                      <BuildingOffice2Icon style={{ width: 40, height: 40, margin: "0 auto 12px", opacity: 0.3 }} />
                      <p style={{ fontSize: 13 }}>Nenhum historico encontrado para este cliente</p>
                    </div>
                  )}
                </>
              ) : null}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
