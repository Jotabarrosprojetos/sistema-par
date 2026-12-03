// Carimbo de emissão dos relatórios (pedido do Beto, 03/12/2026): todo PDF e Excel leva data e hora no nome do arquivo,
// para um não salvar por cima do outro, e a data e a hora por extenso no texto do documento. Hora de Brasília.
const dois = (n) => String(n).padStart(2, '0')

/** { arquivo: '2026-12-03_00h45' (nome de arquivo), titulo: '2026-12-03 00h45' (título do PDF: vira o nome ao salvar), legivel: '03/12/2026 às 00:45' } */
export function carimboEmissao(agora = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(agora).map((x) => [x.type, x.value]))
  return { arquivo: `${p.year}-${p.month}-${p.day}_${dois(p.hour)}h${dois(p.minute)}`, titulo: `${p.year}-${p.month}-${p.day} ${dois(p.hour)}h${dois(p.minute)}`, legivel: `${p.day}/${p.month}/${p.year} às ${dois(p.hour)}:${dois(p.minute)}` }
}
