// Ordens de serviço do OPP x títulos a receber (Beto, 06/12/2026). A situação da O.S. (Em Aberto, Atendido, Cancelado) é manual no OPP:
// receber todos os títulos não a muda (conferido em 06/12: 25 O.S. quitadas seguiam Em Aberto e 7 estavam Atendido sem estar quitadas).
// Aqui sai a lista que o Financeiro precisa manter. Ligação título-O.S.: campo `identificacao` do título = "OS_<id_ordem>" (documentação do OPP).
// Função pura; só lê.
const { parseDinheiro } = require('./dinheiro');
const r2 = (n) => Math.round(n * 100) / 100;
const reais = (n) => 'R$ ' + Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SITUACAO = {
  QUITADA_EM_ABERTO: 'Quitada e ainda Em Aberto',
  ATENDIDO_SEM_QUITAR: 'Atendido sem estar quitada',
  ATENDIDO_SEM_TITULO: 'Atendido sem título a receber',
  EM_ABERTO_SEM_TITULO: 'Em Aberto sem título a receber',
};

function conciliarOrdensServico({ ordens, receitas }) {
  const porOS = {};
  for (const r of receitas || []) {
    const m = /^OS_(\d+)$/i.exec(String(r.identificacao || '').trim());
    if (!m) continue;
    if (/estornad|cancelad/i.test(String(r.situacao || ''))) continue;
    (porOS[m[1]] = porOS[m[1]] || []).push(r);
  }
  const linhas = [];
  for (const o of ordens || []) {
    if (String(o.lixeira || '').toLowerCase().startsWith('s')) continue;
    const status = String(o.status_pedido || '').trim();
    if (!status || /cancelad/i.test(status)) continue;
    if (/cart[aã]o/i.test(String(o.nome_cliente || ''))) continue; // O.S. de cartão de crédito (conta da empresa) não é cobrança de cliente
    const t = porOS[String(o.id_ordem)] || [];
    const pagos = t.filter((x) => x.liquidado_rec === 'Sim');
    const quitada = t.length > 0 && pagos.length === t.length;
    let situacao = null; let motivo = '';
    if (/em aberto/i.test(status)) {
      if (quitada) { situacao = SITUACAO.QUITADA_EM_ABERTO; motivo = `Todos os ${t.length} título(s) a receber estão pagos, mas a ordem segue Em Aberto. O Financeiro muda a situação para Atendido.`; }
      else if (t.length === 0) { situacao = SITUACAO.EM_ABERTO_SEM_TITULO; motivo = 'Ordem em execução sem nenhum título a receber ligado no OPP. Se há valor a receber, o Financeiro lança o título; se foi lançado sem a marca da O.S., ligar.'; }
    } else if (/atendid/i.test(status)) {
      if (t.length === 0) { situacao = SITUACAO.ATENDIDO_SEM_TITULO; motivo = 'Ordem Atendida sem título a receber ligado. Conferir se o valor foi lançado.'; }
      else if (!quitada) { situacao = SITUACAO.ATENDIDO_SEM_QUITAR; motivo = `Ordem Atendida, mas só ${pagos.length} de ${t.length} título(s) estão pagos. Conferir se falta receber ou se a situação foi mudada antes da hora.`; }
    }
    if (!situacao) continue;
    linhas.push({
      idOrdem: String(o.id_ordem), cliente: o.nome_cliente || '', referencia: o.referencia_ordem || o.obs_pedido || '', data: o.data_pedido || '',
      statusNoOPP: status, valorOrdem: r2(parseDinheiro(o.valor_total_os)), qtdTitulos: t.length, qtdPagos: pagos.length,
      valorTitulos: r2(t.reduce((s, x) => s + parseDinheiro(x.valor_rec), 0)), situacao, motivo,
    });
  }
  const contagem = {};
  for (const l of linhas) contagem[l.situacao] = (contagem[l.situacao] || 0) + 1;
  return { linhas, contagem, total: linhas.length };
}

module.exports = { conciliarOrdensServico, SITUACAO };
