// Número do botão do topo (Beto, 16/12/2026): se algo depende da pessoa, o número é o que é a vez dela, em vermelho;
// senão, o total em andamento (mais os avisos não limpos), em cinza. Testado em test/pendencias.test.mjs.
export function contagemDoBotao(itens, avisos = 0) {
  const lista = Array.isArray(itens) ? itens : []
  const minhas = lista.filter((i) => i && i.suaVez).length
  if (minhas > 0) return { numero: minhas, urgente: true, titulo: `${minhas} aguardando você${lista.length > minhas ? ` (${lista.length} em andamento)` : ''}` }
  const total = lista.length + (Number(avisos) || 0)
  return { numero: total, urgente: false, titulo: total ? `${lista.length} em andamento, nada depende de você` : 'Nada em andamento' }
}
