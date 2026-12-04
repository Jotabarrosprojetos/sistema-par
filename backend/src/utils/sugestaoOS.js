// Sugestao de O.S. do OPP para um projeto do Par pela cadeia:
// centro de custo do projeto -> titulos a receber desse centro -> numero do documento "OS - parcela".
// Regra de ouro (Beto, 03/12/2026): so sugere o que for confirmado pelos titulos. Nome e valor nao valem.

const DOC_OS = /^\s*(\d+)\s*-\s*\d+\s*$/;

function lerJson(t) {
  if (!t) return {};
  if (typeof t === 'object') return t;
  try { return JSON.parse(t) || {}; } catch { return {}; }
}

function idCentroDoPlano(p) {
  const col = String(p.ID_Centro_Custo_OPP == null ? '' : p.ID_Centro_Custo_OPP).trim();
  return col || String(lerJson(p.Dados_JSON).idCentroCustoOpp || '').trim();
}

function listaDeOS(texto) {
  return String(texto || '').split(/[,;\s]+/).map(s => s.trim()).filter(Boolean);
}

// Retorna, por ID de planejamento, { os: ['43','62'], titulos: n, centro, centroNome, valorRecebido, valorPendente, divergeDoRegistrado }
// ou { semSugestao: motivo }.
function sugerirPorCentroDeCusto(planejamentos, titulos) {
  const porCentro = {};
  for (const t of titulos || []) {
    // Titulo rateado traz o centro real em centro_custo[] (o cabecalho vem zerado).
    const ids = new Set([String(t.id_centro_custos == null ? '' : t.id_centro_custos).trim()]);
    if (Array.isArray(t.centro_custo)) for (const f of t.centro_custo) ids.add(String(f.id_centro_custos == null ? '' : f.id_centro_custos).trim());
    for (const c of ids) {
      if (!c || c === '0') continue;
      (porCentro[c] = porCentro[c] || []).push(t);
    }
  }
  const usoDoCentro = {};
  for (const p of planejamentos) {
    const c = idCentroDoPlano(p);
    if (c) usoDoCentro[c] = (usoDoCentro[c] || 0) + 1;
  }
  const saida = {};
  for (const p of planejamentos) {
    const c = idCentroDoPlano(p);
    if (!c) { saida[p.ID] = { semSugestao: 'Projeto sem centro de custo ligado' }; continue; }
    if (usoDoCentro[c] > 1) { saida[p.ID] = { semSugestao: 'Centro de custo repetido em mais de um projeto do Par' }; continue; }
    const doCentro = porCentro[c] || [];
    if (doCentro.length === 0) { saida[p.ID] = { semSugestao: 'Nenhum título no OPP neste centro de custo' }; continue; }
    const clientes = new Set(doCentro.map(t => String(t.nome_cliente || '').trim().toUpperCase()).filter(Boolean));
    if (clientes.size > 1) { saida[p.ID] = { semSugestao: 'Títulos do centro de custo são de mais de um cliente' }; continue; }
    const conjunto = new Set();
    let comDoc = 0, rec = 0, pend = 0;
    for (const t of doCentro) {
      const v = parseFloat(t.valor_rec || 0) || 0;
      if (t.liquidado_rec === 'Sim') rec += v; else pend += v;
      const m = String(t.n_documento_rec || '').match(DOC_OS);
      if (m && Number(m[1]) > 0) { conjunto.add(String(Number(m[1]))); comDoc++; }
    }
    if (conjunto.size === 0) { saida[p.ID] = { semSugestao: 'Títulos do centro sem número "OS - parcela"' }; continue; }
    if (comDoc < doCentro.length) { saida[p.ID] = { semSugestao: 'Alguns títulos do centro de custo estão sem o número "OS - parcela"' }; continue; }
    const os = [...conjunto].sort((a, b) => Number(a) - Number(b));
    const registradas = listaDeOS(p.Nr_OS_OPP).filter(x => /^\d+$/.test(x)).map(x => String(Number(x)));
    const diverge = registradas.length > 0 && (registradas.length !== os.length || registradas.some(x => !os.includes(x)));
    saida[p.ID] = {
      os, titulos: doCentro.length, titulosComDocumento: comDoc, centro: c,
      centroNome: doCentro[0].centro_custos_rec || '',
      valorRecebido: rec, valorPendente: pend,
      divergeDoRegistrado: diverge,
      parcialmenteSemDocumento: comDoc < doCentro.length,
    };
  }
  return saida;
}

module.exports = { sugerirPorCentroDeCusto, idCentroDoPlano, DOC_OS };
