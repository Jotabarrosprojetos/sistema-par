// Corrige a comissão gravada com valor errado (75 em vez de 7,5) nos planejamentos aprovados.
// Decisão do Beto em 30/11/2026: a comissão é fixa em 7,5%. Cinco planos estavam com 75: Wenceslau, Emília Queiroz,
// Praça Alcides Paraíba, Hospital Menandro e ARQ-TESTE.
//
// Uso (a partir de backend/, com o .env do banco carregado):
//   node corrigir-comissao-baseline.js            -> só mostra o que mudaria (não grava nada)
//   node corrigir-comissao-baseline.js --aplicar  -> grava e salva a cópia dos valores antigos em backups/
// Só mexe em quem tem comissão acima de 20 (valor impossível). Não toca em nenhum outro campo.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const db = process.env.USE_POSTGRES === 'true'
  ? require('./src/services/postgresService')
  : require('./src/services/googleSheetsService');

const APLICAR = process.argv.includes('--aplicar');
const LIMITE = 20;
const CORRETA = 7.5;

const num = (v) => {
  const n = parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

(async () => {
  const planos = await db.readSheet('Planejamentos');
  const alvo = [];
  for (const p of planos) {
    let dados = {};
    try { dados = JSON.parse(p.Dados_JSON || '{}'); } catch { continue; }
    const achados = [];
    if (num(dados._baseline?.comissaoPerc) > LIMITE) achados.push(['_baseline.comissaoPerc', dados._baseline.comissaoPerc]);
    if (num(dados.comissaoPerc) > LIMITE) achados.push(['comissaoPerc', dados.comissaoPerc]);
    for (const h of (dados._historicoBaselines || [])) {
      if (num(h.comissaoPerc) > LIMITE) achados.push(['_historicoBaselines.comissaoPerc', h.comissaoPerc]);
    }
    const colunaErrada = num(p.Comissao_Perc) > LIMITE;
    if (achados.length || colunaErrada) alvo.push({ p, dados, achados, colunaErrada });
  }

  console.log(`${alvo.length} plano(s) com comissão acima de ${LIMITE}:`);
  for (const a of alvo) {
    console.log(`- ${a.p.Nome_Projeto} [${a.p.Status}] id ${a.p.ID}: ` +
      [...a.achados.map(([k, v]) => `${k}=${v}`), a.colunaErrada ? `Comissao_Perc=${a.p.Comissao_Perc}` : null].filter(Boolean).join('; '));
  }
  if (!APLICAR) { console.log('\nNada foi gravado. Rode com --aplicar para corrigir.'); process.exit(0); }
  if (!alvo.length) process.exit(0);

  const pasta = path.join(__dirname, 'backups');
  fs.mkdirSync(pasta, { recursive: true });
  const arq = path.join(pasta, `comissao-baseline-antes-${new Date().toISOString().slice(0, 10)}.json`);
  fs.writeFileSync(arq, JSON.stringify(alvo.map(a => ({ ID: a.p.ID, Nome_Projeto: a.p.Nome_Projeto, Comissao_Perc: a.p.Comissao_Perc, Dados_JSON: a.p.Dados_JSON })), null, 2));
  console.log('Cópia dos valores antigos em', arq);

  for (const a of alvo) {
    const d = a.dados;
    if (num(d._baseline?.comissaoPerc) > LIMITE) d._baseline.comissaoPerc = CORRETA;
    if (num(d.comissaoPerc) > LIMITE) d.comissaoPerc = CORRETA;
    for (const h of (d._historicoBaselines || [])) if (num(h.comissaoPerc) > LIMITE) h.comissaoPerc = CORRETA;
    const novo = { Dados_JSON: JSON.stringify(d) };
    if (a.colunaErrada) novo.Comissao_Perc = CORRETA;
    await db.updateRowById('Planejamentos', 'ID', a.p.ID, novo);
    console.log('corrigido:', a.p.Nome_Projeto);
  }
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
