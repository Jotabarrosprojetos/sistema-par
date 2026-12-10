import ListaPadrao from '../components/tabelaPar/ListaPadrao'
import { BotaoPar } from '../components/tabelaPar/ui'
import { useState, useEffect } from "react"
import { toast } from "react-hot-toast"
import { Settings, RefreshCw, Database, Bell, Link, CheckCircle, AlertTriangle, Users, Trash2 } from "lucide-react"
import api from "../utils/api"
import { useTheme } from "../contexts/ThemeContext"
import { lerLinhasColadas, csvPrimeiroAcesso } from "../utils/usuariosEmLote"

const PERFIS = ['Admin', 'PO', 'Coordenador', 'Comercial', 'Financeiro', 'Diretoria', 'Visualizador', 'Leitura-Financeiro', 'Leitura-Comercial']

function Section({ title, icon: Icon, children }) {
  const { isDark } = useTheme()
  const card = isDark ? '#1E293B' : '#ffffff'
  const cardAlt = isDark ? '#0F172A' : '#F8FAFC'
  const border = isDark ? '#334155' : '#E2E8F0'
  const text1 = isDark ? '#F1F5F9' : '#0F172A'
  return (
    <div style={{ background: card, borderRadius: 14, border: `1px solid ${border}`, overflow: "hidden", marginBottom: 20, boxShadow: "0 1px 4px rgba(0,0,0,0.04)" }}>
      <div style={{ padding: "16px 24px", borderBottom: `1px solid ${border}`, display: "flex", alignItems: "center", gap: 10, background: cardAlt }}>
        <Icon size={18} color="#7C3AED" />
        <span style={{ fontWeight: 800, fontSize: 15, color: text1 }}>{title}</span>
      </div>
      <div style={{ padding: "20px 24px" }}>{children}</div>
    </div>
  )
}

function InfoRow({ label, value, status }) {
  const { isDark } = useTheme()
  const border = isDark ? '#334155' : '#F1F5F9'
  const text1 = isDark ? '#F1F5F9' : '#0F172A'
  const text2 = isDark ? '#94A3B8' : '#64748B'
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderBottom: `1px solid ${border}` }}>
      <span style={{ fontSize: 13, color: text2, fontWeight: 600 }}>{label}</span>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {status === "ok" && <CheckCircle size={14} color="#22C55E" />}
        {status === "error" && <AlertTriangle size={14} color="#EF4444" />}
        <span style={{ fontSize: 13, color: text1, fontWeight: 700 }}>{value}</span>
      </div>
    </div>
  )
}

