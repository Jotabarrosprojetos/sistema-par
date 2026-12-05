// Evolução semana a semana do relatório da semana (decisões do Beto, 05/12/2026): percentuais por segunda de manhã,
// resolvidas / novas atrasadas / adiadas entre duas fotos, idade das atrasadas e lista do que mudou.
// Mede por setor, cliente e projeto; nada de nome de pessoa. Entrada: fotos do retrato diário já lidas do banco.
const { indicadoresDe } = require('./retratoDiario');

const FAIXAS_IDADE = [
  { faixa: 'até 7 dias', max: 7 }, { faixa: '8 a 15 dias', max: 15 }, { faixa: '16 a 30 dias', max: 30 }, { faixa: 'mais de 30 dias', max: Infinity },
];

const ehReal = (foto) => (foto.dia.length ? foto.dia.every((r) => (r.Origem || 'real') === 'real') : (foto.marcos[0]?.Origem || 'real') === 'real');

function pontoDe(foto, setores) {
  const dia = setores ? foto.dia.filter((r) => setores.has(r.Setor)) : foto.dia;
  const i = indicadoresDe(dia).total;
  return {
    data: foto.data, origem: ehReal(foto) ? 'real' : 'reconstruido',
    aprovacao: i.aprovacao, medicao: i.medicao, planejamento: i.planejamento, cadastro: i.cadastro, execucao: i.execucao,
  };
}

const marcosAtrasadosDe = (foto, setores) => foto.marcos.filter((m) => !setores || setores.has(m.Setor));

/**
 * Compara duas fotos consecutivas. Resolvida: estava atrasada e sumiu das abertas. Nova: atrasada agora e não estava.
 * Adiada: estava atrasada, continua aberta, o prazo andou e já não está atrasada. Adiada só se mede entre duas fotos reais.
 */
function mudancasEntre(antes, depois, setores, nomeDoProjeto = () => '') {
  const a = new Map(marcosAtrasadosDe(antes, setores).map((m) => [m.ID_Tarefa, m]));
  const d = new Map(marcosAtrasadosDe(depois, setores).map((m) => [m.ID_Tarefa, m]));
  const medeAdiada = ehReal(antes) && ehReal(depois);
  const lista = [];
  const base = (m, tipo, extra = {}) => ({ tipo, tarefa: m.Nome, bloco: m.Tipo, setor: m.Setor, cliente: m.Cliente, projeto: nomeDoProjeto(m.ID_Projeto) || m.ID_Projeto, ...extra });
  for (const [id, m] of a) {
    if (m.Atrasada !== '1') continue;
    const agora = d.get(id);
    if (!agora) lista.push(base(m, 'resolvida', { diasDeAtraso: -Number(m.Dias) }));
    else if (medeAdiada && agora.Atrasada !== '1' && agora.Vencimento > m.Vencimento) lista.push(base(agora, 'adiada', { novoPrazo: agora.Vencimento }));
  }
  for (const [id, m] of d) {
    if (m.Atrasada !== '1') continue;
    const antesM = a.get(id);
    if (!antesM || antesM.Atrasada !== '1') lista.push(base(m, 'nova', { diasDeAtraso: -Number(m.Dias) }));
  }
  const n = (t) => lista.filter((x) => x.tipo === t).length;
  return { de: antes.data, ate: depois.data, resolvidas: n('resolvida'), novas: n('nova'), adiadas: medeAdiada ? n('adiada') : null, lista };
}

function idadeDasAtrasadas(foto, setores) {
  const atrasadas = marcosAtrasadosDe(foto, setores).filter((m) => m.Atrasada === '1');
  return FAIXAS_IDADE.map((f, i) => {
    const min = i === 0 ? 0 : FAIXAS_IDADE[i - 1].max;
    return { faixa: f.faixa, quantidade: atrasadas.filter((m) => { const d = -Number(m.Dias); return d > min - (i === 0 ? 1 : 0) && d <= f.max; }).length };
  });
}

/** fotos: [{ data, dia: [Retrato_Dia], marcos: [Retrato_Marco] }] em qualquer ordem; setores: Set ou null (todos). */
function montarEvolucao({ fotos, setores = null, nomeDoProjeto }) {
  const ord = [...fotos].sort((x, y) => (x.data < y.data ? -1 : 1));
  const pontos = ord.map((f) => pontoDe(f, setores));
  const semanas = [];
  for (let i = 1; i < ord.length; i++) {
    const { lista, ...resumo } = mudancasEntre(ord[i - 1], ord[i], setores, nomeDoProjeto);
    semanas.push(resumo);
  }
  const ultimo = ord[ord.length - 1];
  const penultimo = ord[ord.length - 2];
  return {
    pontos, semanas,
    idade: ultimo ? idadeDasAtrasadas(ultimo, setores) : [],
    mudancas: ultimo && penultimo ? mudancasEntre(penultimo, ultimo, setores, nomeDoProjeto) : null,
    fotosReais: pontos.filter((p) => p.origem === 'real').length,
  };
}

module.exports = { montarEvolucao, mudancasEntre, idadeDasAtrasadas, FAIXAS_IDADE };
