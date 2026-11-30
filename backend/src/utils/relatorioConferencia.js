/**
 * Relatorio diario da conferencia Par x OPP para a Roberta (portao de dados de 30 dias). Texto simples, formato
 * fixo, sem numero inventado: o que nao foi conferido aparece como "sem conferencia". Funcoes puras.
 */
const { CODIGOS } = require('./conferenciaDiaria');
const { parseDinheiro, somarDinheiro, formatarMoeda } = require('./dinheiro');

const brData = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
// Valor pode vir como numero ou como texto em formato brasileiro; o que nao der para ler vira 0 (nunca "R$ NaN").
const numero = (v) => { const n = typeof v === 'number' ? v : parseDinheiro(v); return Number.isFinite(n) ? n : 0; };
const brReais = (n) => formatarMoeda(numero(n));
const MAX_NOVOS = 40; // o que mudou hoje precisa caber quase inteiro; o resto e estoque
const MAX_POR_GRUPO = 15; // formato enxuto aprovado pelo Beto em 29/11/2026: lista so o que mudou e o que esta parado

/** Dias uteis (segunda a sexta) depois de `desde` ate `ate`, inclusive `ate`. Feriados nao entram na conta. */
function diasUteis(desde, ate) {
  let n = 0;
  const d = new Date(`${desde}T12:00:00Z`);
  const fim = new Date(`${ate}T12:00:00Z`);
  for (d.setUTCDate(d.getUTCDate() + 1); d <= fim; d.setUTCDate(d.getUTCDate() + 1)) {
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6) n += 1;
  }
  return n;
}

const linhaAchado = (a) => `- ${a.projeto || 'sem projeto'}: ${a.descricao}${a.valor ? ` (${brReais(a.valor)})` : ''} [${a.chave}]`;

/**
 * Escolhe os `max` itens que mais importam (criterio) e so depois os agrupa por tipo para leitura:
 * o corte nunca esconde o item maior ou mais antigo. `criterio` ordena do mais importante para o menos.
 */
function grupo(titulo, itens, { max = MAX_POR_GRUPO, criterio = porValor, textoCorte = 'que seguem no retrato do dia', porTipo = true } = {}) {
  if (!itens.length) return [];
  const L = [`${titulo} (${itens.length})`];
  let escolhidos = [...itens].sort(criterio).slice(0, max);
  if (porTipo) escolhidos = escolhidos.sort((a, b) => (a.codigo || '').localeCompare(b.codigo || '') || criterio(a, b));
  escolhidos.forEach((a) => L.push(linhaAchado(a)));
  if (itens.length > max) L.push(`- e mais ${itens.length - max} itens deste grupo, ${textoCorte}`);
  L.push('');
  return L;
}
const porValor = (a, b) => numero(b.valor) - numero(a.valor);
const porIdade = (a, b) => (b.diasAberto || 0) - (a.diasAberto || 0) || numero(b.valor) - numero(a.valor);

/**
 * retrato: { data, status, erro, resumo, achados, resolvidos } como devolve GET /api/conferencia-diaria/AAAA-MM-DD
 * diasSemConferencia: datas (AAAA-MM-DD) desde o ultimo relatorio enviado sem retrato valido
 */
