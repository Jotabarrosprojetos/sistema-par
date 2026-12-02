const PDFDocument = require('pdfkit');
const A = require('./autorizacoes');

const reais = (c) => 'R$ ' + (Number(c) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
const dataBR = (iso) => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const dataHoraBR = (iso) => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('pt-BR', { timeZone: 'America/Fortaleza' }); };

/** PDF da autorização de pagamento encaminhada. Devolve Promise<Buffer>. O código de autenticidade é o gravado no registro. */
function gerarPdfAutorizacao(a) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `Autorização de pagamento ${A.numeroDoDocumento(a)}`, Author: 'Par - Jota Barros' } });
    const partes = [];
    doc.on('data', (b) => partes.push(b)); doc.on('end', () => resolve(Buffer.concat(partes))); doc.on('error', reject);

    const campo = (rotulo, valor) => { doc.font('Helvetica-Bold').fontSize(9).fillColor('#475569').text(rotulo.toUpperCase()); doc.font('Helvetica').fontSize(11).fillColor('#0F172A').text(String(valor || '—')).moveDown(0.5); };
    const titulo = (t) => { doc.moveDown(0.5).font('Helvetica-Bold').fontSize(12).fillColor('#1E3A8A').text(t); doc.moveTo(50, doc.y + 2).lineTo(545, doc.y + 2).strokeColor('#CBD5E1').stroke(); doc.moveDown(0.6); };

    doc.font('Helvetica-Bold').fontSize(16).fillColor('#0F172A').text('Autorização de pagamento');
    doc.font('Helvetica').fontSize(10).fillColor('#475569').text(`Documento ${A.numeroDoDocumento(a)} · emitido pelo Par em ${dataHoraBR(a.Encaminhada_Em)}`).moveDown(0.8);

    titulo('Pagamento autorizado');
    campo('Fornecedor', a.Fornecedor);
    campo('Descrição', a.Descricao);
    campo('Vencimento', dataBR(a.Vencimento));
    campo('Valor', reais(a.Valor_Centavos));
    campo('Identificação da conta no OPP', a.ID_Titulo);

    titulo('Motivo da autorização excepcional');
    doc.font('Helvetica').fontSize(11).fillColor('#0F172A').text(a.Motivo_Pedido || '—').moveDown(0.5);

    titulo('Caminho da autorização');
    campo('Solicitada por', `${a.Solicitada_Por_Nome} em ${dataHoraBR(a.Solicitada_Em)}`);
    campo('Ciência', `${a.Ciente_Por} em ${dataHoraBR(a.Ciente_Em)}`);
    campo('Decisão', `${a.Decisao} por ${a.Decidida_Por} em ${dataHoraBR(a.Decidida_Em)}${a.Decisao_Motivo ? ' — ' + a.Decisao_Motivo : ''}`);
    let devs = []; try { devs = JSON.parse(a.Devolucoes || '[]'); } catch { devs = []; }
    for (const d of devs) campo('Pedido de reavaliação', `${d.por} em ${dataHoraBR(d.em)}: ${d.justificativa} (decisão anterior: ${d.decisaoAnterior} por ${d.decididaPor})`);
    campo('Validação e encaminhamento ao Financeiro', `${a.Encaminhada_Por} em ${dataHoraBR(a.Encaminhada_Em)}`);
    campo('Situação no OPP na hora do encaminhamento', `Título em aberto (leitura de ${dataHoraBR(a.Opp_Lido_Em)})`);
    if (a.Aviso) campo('Aviso do sistema', a.Aviso);

    titulo('Validação do sistema');
    doc.font('Courier-Bold').fontSize(13).fillColor('#0F172A').text(a.Codigo_Autenticidade || '—').moveDown(0.4);
    doc.font('Helvetica').fontSize(9).fillColor('#475569').text('Para conferir este documento, entre no Par, abra Autorizações de pagamento, escolha "Verificar documento" e informe o número e o código acima. O Par recalcula o código a partir do registro gravado e responde se o registro confere; compare também os dados impressos aqui com os da tela da autorização. O código é um controle interno do Par; não é assinatura digital ICP-Brasil.');
    doc.end();
  });
}

module.exports = { gerarPdfAutorizacao };
