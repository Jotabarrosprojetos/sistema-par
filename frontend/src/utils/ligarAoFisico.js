// Liga os itens do plano financeiro às tarefas do planejamento físico (ClickUp) pelo nome, sem criar nada.
// Só liga quando há uma única tarefa livre com o mesmo nome (sem acento, maiúscula ou espaço sobrando) e o item ainda não tem tarefa.
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()

/** itens: lista do plano; campoNome: 'etapa' ou 'servico'; tarefas: [{ id, nome }]. Devolve { itens, ligados, livres } (livres = tarefas ainda sem item). */
export function ligarPorNome(itens, tarefas, campoNome) {
  const usadas = new Set((itens || []).map(i => i.idTarefa).filter(Boolean).map(String))
  const livres = (tarefas || []).filter(t => !usadas.has(String(t.id)))
  let ligados = 0
  const novos = (itens || []).map(item => {
    if (item.idTarefa || !norm(item[campoNome])) return item
    const iguais = livres.filter(t => norm(t.nome) === norm(item[campoNome]) && !usadas.has(String(t.id)))
    const outrosItens = (itens || []).filter(o => !o.idTarefa && norm(o[campoNome]) === norm(item[campoNome]))
    if (iguais.length !== 1 || outrosItens.length !== 1) return item
    usadas.add(String(iguais[0].id)); ligados++
    return { ...item, idTarefa: iguais[0].id }
  })
  return { itens: novos, ligados, livres: livres.filter(t => !usadas.has(String(t.id))) }
}

/** Tarefas do físico em ordem de data (sem data por último) e depois pelo nome, para a lista do seletor. */
export const ordenarTarefas = (tarefas) => [...(tarefas || [])].sort((a, b) => (a.data || '9999').localeCompare(b.data || '9999') || String(a.nome).localeCompare(String(b.nome), 'pt-BR', { numeric: true }))