function ImportarUsuarios({ T, inputStyle, btnPrimary, onAplicado }) {
  const [texto, setTexto] = useState("")
  const [redefinir, setRedefinir] = useState(false)
  const [etapa, setEtapa] = useState(null) // null | "conferido" | "aplicado"
  const [itens, setItens] = useState([])
  const [resumo, setResumo] = useState(null)
  const [ocupado, setOcupado] = useState(false)
  const { linhas, ignoradas } = lerLinhasColadas(texto)

  async function enviar(simular) {
    setOcupado(true)
    try {
      const r = await api.post("/auth/usuarios/importar", { linhas, redefinirExistentes: redefinir, simular })
      setItens(r.data.itens || [])
      setResumo(r.data.resumo || null)
      setEtapa(simular ? "conferido" : "aplicado")
      if (!simular) { toast.success("Usuários cadastrados. Anote as senhas provisórias agora."); onAplicado && onAplicado() }
    } catch (err) {
      toast.error(err.response?.data?.error || "Erro ao importar usuários")
    } finally { setOcupado(false) }
  }

  function aplicar() {
    const n = (resumo?.criar || 0) + (resumo?.redefinir || 0)
    if (n === 0) return
    if (!window.confirm(`Cadastrar ${resumo?.criar || 0} e redefinir a senha de ${resumo?.redefinir || 0} usuário(s)? As senhas provisórias aparecem uma única vez.`)) return
    enviar(false)
  }

  function baixar() {
    const blob = new Blob([csvPrimeiroAcesso(itens)], { type: "text/csv;charset=utf-8" })
    const a = document.createElement("a")
    a.href = URL.createObjectURL(blob)
    a.download = "primeiro-acesso-par.csv"
    a.click()
    URL.revokeObjectURL(a.href)
  }

  function fechar() { setTexto(""); setItens([]); setResumo(null); setEtapa(null) } // apaga as senhas da tela

  const cor = { criar: "#15803D", redefinir: "#B45309", pular: "#64748B", erro: "#B91C1C" }
  const rotulo = { criar: "Criar", redefinir: "Redefinir", pular: "Pular", erro: "Erro" }
  return (
    <div>
      <p style={{ fontSize: 13, color: T.text2, marginBottom: 12 }}>
        Copie da planilha as colunas <b>Nome, E-mail, Perfil e Setor</b> (com o cabeçalho, se quiser) e cole abaixo. <b>Não coloque senha:</b> o Par gera uma senha provisória para cada pessoa, que troca no primeiro acesso.
      </p>
      {etapa !== "aplicado" && (
        <>
          <textarea value={texto} onChange={e => { setTexto(e.target.value); setEtapa(null); setResumo(null) }} rows={7} placeholder={"Nome\tE-mail\tPerfil\tSetor\nCassio Dutra\tcassio@empresa.com.br\tPO\tArquitetura"}
            style={{ ...inputStyle, fontFamily: "monospace", resize: "vertical" }} />
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: 10, flexWrap: "wrap" }}>
            <label style={{ fontSize: 13, color: T.text1, display: "flex", alignItems: "center", gap: 6 }}>
              <input type="checkbox" checked={redefinir} onChange={e => { setRedefinir(e.target.checked); setEtapa(null); setResumo(null) }} />
              Redefinir a senha e o perfil de quem já está cadastrado
            </label>
            <span style={{ fontSize: 12, color: T.text2 }}>{linhas.length} linha(s) lida(s){ignoradas ? `, ${ignoradas} sem e-mail ignorada(s)` : ""}</span>
            <button className="press-feedback" disabled={ocupado || linhas.length === 0} onClick={() => enviar(true)} style={{ ...btnPrimary, marginLeft: "auto" }}>
              {ocupado ? "Conferindo..." : "Conferir (não grava nada)"}
            </button>
          </div>
        </>
      )}
      {resumo && (
        <div style={{ marginTop: 16 }}>
          {etapa === "aplicado" && (
            <div style={{ background: "#FEF3C7", border: "1px solid #F59E0B", color: "#92400E", borderRadius: 10, padding: "10px 14px", fontSize: 13, fontWeight: 600, marginBottom: 12 }}>
              Anote ou baixe agora: as senhas provisórias não aparecem de novo. Cada pessoa troca a senha no primeiro acesso.
            </div>
          )}
          <div style={{ fontSize: 13, color: T.text1, marginBottom: 8 }}>
            {resumo.criar} a criar · {resumo.redefinir} a redefinir · {resumo.pular} a pular · {resumo.erro} com erro
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", color: T.text2 }}>
                  <th style={{ padding: "6px 8px" }}>Nome</th><th style={{ padding: "6px 8px" }}>E-mail (login)</th><th style={{ padding: "6px 8px" }}>Perfil</th><th style={{ padding: "6px 8px" }}>Setor</th>
                  <th style={{ padding: "6px 8px" }}>{etapa === "aplicado" ? "Senha provisória" : "O que acontece"}</th>
                </tr>
              </thead>
              <tbody>
                {itens.map(i => (
                  <tr key={i.indice} style={{ borderTop: `1px solid ${T.border}`, color: T.text1 }}>
                    <td style={{ padding: "6px 8px" }}>{i.nome}</td>
                    <td style={{ padding: "6px 8px" }}>{i.email}</td>
                    <td style={{ padding: "6px 8px" }}>{i.perfil}</td>
                    <td style={{ padding: "6px 8px" }}>{i.setor || "—"}</td>
                    <td style={{ padding: "6px 8px", color: cor[i.acao], fontWeight: 700 }}>
                      {etapa === "aplicado" && i.senhaProvisoria ? <span style={{ fontFamily: "monospace", color: T.text1, userSelect: "all" }}>{i.senhaProvisoria}</span> : <>{rotulo[i.acao]}{i.motivo ? ` — ${i.motivo}` : ""}</>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
            {etapa === "conferido" && (resumo.criar + resumo.redefinir) > 0 && (
              <button className="press-feedback" disabled={ocupado} onClick={aplicar} style={btnPrimary}>{ocupado ? "Cadastrando..." : "Cadastrar de verdade"}</button>
            )}
            {etapa === "aplicado" && <button className="press-feedback" onClick={baixar} style={btnPrimary}>Baixar tabela de primeiro acesso (CSV)</button>}
            {etapa === "aplicado" && <button className="press-feedback" onClick={fechar} style={{ ...btnPrimary, background: "#64748B" }}>Já anotei, fechar</button>}
          </div>
        </div>
      )}
    </div>
  )
}

export default function Configuracoes() {
  const [health, setHealth] = useState(null)
  const [syncing, setSyncing] = useState(false)
  const [syncingVH, setSyncingVH] = useState(false)
  const [usuarios, setUsuarios] = useState([])
  const [novoUser, setNovoUser] = useState({ nome: "", email: "", senha: "", perfil: "Visualizador" })
  const [salvandoUser, setSalvandoUser] = useState(false)
  const [mostrarFormUser, setMostrarFormUser] = useState(false)
  const userAtual = JSON.parse(localStorage.getItem("par_user") || "{}")
  const souDiretoria = (userAtual.perfilCadastro || userAtual.perfil) === "Diretoria"

  useEffect(() => {
    api.get("/health").then(r => setHealth(r.data)).catch(() => setHealth(null))
    if (["Admin", "Diretoria"].includes(userAtual.perfilCadastro || userAtual.perfil)) {
      api.get("/auth/usuarios").then(r => setUsuarios(r.data)).catch(() => {})
    }
  }, [])

  async function syncClickUp() {
    setSyncing(true)
    try {
      const r = await api.post("/clickup/sync")
      toast.success(`ClickUp sincronizado: ${r.data.tarefas || 0} tarefas`)
    } catch { toast.error("Erro ao sincronizar ClickUp") }
    finally { setSyncing(false) }
  }

  async function syncOPP() {
    setSyncingVH(true)
    try {
      const r = await api.post("/opp/sync")
      toast.success(`OPP sincronizado: ${r.data.totalReceitas || 0} receitas, ${r.data.totalDespesas || 0} despesas`)
    } catch { toast.error("Erro ao sincronizar OPP") }
    finally { setSyncingVH(false) }
  }

  async function criarUsuario(e) {
    e.preventDefault()
    setSalvandoUser(true)
    try {
      await api.post("/auth/usuarios", novoUser)
      toast.success(`Usuário ${novoUser.nome} criado com sucesso!`)
      setNovoUser({ nome: "", email: "", senha: "", perfil: "Visualizador" })
      setMostrarFormUser(false)
      const r = await api.get("/auth/usuarios")
      setUsuarios(r.data)
    } catch (err) {
      toast.error(err.response?.data?.error || "Erro ao criar usuário")
    } finally { setSalvandoUser(false) }
  }

  async function togglePagamentos(user, campo) {
    const chave = campo === "aprova" ? "aprovaPagamentos" : "encaminhaPagamentos"
    try {
      await api.put(`/auth/usuarios/${user.id}/pagamentos`, { [campo]: !user[chave] })
      toast.success(`${campo === "aprova" ? "Aprovação de pagamentos" : "Encaminhar pagamentos"}: ${!user[chave] ? "ligado" : "desligado"} para ${user.nome}`)
      const r = await api.get("/auth/usuarios")
      setUsuarios(r.data)
    } catch (err) { toast.error(err.response?.data?.error || "Erro ao mudar a permissão") }
  }

  async function toggleAtivo(user) {
    try {
      await api.put(`/auth/usuarios/${user.id}`, { ativo: user.ativo !== "true" })
      toast.success(`Usuário ${user.ativo === "true" ? "desativado" : "ativado"}`)
      const r = await api.get("/auth/usuarios")
      setUsuarios(r.data)
    } catch (err) { toast.error(err.response?.data?.error || "Erro ao atualizar usuário") }
  }

  async function excluirUsuario(user) {
    if (!window.confirm(`Excluir permanentemente o usuário "${user.nome}"?\n\nEsta ação libera o e-mail "${user.email}" para ser reutilizado.`)) return
    try {
      await api.delete(`/auth/usuarios/${user.id}`)
      toast.success(`Usuário ${user.nome} excluído.`)
      const r = await api.get("/auth/usuarios")
      setUsuarios(r.data)
    } catch (err) { toast.error(err.response?.data?.error || "Erro ao excluir usuário") }
  }

  const { isDark } = useTheme()
  const T = {
    card:    isDark ? '#1E293B' : '#ffffff',
    cardAlt: isDark ? '#0F172A' : '#F8FAFC',
    border:  isDark ? '#334155' : '#E2E8F0',
    text1:   isDark ? '#F1F5F9' : '#0F172A',
    text2:   isDark ? '#94A3B8' : '#64748B',
    inputBg: isDark ? '#0F172A' : '#F8FAFC',
  }
  const inputStyle = { padding: "9px 12px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.inputBg, color: T.text1, fontSize: 13, fontFamily: "inherit", outline: "none", width: "100%", boxSizing: "border-box" }
  const btnPrimary = { padding: "10px 20px", borderRadius: 8, border: "none", background: "#7C3AED", color: "#fff", fontWeight: 700, fontSize: 13, cursor: "pointer", display: "flex", alignItems: "center", gap: 8 }
  const btnSecondary = { padding: "10px 20px", borderRadius: 8, border: `1.5px solid ${T.border}`, background: T.cardAlt, color: T.text2, fontWeight: 700, fontSize: 13, cursor: "pointer", display: "flex", alignItems: "center", gap: 8 }

  const colunasUsuarios = [
    { chave: 'nome', titulo: 'Nome', largura: 240, fixa: true, valor: (u) => u.nome || '', render: (u) => <b>{u.nome}</b> },
    { chave: 'email', titulo: 'E-mail', largura: 280, valor: (u) => u.email || '' },
    { chave: 'perfil', titulo: 'Perfil', largura: 150, valor: (u) => u.perfil || '' },
    { chave: 'situacao', titulo: 'Situação', largura: 110, valor: (u) => (u.ativo === 'true' ? 'Ativo' : 'Inativo'),
      render: (u) => <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 6, background: u.ativo === 'true' ? '#E3F1E8' : '#F8E5E6', color: u.ativo === 'true' ? '#2F7D4F' : '#A4262C' }}>{u.ativo === 'true' ? 'Ativo' : 'Inativo'}</span> },
    { chave: 'encaminha', titulo: 'Encaminha pagamentos', largura: 190, valor: (u) => (u.encaminhaPagamentos ? 'sim' : 'não'),
      render: (u) => (souDiretoria && ['Financeiro', 'Comercial', 'Diretoria'].includes(u.perfil)
        ? <BotaoPar onClick={(e) => { e.stopPropagation(); togglePagamentos(u, 'encaminha') }} title="Pode montar e encaminhar a lista de pagamentos para a diretoria" style={{ padding: '4px 10px', fontSize: 12 }}>{u.encaminhaPagamentos ? 'Sim' : 'Não'}</BotaoPar> : '—') },
    { chave: 'aprova', titulo: 'Aprova pagamentos', largura: 170, valor: (u) => (u.aprovaPagamentos ? 'sim' : 'não'),
      render: (u) => (souDiretoria && u.perfil === 'Diretoria'
        ? <BotaoPar onClick={(e) => { e.stopPropagation(); togglePagamentos(u, 'aprova') }} title="Vota na aprovação dos pagamentos (na reunião valem todos os aprovadores)" style={{ padding: '4px 10px', fontSize: 12 }}>{u.aprovaPagamentos ? 'Sim' : 'Não'}</BotaoPar> : '—') },
    { chave: 'acoes', titulo: 'Ações', largura: 210, ordenavel: false, semExportar: true,
      render: (u) => <span style={{ display: 'inline-flex', gap: 6 }}>
        <BotaoPar onClick={(e) => { e.stopPropagation(); toggleAtivo(u) }} style={{ padding: '4px 10px', fontSize: 12 }}>{u.ativo === 'true' ? 'Desativar' : 'Ativar'}</BotaoPar>
        <BotaoPar variante="perigo" onClick={(e) => { e.stopPropagation(); excluirUsuario(u) }} title="Excluir usuário" style={{ padding: '4px 10px', fontSize: 12 }}>Excluir</BotaoPar>
      </span> },
  ]

  return (
    <div style={{ padding: "28px 32px" }}>
      <div style={{ marginBottom: 24, display: "flex", alignItems: "center", gap: 12 }}>
        <Settings size={22} color="#7C3AED" />
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: T.text1 }}>Configurações</h1>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: T.text2 }}>Integrações, sincronizações e status do sistema</p>
        </div>
      </div>

      <Section title="Status do Sistema" icon={Database}>
        <InfoRow label="Servidor" value={health ? "Online" : "Verificando..."} status={health ? "ok" : null} />
        <InfoRow label="Versão" value={health?.version || "—"} />
        <InfoRow label="Última verificação" value={health?.timestamp ? new Date(health.timestamp).toLocaleString("pt-BR") : "—"} />
      </Section>

      {["Admin", "Diretoria"].includes(userAtual.perfilCadastro || userAtual.perfil) && (
        <Section title="Gestão de Usuários" icon={Users}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
            <span style={{ fontSize: 13, color: T.text2 }}>{usuarios.length} usuário(s) cadastrado(s)</span>
            <button className="press-feedback" onClick={() => setMostrarFormUser(!mostrarFormUser)} style={btnPrimary}>
              {mostrarFormUser ? "Cancelar" : "+ Novo Usuário"}
            </button>
          </div>

          {mostrarFormUser && (
            <form onSubmit={criarUsuario} style={{ background: T.cardAlt, borderRadius: 10, padding: 16, marginBottom: 16, border: `1px solid ${T.border}` }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
                <input required placeholder="Nome completo" value={novoUser.nome} onChange={e => setNovoUser(p => ({...p, nome: e.target.value}))} style={inputStyle} />
                <input required type="email" placeholder="E-mail" value={novoUser.email} onChange={e => setNovoUser(p => ({...p, email: e.target.value}))} style={inputStyle} />
                <input required type="password" placeholder="Senha" value={novoUser.senha} onChange={e => setNovoUser(p => ({...p, senha: e.target.value}))} style={inputStyle} />
                <select value={novoUser.perfil} onChange={e => setNovoUser(p => ({...p, perfil: e.target.value}))} style={inputStyle}>
                  {PERFIS.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <button className="press-feedback" type="submit" disabled={salvandoUser} style={{ ...btnPrimary, width: "100%", justifyContent: "center" }}>
                {salvandoUser ? "Criando..." : "Criar Usuário"}
              </button>
            </form>
          )}

          <ListaPadrao idTela="usuarios" titulo="Usuários do Par" nomeArquivo="Usuarios" linhas={usuarios} colunas={colunasUsuarios} chaveLinha={(u) => u.id}
            busca={(u) => [u.nome, u.email, u.perfil].join(' ')} textoBusca="Buscar nome, e-mail ou perfil"
            selecoes={[{ chave: 'perfil', rotulo: 'Perfil', get: (u) => u.perfil }]}
            chips={[{ chave: 'sit', rotulo: 'Situação', get: (u) => (u.ativo === 'true' ? 'Ativo' : 'Inativo'), valores: ['Ativo', 'Inativo'] }]}
            agrupar={[{ rotulo: 'Perfil', get: (u) => u.perfil || 'Sem perfil' }]}
            cards={(ls) => [
              { rotulo: 'Usuários no filtro', valor: ls.length },
              { rotulo: 'Ativos', valor: ls.filter((u) => u.ativo === 'true').length, tom: 'ok', filtro: (u) => u.ativo === 'true' },
              { rotulo: 'Inativos', valor: ls.filter((u) => u.ativo !== 'true').length, tom: ls.some((u) => u.ativo !== 'true') ? 'atencao' : undefined, filtro: (u) => u.ativo !== 'true' },
            ]} />
        </Section>
      )}

      {["Admin", "Diretoria"].includes(userAtual.perfilCadastro || userAtual.perfil) && (
        <Section title="Cadastro em lote (primeiro acesso)" icon={Users}>
          <ImportarUsuarios T={T} inputStyle={inputStyle} btnPrimary={btnPrimary} onAplicado={() => api.get("/auth/usuarios").then(r => setUsuarios(r.data)).catch(() => {})} />
        </Section>
      )}

      <Section title="Sincronização ClickUp" icon={RefreshCw}>
        <p style={{ fontSize: 13, color: "#64748B", marginBottom: 16 }}>
          O sistema sincroniza automaticamente com o ClickUp via cron job, sempre a sincronização completa. O botão abaixo faz a mesma sincronização completa: projetos, tarefas, OS Cliente, OS Interna, terceirizados (com o vínculo automático) e horas. O botão do Planejamento Físico faz só projetos e tarefas.
        </p>
        <InfoRow label="Sincronização automática" value="A cada 15 minutos" status="ok" />
        <InfoRow label="Time ID" value="36936702" />
        <div style={{ marginTop: 16 }}>
          <button className="press-feedback" onClick={syncClickUp} disabled={syncing} style={btnPrimary}>
            <RefreshCw size={16} style={{ animation: syncing ? "spin 1s linear infinite" : "none" }} />
            {syncing ? "Sincronizando..." : "Sincronização completa agora"}
          </button>
        </div>
      </Section>

      <Section title="Sincronização OPP" icon={Link}>
        <p style={{ fontSize: 13, color: "#64748B", marginBottom: 16 }}>
          Receitas e despesas são sincronizadas automaticamente a cada 2 horas.
        </p>
        <InfoRow label="Sincronização automática" value="A cada 2 horas" status="ok" />
        <InfoRow label="Endpoints" value="/contas-receber e /contas-pagar" />
        <div style={{ marginTop: 16 }}>
          <button className="press-feedback" onClick={syncOPP} disabled={syncingVH} style={btnSecondary}>
            <RefreshCw size={16} style={{ animation: syncingVH ? "spin 1s linear infinite" : "none" }} />
            {syncingVH ? "Sincronizando..." : "Sincronizar OPP agora"}
          </button>
        </div>
      </Section>

      <Section title="Alertas e Notificações" icon={Bell}>
        <p style={{ fontSize: 13, color: "#64748B", marginBottom: 16 }}>
          Verificação diária de alertas ocorre automaticamente de segunda a sexta às 08h.
        </p>
        <InfoRow label="Verificação diária" value="08h (seg-sex)" status="ok" />
        <InfoRow label="Tipos de alerta" value="Prazo, Margem PAR, Custo" />
      </Section>

      <Section title="Regras PAR" icon={CheckCircle}>
        <InfoRow label="Margem mínima de lucro" value=">= 23% (planos criados até 31/12/2026); >= 25% (planos criados a partir de 01/01/2027)" status="ok" />
        <InfoRow label="Custo máximo terceirizados" value="soma <= 20% do contrato; cada item <= 25% do valor de referência" status="ok" />
        <InfoRow label="Custo máximo produção" value="Planos criados a partir de 10/12/2026: custos diretos (terceirizados, equipe, despesas internas) <= 36%, e despesas gerais <= 2% (Reserva de Contingência). Planos anteriores: <= 30% com as despesas gerais dentro. O replanejamento mantém a regra do plano inicial." status="ok" />
        <p style={{ fontSize: 12, color: "#94A3B8", marginTop: 12 }}>
          Estas regras são aplicadas automaticamente nos relatórios finais e no semáforo de projetos.
        </p>
      </Section>
    </div>
  )
}
