// Cadastro de usuários em lote (Beto, 01/12/2026): lê o que foi copiado da planilha e monta o CSV da tabela de primeiro acesso.
// A planilha traz nome, e-mail, perfil e setor. Senha NÃO vem da planilha: o servidor gera a provisória.

function separador(linha) {
  if (linha.includes('\t')) return '\t'
  if (linha.includes(';')) return ';'
  return ','
}

function limpa(celula) {
  return String(celula == null ? '' : celula).trim().replace(/^"(.*)"$/, '$1').trim()
}

function colunasPeloCabecalho(celulas) {
  const baixo = celulas.map((c) => c.toLowerCase())
  const achar = (fn) => baixo.findIndex(fn)
  const nome = achar((c) => c.startsWith('nome'))
  const perfil = achar((c) => c.startsWith('perfil'))
  const setor = achar((c) => c.startsWith('setor'))
  // Prefere "e-mail do login"; senão qualquer e-mail que não seja o "atual".
  let email = achar((c) => c.includes('mail') && c.includes('login'))
  if (email < 0) email = achar((c) => c.includes('mail') && !c.includes('atual'))
  if (nome < 0 || email < 0) return null
  return { nome, email, perfil, setor }
}

/**
 * Lê as linhas coladas do Excel (tabulação), CSV com ponto e vírgula ou vírgula.
 * Com cabeçalho (Nome, E-mail, Perfil, Setor, em qualquer ordem, com colunas a mais), usa os nomes; sem cabeçalho, a ordem é
 * nome, e-mail, perfil, setor. Linhas sem e-mail são ignoradas e contadas em `ignoradas`.
 */
export function lerLinhasColadas(texto) {
  const brutas = String(texto || '').split(/\r?\n/).filter((l) => l.trim() !== '')
  if (brutas.length === 0) return { linhas: [], ignoradas: 0 }
  const sep = separador(brutas[0])
  let colunas = { nome: 0, email: 1, perfil: 2, setor: 3 }
  let inicio = 0
  const primeira = brutas[0].split(sep).map(limpa)
  const cab = colunasPeloCabecalho(primeira)
  if (cab) { colunas = cab; inicio = 1 }
  const linhas = []
  let ignoradas = 0
  for (const bruta of brutas.slice(inicio)) {
    const c = bruta.split(sep).map(limpa)
    const pega = (i) => (i >= 0 && i < c.length ? c[i] : '')
    const email = pega(colunas.email)
    if (!email) { ignoradas += 1; continue }
    linhas.push({ nome: pega(colunas.nome), email, perfil: pega(colunas.perfil), setor: pega(colunas.setor) })
  }
  return { linhas, ignoradas }
}

// Texto que começa por = + - @ vira fórmula no Excel: protege nome, e-mail e perfil (a senha nunca começa por símbolo).
function protege(valor) {
  const t = String(valor == null ? '' : valor)
  return /^[=+\-@\t\r]/.test(t) ? `'${t}` : t
}

function celulaCsv(valor) {
  const t = String(valor == null ? '' : valor)
  return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
}

/** CSV (ponto e vírgula, com BOM, para o Excel em português) da tabela de primeiro acesso: só criados e redefinidos. */
export function csvPrimeiroAcesso(itens) {
  const cab = ['Nome', 'E-mail (login)', 'Perfil', 'Setor', 'Senha provisória']
  const corpo = (itens || [])
    .filter((i) => i.senhaProvisoria)
    .map((i) => [protege(i.nome), protege(i.email), protege(i.perfil), protege(i.setor), i.senhaProvisoria].map(celulaCsv).join(';'))
  return '﻿' + [cab.join(';'), ...corpo].join('\r\n') + '\r\n'
}
