/**
 * Regra do Beto (04/12/2026): um centro de custo, uma O.S. No Par, o projeto é o centro de custo; então cada
 * planejamento aprovado guarda UMA O.S. em `Nr_OS_OPP`. Aditivo que precise de despesa separada ganha centro de custo
 * próprio. Os 7 projetos que já tinham várias O.S. em 04/12/2026 ficam como estão (podem só perder O.S., nunca ganhar).
 */

/** "49, 154", "49;154" ou "49 154" -> ['49','154'] (mesmos separadores de sugestaoOS.js; sem vazios e sem repetição). */
function listaDeOS(valor) {
  const vistos = new Set();
  return String(valor == null ? '' : valor)
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter((s) => s && !vistos.has(s) && vistos.add(s));
}

/**
 * Pode trocar o vínculo de `atual` para `novo`?
 * - até uma O.S.: sempre pode (inclui desvincular);
 * - mais de uma: só se o projeto já era de várias O.S. e a nova lista só tem O.S. que ele já tinha (retirar vale, acrescentar não).
 */
function avaliarVinculo(atual, novo) {
  const antes = listaDeOS(atual);
  const depois = listaDeOS(novo);
  if (depois.length <= 1) return { ok: true, lista: depois };
  if (antes.length > 1 && depois.every((o) => antes.includes(o))) return { ok: true, lista: depois };
  return {
    ok: false,
    lista: depois,
    codigo: 'UMA_OS_POR_CENTRO_DE_CUSTO',
    erro: 'Cada projeto (centro de custo) fica com uma só O.S. Se este caso é um aditivo que precisa de despesa separada, peça um centro de custo novo ao Financeiro.',
  };
}

/**
 * O.S. 100% recebidas e sem título em aberto, que o Financeiro (Roberta, e-mail de 04/12/2026, item A) aceitou tirar da
 * lista de vínculo. Só some da tela: nada muda no OPP nem em vínculo já feito (a O.S. ligada a um projeto continua aparecendo).
 */
const OS_OCULTAS = new Set([
  1, 4, 5, 10, 11, 12, 13, 14, 15, 17, 20, 22, 24, 25, 26, 29, 31, 32, 34, 35, 36, 41, 42, 47, 48, 50, 52, 53, 54, 55,
  60, 61, 74, 76, 80, 82, 85, 87, 88, 96, 97, 98, 99, 100, 101, 102, 110, 112, 118, 122, 132, 133, 136, 139, 141, 142,
  147, 153, 156, 157, 165, 189, 200,
].map(String));

module.exports = { listaDeOS, avaliarVinculo, OS_OCULTAS };
