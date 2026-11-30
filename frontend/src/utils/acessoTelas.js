// Quem pode abrir cada tela. É a mesma lista do menu lateral (Sidebar.jsx): quem não vê o item no menu
// também não abre a tela digitando o endereço. O que vale de verdade é o servidor (authorize nas rotas);
// isto só evita página vazia e botões de ação para quem não pode usá-la.
// Telas que não aparecem aqui (Dashboard, Projetos, Alertas) ficam abertas a quem está logado.
// Regra de teste: frontend/test/acesso-telas.test.mjs confere que esta lista é igual à do menu.
export const ACESSO_TELAS = {
  '/planejamento': ['PO', 'Coordenador', 'Admin', 'Diretoria', 'Comercial', 'Financeiro', 'Leitura-Financeiro'],
  '/aprovacao': ['PO', 'Coordenador', 'Admin', 'Diretoria', 'Leitura-Financeiro'],
  '/medicoes': ['PO', 'Financeiro', 'Comercial', 'Coordenador', 'Admin', 'Diretoria', 'Leitura-Financeiro'],
  '/extrato': ['Financeiro', 'Coordenador', 'Admin', 'Diretoria'],
  '/dashboard-financeiro': ['Financeiro', 'Coordenador', 'Admin', 'Diretoria'],
  '/baseline-real': ['Financeiro', 'Coordenador', 'Admin', 'Diretoria'],
  '/relatorios-gerenciais': ['Financeiro', 'Coordenador', 'Admin', 'Diretoria'],
  '/mudancas-de-data': ['Financeiro', 'Comercial', 'Coordenador', 'Admin', 'Diretoria', 'Leitura-Financeiro'],
  '/terceirizados': ['PO', 'Comercial', 'Coordenador', 'Admin', 'Diretoria', 'Leitura-Financeiro'],
  '/terceirizados-dashboard': ['PO', 'Comercial', 'Coordenador', 'Admin', 'Diretoria', 'Leitura-Financeiro'],
  '/comercial': ['Comercial', 'Financeiro', 'Admin', 'Diretoria', 'Leitura-Financeiro', 'Leitura-Comercial'],
  '/importacao-opp': ['Financeiro', 'Admin', 'Coordenador', 'Diretoria'],
  '/auditoria': ['Admin', 'Diretoria'],
  '/vincular-os': ['Financeiro', 'Coordenador', 'Admin', 'Diretoria'],
  '/configuracoes': ['Admin', 'Coordenador', 'Diretoria'],
}

/** true se o perfil pode abrir o caminho (ex.: '/planejamento/123' vale como '/planejamento'). */
export function perfilPodeAbrir(perfil, caminho) {
  const base = '/' + String(caminho || '').split('?')[0].split('#')[0].split('/').filter(Boolean)[0]?.toLowerCase()
  const lista = ACESSO_TELAS[base]
  if (!lista) return true
  return lista.includes(perfil)
}
