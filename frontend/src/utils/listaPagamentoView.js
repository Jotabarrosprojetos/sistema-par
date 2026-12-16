// Filtro, ordenação e linhas de exportação da lista de pagamentos (só tela; nada aqui grava no servidor).

export const FILTROS_VAZIOS = { texto: '', situacao: '', categoria: '', centroCusto: '', cliente: '', setor: '', soAtrasados: false }

const norm = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Há algum filtro ligado? */
export function temFiltro(f) {
  return !!(f && (f.texto.trim() || f.situacao || f.categoria || f.centroCusto || f.cliente || f.setor || f.soAtrasados))
}

/** Valores distintos de um campo, em ordem alfabética (para os seletores). */
export function valoresDistintos(itens, campo) {
  return [...new Set(itens.map((i) => i[campo]).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), 'pt-BR'))
}

/**
 * Filtra os itens. `meus` = votos marcados na tela e ainda não salvos (id -> {decisao}).
 * Situação aceita Aprovado, Adiado, Pendente (a situação do item) e 'semMeuVoto' (nem salvo nem marcado por mim).
 */
export function filtrarItens(itens, f, meus = {}) {
  if (!temFiltro(f)) return itens
  const termo = norm(f.texto.trim())
  return itens.filter((i) => {
    if (termo) {
      const palheiro = norm([i.fornecedor, i.descricao, i.categoria, i.centroCusto, i.cliente, i.setor, i.obsCiencia, i.valorCentavos != null ? `${(i.valorCentavos / 100).toFixed(2)} ${(i.valorCentavos / 100).toFixed(2).replace('.', ',')} ${(i.valorCentavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : ''].filter(Boolean).join(' | '))
      if (!palheiro.includes(termo)) return false
    }
    if (f.situacao === 'semMeuVoto') { if ((meus[i.id] && meus[i.id].decisao) || i.meuVoto) return false }
    else if (f.situacao && i.situacao !== f.situacao) return false
    if (f.categoria && i.categoria !== f.categoria) return false
    if (f.centroCusto && i.centroCusto !== f.centroCusto) return false
    if (f.cliente && i.cliente !== f.cliente) return false
    if (f.setor && i.setor !== f.setor) return false
    if (f.soAtrasados && !(i.diasAtraso > 0)) return false
    return true
  })
}

const CHAVES = {
  vencimento: (i) => String(i.vencimento || ''),
  fornecedor: (i) => norm(i.fornecedor),
  valor: (i) => Number(i.valorCentavos) || 0,
  situacao: (i) => norm(i.situacao),
}

/** Ordena sem mexer no original. `dir` = 'asc' | 'desc'; sem chave devolve a ordem recebida. Empate fica na ordem original. */
export function ordenarItens(itens, chave, dir = 'asc') {
  const fn = CHAVES[chave]
  if (!fn) return itens
  const sinal = dir === 'desc' ? -1 : 1
  return itens.map((i, k) => [i, k]).sort(([a, ka], [b, kb]) => {
    const x = fn(a); const y = fn(b)
    const r = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR')
    return r !== 0 ? r * sinal : ka - kb
  }).map(([i]) => i)
}

/** Alterna a ordenação ao clicar no título: nenhuma -> crescente -> decrescente -> nenhuma. */
export function proximaOrdem(atual, chave) {
  if (!atual || atual.chave !== chave) return { chave, dir: 'asc' }
  if (atual.dir === 'asc') return { chave, dir: 'desc' }
  return null
}

/** Texto de cada aprovador para um item: "Nome: Aprovado". */
export function votosPorAprovador(i, aprovadores = []) {
  if (aprovadores.length > 0) {
    return aprovadores.map((a) => {
      const v = (i.votos || []).find((x) => String(x.porId) === String(a.id))
      return `${a.nome || 'Aprovador'}: ${v ? `${v.decisao}${v.excepcional ? ' (excepcional)' : ''}${v.motivo ? ` - ${v.motivo}` : ''}` : 'Aguardando aprovação'}`
    })
  }
  return (i.votos || []).map((v) => `Diretor (${v.por}): ${v.decisao}${v.excepcional ? ' (excepcional)' : ''}${v.motivo ? ` - ${v.motivo}` : ''}`)
}

export const CABECALHO_EXPORT = ['Bloco', 'Vencimento', 'Dias de atraso', 'Fornecedor', 'Descrição', 'Categoria', 'Centro de custo', 'Cliente', 'Setor', 'Valor (R$)', 'Situação', 'Votos', 'Observação', 'Avisos']

/** Linhas para a planilha: cada bloco ({nome, itens}) na ordem em que aparece na tela. Valor sai como número. */
export function linhasExport(blocos, aprovadores = []) {
  const linhas = []
  for (const b of blocos) {
    for (const i of b.itens) {
      linhas.push([
        b.nome,
        i.vencimento ? String(i.vencimento).slice(0, 10).split('-').reverse().join('/') : '',
        i.diasAtraso || 0,
        i.fornecedor || '',
        i.descricao || '',
        i.categoria || '',
        i.centroCusto || '',
        i.cliente || '',
        i.setor || '',
        (Number(i.valorCentavos) || 0) / 100,
        `${i.situacao || ''}${i.excepcional ? ' (excepcional)' : ''}`,
        votosPorAprovador(i, aprovadores).join('; '),
        i.obsCiencia || '',
        [i.aviso, i.divergencia ? 'Divergência entre os aprovadores' : '', i.vetadoPor ? 'Vetado' : '', i.faturaCartao ? 'Fatura do cartão' : ''].filter(Boolean).join('; '),
      ])
    }
  }
  return linhas
}

// Soma mostrada no cabeçalho de um bloco da lista (todos os itens do bloco, sem depender de filtro).
export function somaDoBloco(itens) {
  const lista = Array.isArray(itens) ? itens : []
  return { qtd: lista.length, centavos: lista.reduce((s, i) => s + (Number(i && i.valorCentavos) || 0), 0) }
}
