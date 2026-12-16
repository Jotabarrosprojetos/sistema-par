// Número do botão do topo (Beto, 16/12/2026): se algo depende da pessoa, o número é o que é a vez dela, em vermelho;
// senão, o total em andamento (mais os avisos não limpos), em cinza. `avisosDaVez`: avisos que são tarefa da pessoa
// (lista ou excepcional encaminhada, para o Financeiro pagar) contam como vez dela. Testado em test/pendencias.test.mjs.
export function contagemDoBotao(itens, avisos = 0, avisosDaVez = 0) {
  const lista = Array.isArray(itens) ? itens : []
  const minhas = lista.filter((i) => i && i.suaVez).length + (Number(avisosDaVez) || 0)
  const total = lista.length + (Number(avisos) || 0) + (Number(avisosDaVez) || 0)
  if (minhas > 0) return { numero: minhas, urgente: true, titulo: `${minhas} aguardando você${total > minhas ? ` (${total} no total)` : ''}` }
  return { numero: total, urgente: false, titulo: total ? `${total} em andamento ou aviso, nada depende de você` : 'Nada em andamento' }
}

// Aviso que é tarefa do Financeiro: a lista ou a excepcional foi encaminhada para pagar.
export const avisoDeEncaminhada = (a) => /^(PAGAMENTOS|AUTORIZACAO)_ENCAMINHADA$/.test(String((a && a.Tipo_Alerta) || ''))
