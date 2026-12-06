/**
 * Planos que formam a "carteira aprovada" (decisão do Beto, 06/12/2026): só projeto ATIVO (fora Concluído e Arquivado) e um plano por
 * projeto, com a mesma regra da lista do Planejamento Financeiro (o plano do projeto é o primeiro da tabela; conta se estiver Aprovado).
 * Antes os painéis contavam todo plano com status Aprovado (74) e a lista contava projetos ativos (63): os números não batiam.
 */
const ENCERRADO = new Set(['Concluído', 'Arquivado']);
/** Mesmo recorte de GET /projetos: só projeto ARQ-, INF- ou SAN- (e a exceção do Centro Especializado de Reabilitação). */
const ehProjetoDaLista = (p) => { const nome = String((p && p.Nome) || ''); return /^(ARQ|INF|SAN)-/i.test(nome) || /CENTRO ESPECIALIZADO DE REABILITA/i.test(nome); };
function planosDaCarteira(planejamentos, projetos) {
  const vistos = new Set();
  const planos = [];
  for (const p of projetos || []) {
    if (!p || !p.ID_Projeto || vistos.has(p.ID_Projeto)) continue;
    vistos.add(p.ID_Projeto);
    if (!ehProjetoDaLista(p)) continue;
    if (ENCERRADO.has(String(p.Status || '').trim())) continue;
    const plano = (planejamentos || []).find((pl) => pl.ID_Projeto === p.ID_Projeto);
    if (plano && plano.Status === 'Aprovado') planos.push(plano);
  }
  return planos;
}

const SETOR_DA_SIGLA = { ARQ: 'Arquitetura', INF: 'Infraestrutura', SAN: 'Saneamento' };
const semAcento = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
/** Setor pela sigla do começo do nome do projeto (regra do Par desde o início: todo projeto do ClickUp começa com ARQ-, INF- ou SAN-). '' se não tiver sigla. */
function setorPeloNome(nome) { const m = /^(ARQ|INF|SAN)-/i.exec(String(nome || '').trim()); return m ? SETOR_DA_SIGLA[m[1].toUpperCase()] : ''; }
/**
 * Auditoria de setor (pedido do Beto, 06/12/2026): para cada projeto ativo da lista, compara o setor da sigla do nome com o setor gravado
 * no projeto e no plano. Só lê; devolve as divergências, para alguém corrigir na origem. A lista filtra pela sigla e o painel pelo plano:
 * onde os dois diferem, os números por setor não batem.
 */
function auditoriaDeSetor(planejamentos, projetos) {
  const vistos = new Set();
  const divergencias = [];
  let conferidos = 0;
  for (const p of projetos || []) {
    if (!p || !p.ID_Projeto || vistos.has(p.ID_Projeto)) continue;
    vistos.add(p.ID_Projeto);
    if (!ehProjetoDaLista(p)) continue;
    if (ENCERRADO.has(String(p.Status || '').trim())) continue;
    conferidos += 1;
    const plano = (planejamentos || []).find((pl) => pl.ID_Projeto === p.ID_Projeto);
    const peloNome = setorPeloNome(p.Nome);
    const motivos = [];
    if (!peloNome) motivos.push('nome sem sigla de setor');
    if (peloNome && semAcento(p.Setor) !== semAcento(peloNome)) motivos.push(p.Setor ? 'setor do projeto diferente da sigla' : 'projeto sem setor gravado');
    if (plano && peloNome && semAcento(plano.Setor) !== semAcento(peloNome)) motivos.push(plano.Setor ? 'setor do plano diferente da sigla' : 'plano sem setor gravado');
    if (plano && !peloNome && semAcento(plano.Setor) !== semAcento(p.Setor)) motivos.push('setor do plano diferente do setor do projeto');
    if (motivos.length) divergencias.push({ idProjeto: p.ID_Projeto, nome: p.Nome || '', setorPeloNome: peloNome, setorDoProjeto: p.Setor || '', setorDoPlano: plano ? (plano.Setor || '') : null, planoAprovado: !!(plano && plano.Status === 'Aprovado'), motivos });
  }
  return { conferidos, divergencias };
}
module.exports = { planosDaCarteira, setorPeloNome, auditoriaDeSetor, ehProjetoDaLista };
