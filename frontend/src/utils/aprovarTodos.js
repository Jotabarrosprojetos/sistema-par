// "Aprovar todos sem voto" (fase de decisão da Diretoria). Revisão de 10/12/2026: ficam de fora o que o servidor trata à parte ou recusa em lote.
// - já aprovado em caráter excepcional (o servidor recusa o lote inteiro);
// - aviso de que o título reaparece já aprovado (risco de pagar duas vezes: exige olhar item a item);
// - fatura de cartão (aprovação única pelo valor total, decide-se olhando a conferência).
export function separarParaAprovarTodos(encaminhados, meus) {
  const semVoto = (encaminhados || []).filter((i) => !(meus && meus[i.id] && meus[i.id].decisao) && !i.meuVoto)
  const aprovaveis = []
  const deFora = []
  for (const i of semVoto) {
    if (i.excepcional || i.avisoTipo === 'REAPARECE_APROVADO' || i.faturaCartao) deFora.push(i)
    else aprovaveis.push(i)
  }
  return { aprovaveis, deFora }
}
