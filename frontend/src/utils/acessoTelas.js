// Quem pode abrir cada tela (perfil CADASTRADO; a Diretoria vê tudo, o Admin de TI só Auditoria e Configurações; matriz de 01/12/2026). É a mesma lista do menu lateral (Sidebar.jsx): quem não vê o item no menu
// também não abre a tela digitando o endereço. O que vale de verdade é o servidor (authorize nas rotas);
// isto só evita página vazia e botões de ação para quem não pode usá-la.
// Telas que não aparecem aqui (Dashboard, Projetos, Alertas) ficam abertas a quem está logado.
// Regra de teste: frontend/test/acesso-telas.test.mjs confere que esta lista é igual à do menu.
export const ACESSO_TELAS = {
  '/planejamento': ['PO', 'Coordenador', 'Diretoria', 'Comercial', 'Financeiro', 'Leitura-Financeiro'],
  '/aprovacao': ['PO', 'Coordenador', 'Diretoria', 'Financeiro', 'Leitura-Financeiro'],
  '/medicoes': ['PO', 'Financeiro', 'Comercial', 'Coordenador', 'Diretoria', 'Leitura-Financeiro'],
  '/extrato': ['Financeiro', 'Comercial', 'Coordenador', 'Diretoria'],
  '/dashboard-financeiro': ['Financeiro', 'Comercial', 'Coordenador', 'Diretoria'],
  '/conciliacao-carteira': ['Financeiro', 'Comercial', 'Coordenador', 'Diretoria'],
  '/baseline-real': ['Financeiro', 'Comercial', 'Coordenador', 'Diretoria'],
  '/mudancas-de-data': ['Financeiro', 'Comercial', 'Coordenador', 'Diretoria', 'Leitura-Financeiro'],
  '/terceirizados': ['PO', 'Comercial', 'Financeiro', 'Coordenador', 'Diretoria', 'Leitura-Financeiro'],
  '/terceirizados-dashboard': ['PO', 'Comercial', 'Financeiro', 'Coordenador', 'Diretoria', 'Leitura-Financeiro'],
  '/vincular-terceirizacao': ['PO', 'Comercial', 'Financeiro', 'Coordenador', 'Diretoria', 'Leitura-Financeiro'],
  '/comercial': ['Comercial', 'Financeiro', 'Diretoria', 'Leitura-Financeiro', 'Leitura-Comercial'],
  '/importacao-opp': ['Financeiro', 'Coordenador', 'Diretoria'],
  '/auditoria': ['Admin', 'Diretoria'],
  '/vincular-os': ['Financeiro', 'Coordenador', 'Diretoria'],
  '/configuracoes': ['Admin', 'Coordenador', 'Diretoria'],
  '/diretoria': ['Diretoria', 'Financeiro'],
  '/relatorio-semanal': ['PO', 'Coordenador', 'Diretoria', 'Financeiro', 'Comercial', 'Leitura-Financeiro', 'Leitura-Comercial'],
  '/pagamentos': ['Financeiro', 'Comercial', 'Diretoria'],
  '/autorizacoes': ['Financeiro', 'Comercial', 'Diretoria'],
  '/cartao-de-credito': ['Financeiro', 'Comercial', 'Diretoria'],
}

/** true se o perfil pode abrir o caminho (ex.: '/planejamento/123' vale como '/planejamento'). */
export function perfilPodeAbrir(perfil, caminho) {
  const base = '/' + String(caminho || '').split('?')[0].split('#')[0].split('/').filter(Boolean)[0]?.toLowerCase()
  const lista = ACESSO_TELAS[base]
  if (!lista) return true
  return lista.includes(perfil)
}

/**
 * Aprovar ou rejeitar planejamento financeiro: só a Diretoria (decisão do Beto, 01/12/2026). Vale o perfil CADASTRADO
 * (`perfilCadastro`, devolvido no login), porque Financeiro e Diretoria entram como "Admin" no perfil efetivo. Sessão
 * antiga, sem `perfilCadastro`, cai no perfil do token (Diretoria ou Admin); ao entrar de novo passa a valer o cadastrado.
 * O servidor confere de qualquer forma: isto só evita botão que daria 403.
 */
export function perfilDecideAprovacao(user) {
  if (!user) return false
  if (user.perfilCadastro) return user.perfilCadastro === 'Diretoria'
  return ['Diretoria', 'Admin'].includes(user.perfil)
}

/**
 * Replanejar (reabrir) plano aprovado: só PO e Diretoria (decisão do Beto, 01/12/2026). Mesmo critério do servidor:
 * perfil cadastrado; sessão antiga sem `perfilCadastro` cai no perfil do token (Admin pode ser Financeiro; o servidor decide).
 */
export function perfilPodeReplanejar(user) {
  if (!user) return false
  if (user.perfilCadastro) return ['PO', 'Diretoria'].includes(user.perfilCadastro)
  return ['PO', 'Diretoria', 'Admin'].includes(user.perfil)
}

/**
 * Perfil de verdade do usuário (o cadastrado). Desde 01/12/2026 o login devolve o perfil sem elevar ninguém a Admin; sessão antiga
 * traz `perfil` = Admin para Financeiro e Diretoria e o cadastrado em `perfilCadastro`, que passa a mandar.
 */
export function perfilReal(user) {
  return (user && (user.perfilCadastro || user.perfil)) || ''
}
