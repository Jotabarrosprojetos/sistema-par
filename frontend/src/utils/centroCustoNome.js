// Nome do centro de custo no OPP x nome gravado no planejamento (botão "Sincronizar nome com o OPP", só Diretoria; 11/12/2026).
// O ID é o vínculo de verdade; o nome gravado pode ter ficado como o nome padrão (código do projeto + cliente) e divergir do OPP.

// Nome que o OPP tem para o ID, sem espaços nas pontas e sem mexer em maiúsculas. Lista = resposta de /opp/centros-custo ([{ id, nome }]).
export function nomeNoOppPorId(lista, id) {
  const alvo = String(id == null ? '' : id).trim()
  if (!alvo || !Array.isArray(lista)) return ''
  const item = lista.find(c => c && String(c.id) === alvo)
  return item ? String(item.nome || '').trim() : ''
}

// True só quando há nome no OPP e ele é diferente do gravado no plano (a mesma comparação exata que o servidor faz antes de gravar).
export function nomeDivergeDoOpp(nomeNoPlano, nomeNoOpp) {
  const opp = String(nomeNoOpp == null ? '' : nomeNoOpp).trim()
  if (!opp) return false
  return String(nomeNoPlano == null ? '' : nomeNoPlano).trim() !== opp
}
