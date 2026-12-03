/**
 * Alertas do físico x financeiro (regras do Beto, 02/12/2026). Só avisa, não trava nada:
 *  - projeto com plano aprovado a partir de 02/12/2026 cujas medições não batem com as tarefas de Medição do ClickUp
 *    (tarefa nova ou excluída) gera o alerta FISICO_FINANCEIRO_INCONSISTENTE para PO e Coordenador;
 *  - o dia em que a inconsistência apareceu fica na tabela Configuracoes (chave FISICO_INCONSISTENTE_DESDE|<projeto>);
 *  - passados 3 dias úteis sem resolver, sobe o alerta FISICO_FINANCEIRO_VENCIDO para a Diretoria;
 *  - quando o financeiro volta a bater (ou o plano deixa de valer), os alertas se resolvem sozinhos.
 * Projeto de plano anterior à linha de corte nunca entra aqui: é material de auditoria (ver fisicoFinanceiroService).
 */
const F = require('../utils/fisicoFinanceiro');
const { verificarMedicoesDoProjeto } = require('./fisicoFinanceiroService');

const T_INCONSISTENTE = 'FISICO_FINANCEIRO_INCONSISTENTE';
const T_VENCIDO = 'FISICO_FINANCEIRO_VENCIDO';
const chaveDesde = (idProjeto) => `FISICO_INCONSISTENTE_DESDE|${idProjeto}`;

/** Dia de hoje em Brasília (AAAA-MM-DD), para o prazo em dias úteis não virar às 21h. */
const hojeEmBrasilia = (agora = new Date()) => new Date(agora.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10);
const dataBR = (iso) => String(iso).split('-').reverse().join('/');

const lista = (itens, nome) => itens.slice(0, 5).map((i) => `"${nome(i)}"`).join(', ') + (itens.length > 5 ? ` e mais ${itens.length - 5}` : '');

function textoDaInconsistencia(proj, r) {
  const partes = [];
  if (r.novas.length) partes.push(`tarefa(s) de medição nova(s) no ClickUp sem medição no financeiro: ${lista(r.novas, (t) => t.nome)}`);
  if (r.excluidas.length) partes.push(`medição(ões) no financeiro sem tarefa de medição no ClickUp: ${lista(r.excluidas, (l) => l.nome || l.id)}`);
  return `Projeto "${proj.Nome || proj.ID_Projeto}": o financeiro não bate com o planejamento físico. ${partes.join('; ')}. O PO tem até 3 dias úteis para replanejar.`;
}

/**
 * @param {{ db: object, lerTarefas: Function, projects: object[], activeIndex: object, hoje?: string }} p
 * activeIndex: alertas ativos por `${tipo}|${idProjeto}` (o mesmo índice do checkAllAlerts).
 * Devolve { toCreate, toResolveIds } no formato do checkAllAlerts; grava só a marca de detecção em Configuracoes.
 */
async function alertasFisicoFinanceiro({ db, lerTarefas, projects, activeIndex, hoje = hojeEmBrasilia() }) {
  const toCreate = []; const toResolveIds = new Set();
  // Cada tabela é lida uma vez só por rodada (e não uma vez por projeto).
  const memo = {};
  const dbLeitura = { readSheet: async (n) => { if (!memo[n]) memo[n] = await db.readSheet(n); return memo[n]; } };
  const config = await db.readSheet('Configuracoes');
  const desde = new Map(config.filter((c) => String(c.Chave).startsWith('FISICO_INCONSISTENTE_DESDE|')).map((c) => [c.Chave, c]));

  for (const proj of projects) {
    if (!proj.ID_ClickUp) continue;
    const id = proj.ID_Projeto;
    const ativoI = activeIndex[`${T_INCONSISTENTE}|${id}`]; const ativoV = activeIndex[`${T_VENCIDO}|${id}`];
    const marca = desde.get(chaveDesde(id));
    let r;
    try { r = await verificarMedicoesDoProjeto({ db: dbLeitura, lerTarefas, idProjeto: id, soSeRegraVale: true }); } catch (e) { console.error(`[Alertas] Físico x financeiro de ${id}:`, e.message); continue; }
    if (!r.encontrado) continue;

    if (!r.alertar) {
      // Voltou a bater (ou o plano não vale mais): resolve o que estiver aberto e apaga a marca de detecção.
      if (ativoI) toResolveIds.add(ativoI.ID);
      if (ativoV) toResolveIds.add(ativoV.ID);
      if (marca && marca.Valor) await db.updateRowById('Configuracoes', 'Chave', marca.Chave, { ...marca, Valor: '' });
      continue;
    }

    let detectadaEm = marca && marca.Valor ? String(marca.Valor).slice(0, 10) : '';
    if (!detectadaEm) {
      detectadaEm = hoje;
      const linha = { Chave: chaveDesde(id), Valor: hoje, Descricao: 'Dia em que o financeiro deixou de bater com o físico (medições). Prazo de 3 dias úteis para o PO.' };
      if (marca) await db.updateRowById('Configuracoes', 'Chave', marca.Chave, linha); else await db.insertRow('Configuracoes', linha);
    }
    if (!ativoI) toCreate.push({ tipo: T_INCONSISTENTE, idProjeto: id, mensagem: textoDaInconsistencia(proj, r), nivel: 'warning', setorDestino: ['PO', 'Coordenador'] });
    const prazo = F.prazoDoReplanejamento(detectadaEm, hoje);
    if (prazo.avisaDiretoria && !ativoV) {
      toCreate.push({
        tipo: T_VENCIDO, idProjeto: id, nivel: 'error', setorDestino: ['Diretoria'],
        mensagem: `Projeto "${proj.Nome || id}": o financeiro segue sem bater com o planejamento físico desde ${dataBR(detectadaEm)}, e o prazo de 3 dias úteis do PO terminou em ${dataBR(prazo.limite)}.`,
      });
    }
  }
  return { toCreate, toResolveIds };
}

module.exports = { T_INCONSISTENTE, T_VENCIDO, chaveDesde, hojeEmBrasilia, textoDaInconsistencia, alertasFisicoFinanceiro };
