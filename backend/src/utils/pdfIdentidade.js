/**
 * Módulo único dos PDFs do Par, na identidade visual da Jota Barros (Contexto/identidade-visual.md): faixa índigo com título e a logo
 * em quadro branco, rodapé com filete prata em todas as páginas, seções, campos e tabela. Arial vira Helvetica (fonte do PDFKit).
 * Quem gera um PDF abre o documento com `bufferPages: true`, chama `cabecalho()` no começo e `rodape()` antes de `doc.end()`.
 * A logo é o arquivo de 471 x 483 px: vale até cerca de 4 cm de altura (aqui, 15 mm). Para tamanho maior falta o arquivo vetorial.
 */
const path = require('path');

const COR = {
  indigo: '#2A1C47', indigoMedio: '#5B4B8A', nevoa: '#F1EFF6', destaque: '#DCD7EA', prata: '#BFBFBF',
  cinza: '#66667A', texto: '#1E1B2B', vermelho: '#A4262C', vermelhoFundo: '#F8E5E6', verde: '#2F7D4F', verdeFundo: '#E3F1E8',
  ambar: '#8A5A00', ambarFundo: '#FBF0D9', branco: '#FFFFFF',
};
const LOGO = path.join(__dirname, '..', 'assets', 'jb-logo.png');
const ALTURA_FAIXA = 64;

/** Faixa índigo no topo da página atual: título (branco, negrito), subtítulo (lilás) e a logo à direita, em quadro branco. */
function cabecalho(doc, { titulo, subtitulo = '' }) {
  const L = doc.page.width;
  const m = doc.page.margins.left;
  doc.save();
  doc.rect(0, 0, L, ALTURA_FAIXA).fill(COR.indigo);
  doc.rect(0, ALTURA_FAIXA, L, 1.5).fill(COR.prata);
  doc.font('Helvetica-Bold').fontSize(16).fillColor(COR.branco).text(titulo, m, 16, { width: L - m * 2 - 70, lineBreak: false, ellipsis: true });
  if (subtitulo) doc.font('Helvetica').fontSize(9).fillColor(COR.destaque).text(subtitulo, m, 38, { width: L - m * 2 - 70, lineBreak: false, ellipsis: true });
  const q = 50;
  doc.roundedRect(L - m - q, 7, q, q, 4).fill(COR.branco);
  try { doc.image(LOGO, L - m - q + 4, 11, { fit: [q - 8, q - 8], align: 'center', valign: 'center' }); } catch { /* sem a logo, o quadro branco fica vazio */ }
  doc.restore();
  doc.x = m; doc.y = ALTURA_FAIXA + 16;
}

/** Rodapé em todas as páginas já geradas (documento aberto com bufferPages): filete prata, nome da empresa, documento e página. */
function rodape(doc, { documento = '', data = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Fortaleza' }) } = {}) {
  const faixa = doc.bufferedPageRange();
  for (let i = 0; i < faixa.count; i++) {
    doc.switchToPage(faixa.start + i);
    const L = doc.page.width; const A = doc.page.height; const m = doc.page.margins.left;
    const margemInferior = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // sem isso, escrever no rodapé abre uma página nova
    doc.save();
    doc.moveTo(m, A - 34).lineTo(L - m, A - 34).lineWidth(0.8).strokeColor(COR.prata).stroke();
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(COR.indigo).text('JOTA BARROS PROJETOS E ASSESSORIA', m, A - 28, { lineBreak: false });
    doc.font('Helvetica').fontSize(7.5).fillColor(COR.cinza)
      .text(`${documento}${documento ? ' · ' : ''}${data}`, m, A - 17, { lineBreak: false })
      .text(`Página ${i + 1} de ${faixa.count}`, L - m - 120, A - 17, { width: 120, align: 'right', lineBreak: false });
    doc.restore();
    doc.page.margins.bottom = margemInferior;
  }
}

/** Título de seção: negrito índigo com filete lilás embaixo. */
function secao(doc, texto) {
  doc.moveDown(0.6).font('Helvetica-Bold').fontSize(12).fillColor(COR.indigo).text(texto);
  const y = doc.y + 2;
  doc.moveTo(doc.page.margins.left, y).lineTo(doc.page.width - doc.page.margins.right, y).lineWidth(0.8).strokeColor(COR.destaque).stroke();
  doc.moveDown(0.4);
}

/** Rótulo pequeno em cinza e valor em texto normal. */
function campo(doc, rotulo, valor) {
  doc.font('Helvetica-Bold').fontSize(8).fillColor(COR.cinza).text(String(rotulo).toUpperCase());
  doc.font('Helvetica').fontSize(10.5).fillColor(COR.texto).text(String(valor == null || valor === '' ? '—' : valor)).moveDown(0.4);
}

/**
 * Tabela simples: cabeçalho índigo com texto branco, linhas alternadas em lilás névoa, números à direita.
 * colunas: [{ titulo, largura, direita? }]; linhas: arrays de texto. Passa de página sozinha (sem repetir a faixa).
 */
function tabela(doc, colunas, linhas, { altura = 16, tamanho = 8, topoNovaPagina = 40 } = {}) {
  const x0 = doc.page.margins.left;
  const largura = colunas.reduce((s, c) => s + c.largura, 0);
  const cabecalhoDaTabela = (y) => {
    doc.rect(x0, y, largura, altura + 2).fill(COR.indigo);
    let x = x0;
    doc.font('Helvetica-Bold').fontSize(tamanho).fillColor(COR.branco);
    for (const c of colunas) { doc.text(c.titulo, x + 3, y + 5, { width: c.largura - 6, align: c.direita ? 'right' : 'left', lineBreak: false }); x += c.largura; }
    return y + altura + 2;
  };
  let y = cabecalhoDaTabela(doc.y);
  linhas.forEach((linha, i) => {
    if (y > doc.page.height - doc.page.margins.bottom - altura - 36) { doc.addPage(); y = cabecalhoDaTabela(topoNovaPagina); }
    if (i % 2 === 0) doc.rect(x0, y, largura, altura).fill(COR.nevoa);
    let x = x0;
    doc.font('Helvetica').fontSize(tamanho);
    linha.forEach((v, ci) => {
      const c = colunas[ci];
      const cor = v && typeof v === 'object' && v.cor ? v.cor : COR.texto;
      doc.fillColor(cor).text(String(v && typeof v === 'object' ? v.texto : (v == null ? '' : v)), x + 3, y + 4.5, { width: c.largura - 6, align: c.direita ? 'right' : 'left', lineBreak: false, ellipsis: true });
      x += c.largura;
    });
    y += altura;
  });
  doc.y = y + 6; doc.x = x0;
  return y;
}

module.exports = { COR, LOGO, ALTURA_FAIXA, cabecalho, rodape, secao, campo, tabela };