function gerarRelatorio(entrada, { diasSemConferencia = [] } = {}) {
  const retrato = { ...entrada, achados: entrada.achados || [], resolvidos: entrada.resolvidos || [] };
  const data = retrato.data;
  const L = ['Roberta, bom dia.', ''];

  if (retrato.status !== 'ok') {
    L.push(`Hoje, ${brData(data)}, a conferência não foi feita: ${retrato.status === 'falha_par' ? 'não consegui ler os planejamentos do Par' : 'o OPP não respondeu ou devolveu a lista vazia'}. Não há resultado do dia, e isso não significa que está tudo certo. Motivo registrado: ${retrato.erro || 'sem detalhe'}.`);
  } else {
    const r = retrato.resumo || {};
    const novos = retrato.achados.filter((a) => a.novo);
    const antigos = retrato.achados.filter((a) => !a.novo).map((a) => ({ ...a, desde: a.desde || data }));
    const parados = antigos.filter((a) => diasUteis(a.desde, data) > 2);
    L.push(`Segue a conferência do Par com o OPP de ${brData(data)}${r.comparadoCom ? `, comparada com a de ${brData(r.comparadoCom)}` : ', a primeira, sem dia anterior para comparar'}.`, '');
    L.push('Resumo do dia');
    L.push(`- Planejamentos aprovados no Par: ${r.planejamentosAprovados ?? 'sem dado'}; medições planejadas: ${r.medicoes ?? 'sem dado'}`);
    L.push(`- Títulos do OPP lidos: ${r.titulosOPP ?? 'sem dado'}, dos quais em aberto: ${r.titulosAbertos ?? 'sem dado'}`);
    L.push(`- Pares medição e título conferidos: ${r.paresConferidos ?? 'sem dado'}, dentro da regra de data: ${r.paresNaRegra ?? 'sem dado'}`);
    L.push(`- Achados em aberto: ${retrato.achados.length}; novos hoje: ${novos.length}; resolvidos desde o dia anterior: ${retrato.resolvidos.length}; abertos há mais de 2 dias úteis: ${parados.length}`);
    if (r.tesourariaSemCentroDeCusto?.quantidade) L.push(`- Fora da conferência: ${r.tesourariaSemCentroDeCusto.quantidade} lançamento(s) de tesouraria sem centro de custo, somando ${brReais(r.tesourariaSemCentroDeCusto.valor)}`);
    L.push('');

    if (!retrato.achados.length && !retrato.resolvidos.length) L.push('Nenhum achado hoje.', '');
    L.push(...grupo('Novos hoje', novos, { max: MAX_NOVOS }));
    L.push(...grupo('Abertos há mais de 2 dias úteis', parados, { criterio: porIdade }));
    const demais = antigos.filter((a) => !parados.includes(a));
    if (demais.length) {
      L.push(`Continuam em aberto, sem mudança, com até 2 dias úteis (${demais.length}), por tipo`);
      const porTipo = {};
      demais.forEach((a) => { const t = (porTipo[a.codigo] = porTipo[a.codigo] || { n: 0, valores: [] }); t.n += 1; t.valores.push(numero(a.valor)); });
      Object.keys(porTipo).sort().forEach((c) => L.push(`- ${CODIGOS[c]?.titulo || c}: ${porTipo[c].n} (${brReais(somarDinheiro(porTipo[c].valores))}). Quem resolve: ${CODIGOS[c]?.dono || 'a definir'}.`));
      L.push('');
    }
    L.push(...grupo('Resolvidos desde o dia anterior', retrato.resolvidos, { textoCorte: 'já resolvidos e registrados no retrato do dia' }));

    const codigos = [...new Set(retrato.achados.map((a) => a.codigo))];
    if (codigos.length) {
      L.push('O que cada tipo de achado quer dizer');
      codigos.forEach((c) => L.push(`- ${c}: ${CODIGOS[c]?.titulo || c}. Quem resolve: ${CODIGOS[c]?.dono || 'a definir'}.`));
      L.push('');
    }
  }

  if (diasSemConferencia.length) {
    L.push(`Dias sem conferência desde o último relatório: ${diasSemConferencia.map(brData).join(', ')}. Nesses dias o resultado não existe, e não deve ser lido como dia sem divergência.`, '');
  }

  L.push('Peço que você responda este e-mail. Para cada item, use o código que está entre colchetes no fim da linha e diga uma destas três coisas:');
  L.push('1. o que você corrigiu no OPP, e quando;');
  L.push('2. a justificativa, se o que está no OPP está certo e o Par é que deve mudar;');
  L.push('3. uma sugestão para o Par, se a conferência apontou algo que não é erro.');
  L.push('O que você responder eu leio e trato no Par. Qualquer mudança no Par que dependa de decisão eu levo ao Beto antes de fazer.', '');
  L.push('Abraço,');

  const nAbertos = retrato.status === 'ok' ? retrato.achados.length : null;
  const assunto = retrato.status === 'ok'
    ? `Conferência Par x OPP de ${brData(data)}: ${nAbertos} em aberto, ${retrato.achados.filter((a) => a.novo).length} novo(s), ${retrato.resolvidos.length} resolvido(s)`
    : `Conferência Par x OPP de ${brData(data)}: não foi feita hoje`;
  return { assunto, corpo: L.join('\n') };
}

module.exports = { gerarRelatorio, diasUteis, MAX_POR_GRUPO, MAX_NOVOS };
