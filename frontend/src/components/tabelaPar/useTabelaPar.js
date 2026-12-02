// Estado de uma tabela do Par: ordem (com hierarquia), largura de cada coluna, colunas escondidas e cabeçalho congelado.
// Fica guardado no navegador, por tela (cada pessoa ajusta a sua). Sem mexer no banco.
import { useCallback, useMemo, useState } from 'react'
import { alternarCriterio, ordenarLinhas } from '../../utils/tabelaPar'

const prefixo = 'par_tabela_'

function carregar(idTela) {
  try { return JSON.parse(localStorage.getItem(prefixo + idTela) || '{}') || {} } catch { return {} }
}

export function useTabelaPar(idTela, colunas, padrao = {}) {
  const [estado, setEstado] = useState(() => {
    const s = carregar(idTela)
    return {
      criterios: Array.isArray(s.criterios) ? s.criterios : (padrao.criterios || []),
      larguras: s.larguras && typeof s.larguras === 'object' ? s.larguras : {},
      ocultas: Array.isArray(s.ocultas) ? s.ocultas : (padrao.ocultas || []),
      congelar: s.congelar === undefined ? true : !!s.congelar,
    }
  })

  const gravar = useCallback((novo) => {
    setEstado(novo)
    try { localStorage.setItem(prefixo + idTela, JSON.stringify(novo)) } catch { /* navegador sem armazenamento: vale só nesta sessão */ }
  }, [idTela])

  const colunasVisiveis = useMemo(() => colunas.filter((c) => c.fixa || !estado.ocultas.includes(c.chave)), [colunas, estado.ocultas])

  return {
    estado,
    colunasVisiveis,
    ordenar: (linhas) => ordenarLinhas(linhas, estado.criterios, colunas),
    alternarOrdem: (chave, acrescentar) => gravar({ ...estado, criterios: alternarCriterio(estado.criterios, chave, acrescentar) }),
    definirLargura: (chave, px) => gravar({ ...estado, larguras: { ...estado.larguras, [chave]: Math.max(50, Math.round(px)) } }),
    alternarColuna: (chave) => gravar({ ...estado, ocultas: estado.ocultas.includes(chave) ? estado.ocultas.filter((k) => k !== chave) : [...estado.ocultas, chave] }),
    alternarCongelar: () => gravar({ ...estado, congelar: !estado.congelar }),
    restaurar: () => gravar({ criterios: padrao.criterios || [], larguras: {}, ocultas: padrao.ocultas || [], congelar: true }),
  }
}
