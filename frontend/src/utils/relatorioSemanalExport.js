// Lógica pura da exportação do relatório da semana (testável com node --test).
import { prepararExportacao } from './tabelaPar.js'

// Agrupamento dos marcos (Aprovações e Medições): "Setor e cliente" é o padrão do relatório.
export const AGRUPAMENTOS = [
  { rotulo: 'Setor e cliente', get: (l) => `${l.setor} · ${l.cliente}` },
  { rotulo: 'Setor', get: (l) => l.setor },
  { rotulo: 'Cliente', get: (l) => l.cliente },
]

/** Uma entrada por grupo marcado, na ordem da tela. Grupo sem linhas continua na lista (vira "Nada a informar" no arquivo). */
export function prepararSecoes(secoes, marcadas, agrupamento) {
  const opc = AGRUPAMENTOS.find((a) => a.rotulo === agrupamento)
  return secoes.filter((s) => marcadas.includes(s.chave)).map((s) => {
    const getGrupo = s.agrupavel && opc ? opc.get : null
    return { chave: s.chave, titulo: s.titulo, agruparPor: getGrupo ? opc.rotulo : '', preparado: prepararExportacao({ linhas: s.linhas, colunas: s.colunas, getGrupo }) }
  })
}
