const express = require('express');
const { parseDinheiro } = require('../utils/dinheiro');
const { abaterRecebido } = require('../utils/receber');
const { planosDaCarteira, auditoriaDeSetor } = require('../utils/planosDaCarteira');
const { conciliarCarteira } = require('../utils/conciliacaoCarteira');
const { authMiddleware, authorize, PERFIS } = require('../middleware/auth');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');

const router = express.Router();
router.use(authMiddleware);
router.use(authorize(PERFIS.GERENCIAL));

const pBR = (v) => parseDinheiro(v);

// Normaliza qualquer formato de data para YYYY-MM (para agrupamento mensal)
// Suporta: YYYY-MM-DD, DD/MM/YYYY, MM/YYYY, YYYY-MM
function mesYM(dateStr) {
  if (!dateStr) return null;
  const s = String(dateStr).trim();
  if (/^\d{4}-\d{2}/.test(s)) return s.slice(0, 7);           // YYYY-MM-DD ou YYYY-MM
  if (/^\d{2}\/\d{2}\/\d{4}/.test(s)) return `${s.slice(6,10)}-${s.slice(3,5)}`; // DD/MM/YYYY
  if (/^\d{2}\/\d{4}/.test(s)) return `${s.slice(3,7)}-${s.slice(0,2)}`;         // MM/YYYY
  return null;
}

// Busca contas-receber do OPP (receitas liquidadas e pendentes)
//
// BUG CORRIGIDO: essa busca nunca excluía a lixeira do OPP, diferente de
// TODO outro lugar do sistema que lê /contas-receber ou /contas-pagar
// (medicoes.js, opp.js, e o helper listarComPaginacao de oppService.js
// sempre mandam &lixeira=Nao). Resultado: a gente contava registros
// jogados fora/substituídos no OPP junto com os de verdade — confirmado
// com diagnosticar-lixeira-contas-receber.js: SEM esse filtro, só 26% das
// contas liquidadas tinham centro de custo preenchido; FILTRANDO a
// lixeira, esse número sobe pra 97% (bate com o que o chef via direto no
// OPP: o campo "Centro de custos" vem preenchido na quase totalidade das
// contas de verdade). Isso explicava a maior parte dos projetos aparecendo
// com Recebido R$ 0 na tabela de Rentabilidade — a gente tava tentando
// casar lixo (contas excluídas, sem centro de custo) junto com as contas
// reais.
async function fetchOppReceitas() {
  try {
    const { oppRequest } = require('../services/oppService');
    let offset = 0, todos = [];
    while (true) {
      const r = await oppRequest('GET', `/contas-receber?limit=250&offset=${offset}&lixeira=Nao`);
      const lista = Array.isArray(r) ? r : (r?.data || []);
      if (lista.length === 0) break;
      todos.push(...lista);
      if (lista.length < 250) break;
      offset += 250;
    }
    return todos;
  } catch { return []; }
}

// Motor de O.S./NF da tela de Medições (medicoesService.js), reaproveitado
// aqui. O casamento só por centro de custo (recebidoOPPPorProjeto, mais
// abaixo) só achava recebimento pra 15 dos 61 projetos aprovados —
// confirmado com diagnosticar-formato-centro-custo.js: a maioria das contas
// a receber liquidadas no OPP nem é de projeto (é lançamento administrativo,
// tipo juros de banco), e a maioria dos projetos que TÊM centro de custo
// cadastrado não tem nenhuma conta liquidada com esse ID específico. O
// motor de Medições casa por valor da O.S./etapa do cronograma + NF, que já
// é comprovadamente mais abrangente (é o que a própria tela de Medições usa
// pra mostrar "Recebido"). Ver medicoesService.js pro motor completo.
const { calcularMedicoesComOPP } = require('../services/medicoesService');
const { totalPagoPorProjeto } = require('../utils/recebidoOPP');

router.get('/', async (req, res, next) => {
  try {
    const [planejamentos, projetosDaCarteira, medicoesTabela, oppReceitas, medicoesComOPP] = await Promise.all([
      db.readSheet('Planejamentos'),
      db.readSheet('Projetos_Contratos'),
      db.readSheet('Medicoes'),
      fetchOppReceitas(),
      calcularMedicoesComOPP(db, {}),
    ]);

    // Recebido por projeto, usando o motor de O.S./NF (igual a tela de
    // Medições) — soma o valorRecebidoOPP de toda linha (real ou prévia) de
    // cada projeto. Essa é a fonte PRIMÁRIA, bem mais abrangente que o
    // casamento só por centro de custo (recebidoOPPPorProjeto, calculado
    // mais abaixo), que fica só como reserva pro caso raro de um projeto não
    // aparecer em nenhuma linha do motor de Medições.
    const recebidoMedicoesPorProjeto = {};
    medicoesComOPP.forEach(m => {
      if (!m.ID_Projeto) return;
      recebidoMedicoesPorProjeto[m.ID_Projeto] = (recebidoMedicoesPorProjeto[m.ID_Projeto] || 0) + (m.valorRecebidoOPP || 0);
    });

    // Carteira aprovada = planos aprovados de projetos ativos, um por projeto (mesma regra da lista do Planejamento Financeiro; Beto, 06/12/2026).
    const aprovados = planosDaCarteira(planejamentos, projetosDaCarteira);

    // O OPP é a fonte do recebido (decisão do Beto, 05/12/2026): projeto com centro de custo confirmado usa o total PAGO dos títulos
    // do OPP (valor pago, não a soma das etapas do cronograma cobertas). Se o OPP não respondeu (lista vazia), mantém o cálculo antigo
    // em vez de mostrar zero como se nada tivesse sido pago.
    const pagoOPPPorProjeto = oppReceitas.length > 0 ? totalPagoPorProjeto(oppReceitas, planejamentos) : {};
    const recebidoDoProjeto = (id) => (pagoOPPPorProjeto[id] !== undefined ? pagoOPPPorProjeto[id] : (recebidoMedicoesPorProjeto[id] || recebidoOPPPorProjeto[id] || 0));

    // ── Medições reais da tabela indexadas por projeto ─────────────────────
    const medTabPorProjeto = {};
    medicoesTabela.forEach(m => {
      if (!medTabPorProjeto[m.ID_Projeto]) medTabPorProjeto[m.ID_Projeto] = [];
      medTabPorProjeto[m.ID_Projeto].push(m);
    });

    // ── Fonte unificada de medições (tabela tem prioridade; JSON como fallback) ──
    // Para cada projeto aprovado: usa medições da tabela se existirem, senão usa Dados_JSON
    const todasMedicoes = []; // { idProjeto, valor, dataPrevisao, dataRecebimento, statusFinanceiro }

    // 1. Medições reais da tabela, só dos projetos da carteira aprovada. O a receber, o atraso e o aging seguem a mesma
    //    regra do valor total e do recebido (Beto, 06/12/2026): projeto fora da carteira não entra em nenhum dos três.
    const idsDaCarteira = new Set(aprovados.map(p => p.ID_Projeto));
    medicoesTabela.forEach(m => {
      if (!idsDaCarteira.has(m.ID_Projeto)) return;
      todasMedicoes.push({
        idProjeto:       m.ID_Projeto,
        valor:           pBR(m.Valor),
        dataPrevisao:    m.Data_Previsao || '',
        dataRecebimento: m.Data_Recebimento || '',
        statusFinanceiro:m.Status_Financeiro || 'Pendente',
        fonte:           'tabela',
      });
    });

    // 2. Medições do Dados_JSON para projetos SEM medições na tabela
    const projetosComMedTabela = new Set(medicoesTabela.map(m => m.ID_Projeto));
    aprovados.forEach(plan => {
      if (projetosComMedTabela.has(plan.ID_Projeto)) return; // já tem na tabela
      let dados = {};
      try { dados = JSON.parse(plan.Dados_JSON || '{}'); } catch {}
      const d = dados._baseline || dados;
      const meds = d.medicoes || d.medicoesCronograma || [];
      meds.forEach(m => {
        todasMedicoes.push({
          idProjeto:       plan.ID_Projeto,
          // valorPlan é o campo real usado no cronograma (mesmo do Relatório de
          // Medições); valor/valorPlanejado ficam como reserva pra formatos antigos
          valor:           pBR(m.valorPlan || m.valor || m.valorPlanejado || 0),
          dataPrevisao:    m.dataPrevisao || m.dataPrevista || '',
          dataRecebimento: '',
          statusFinanceiro:'Pendente',
          fonte:           'json',
        });
      });
    });

    // ── Mapas de projeto: por idProjeto e por CC ─────────────────────────
    const setorPorProjeto = {};
    aprovados.forEach(p => { setorPorProjeto[p.ID_Projeto] = p.Setor || 'Outros'; });
    medicoesTabela.forEach(m => {
      if (!setorPorProjeto[m.ID_Projeto]) setorPorProjeto[m.ID_Projeto] = m.Setor || 'Outros';
    });

    // Vínculo confiável: ID_Centro_Custo_OPP, confirmado manualmente contra o
    // cadastro real de centro de custo do OPP (mesmo usado no Baseline x Real
    // e nas Medições). Prioridade sobre o casamento por texto.
    const infoPorCCId = {};
    aprovados.forEach(p => {
      if (p.ID_Centro_Custo_OPP) infoPorCCId[String(p.ID_Centro_Custo_OPP)] = { setor: p.Setor || 'Outros', idProjeto: p.ID_Projeto };
    });

    // mapa ccNome → { setor, idProjeto } — reserva, só pros projetos que ainda
    // não têm o vínculo confirmado acima
    const infoPorCC = {};
    aprovados.forEach(p => {
      if (!p.ID_Centro_Custo_OPP && p.Nr_Contrato_OS) infoPorCC[p.Nr_Contrato_OS.toLowerCase().trim()] = { setor: p.Setor || 'Outros', idProjeto: p.ID_Projeto };
    });
    function infoProjetoDeReceita(rec) {
      const ccIdNum = String(rec.id_centro_custos || '');
      if (ccIdNum && ccIdNum !== '0' && infoPorCCId[ccIdNum]) return infoPorCCId[ccIdNum];

      // Receita rateada por centro de custo (ex.: comissões divididas entre
      // projetos): o cabeçalho vem sem id/texto de centro de custo, e o
      // vínculo real está no array rec.centro_custo (uma linha por projeto).
      // Essa função só sabe devolver UM projeto, então quem chama trata o
      // caso rateado antes (ver recebidoOPPPorProjeto abaixo) — aqui só
      // evitamos quebrar com TypeError (.toLowerCase de um array) caso essa
      // função seja chamada direto com uma receita rateada.
      if (Array.isArray(rec.centro_custo) && rec.centro_custo.length > 0) return null;

      const cc = (rec.centro_custos_rec || rec.centro_custo || '').toLowerCase().trim();
      if (!cc) return null;
      if (infoPorCC[cc]) return infoPorCC[cc];
      for (const [k, v] of Object.entries(infoPorCC)) {
        if (cc.includes(k) || k.includes(cc)) return v;
      }
      return null;
    }

    // mapa idProjeto → totalRecebidoOPP (apenas liquidadas)
    const recebidoOPPPorProjeto = {};
    oppReceitas
      .filter(r => r.liquidado_rec === 'Sim')
      .forEach(r => {
        // Receita rateada: soma cada fatia no projeto dela, igual já fazemos
        // pras despesas rateadas (opp.js / planejamento.js) — bug relatado
        // pelo Beto/chefe em 14/10 (confirmado com a ordem 637 do OPP). Usa
        // só o vínculo confiável por id (infoPorCCId), já que o nome de cada
        // linha costuma ser o texto completo do centro de custo, não o nome
        // "solto" do projeto.
        if (Array.isArray(r.centro_custo) && r.centro_custo.length > 0) {
          for (const linha of r.centro_custo) {
            const idLinha = String(linha.id_centro_custos || '');
            const info = (idLinha && idLinha !== '0') ? infoPorCCId[idLinha] : null;
            if (!info) continue;
            recebidoOPPPorProjeto[info.idProjeto] = (recebidoOPPPorProjeto[info.idProjeto] || 0) + parseFloat(linha.valor || 0);
          }
          return;
        }
        const info = infoProjetoDeReceita(r);
        if (!info) return;
        recebidoOPPPorProjeto[info.idProjeto] = (recebidoOPPPorProjeto[info.idProjeto] || 0) + parseFloat(r.valor_rec || 0);
      });

    // A receber e em atraso com o OPP como dono do realizado (decisao do Beto, 24/11/2026).
    // O planejamento do Par segue dono da PREVISAO (valor e data de cada medicao); o que o OPP ja
    // recebeu de cada projeto abate as medicoes dele, das mais antigas para as mais novas. Antes a
    // soma de todas as medicoes planejadas valia como "a receber", mesmo as ja recebidas, porque a
    // situacao das medicoes vindas do JSON do baseline era sempre "Pendente". Ver utils/receber.js.
    const recebidoParaAbater = {};
    todasMedicoes.forEach(m => {
      const id = m.idProjeto;
      if (id !== undefined && recebidoParaAbater[id] === undefined) {
        recebidoParaAbater[id] = recebidoDoProjeto(id);
      }
    });
    const abatimento = abaterRecebido(todasMedicoes, recebidoParaAbater);

    function setorDaReceita(rec) {
      const info = infoProjetoDeReceita(rec);
      return info ? info.setor : 'Outros';
    }

    // ── Receita mensal — mês atual + próximos 12 meses (passado acumulado) ─
    const hoje = new Date();
    const mesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
    // Janela completa: 12 passados + atual + 6 futuros (para calcular acumulado)
    const todosOsMeses = [];
    for (let i = 12; i >= 0; i--) {
      const d = new Date(hoje.getFullYear(), hoje.getMonth() - i, 1);
      todosOsMeses.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    for (let i = 1; i <= 6; i++) {
      const d = new Date(hoje.getFullYear(), hoje.getMonth() + i, 1);
      todosOsMeses.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
    }
    // Janela de exibição: apenas mês atual + 6 futuros
    const meses = todosOsMeses.filter(m => m >= mesAtual);

    const recebidoPorMes    = Object.fromEntries(todosOsMeses.map(m => [m, 0]));
    const aReceberPorMesMap = Object.fromEntries(todosOsMeses.map(m => [m, 0]));
    const aPagePorMesMap    = Object.fromEntries(todosOsMeses.map(m => [m, 0]));

    // Mapa idProjeto → custos absolutos do planejamento
    const custosPorProjeto = {};
    aprovados.forEach(plan => {
      let dados = {};
      try { dados = JSON.parse(plan.Dados_JSON || '{}'); } catch {}
      const d = dados._baseline || dados;
      const V   = pBR(d.valorContrato || plan.Valor_Contrato);
      const imp = Math.max(pBR(d.impostosPerc) || 16.33, 16.33);
      const ta  = Math.max(pBR(d.taxaAdmPerc)  || 12, 5);
      const co  = 7.5;
      const deducoes = V * (imp + ta + co) / 100;
      const terc  = (d.terceirizados  || []).reduce((s, t) => s + pBR(t.custo),  0);
      const desp  = (d.despesas       || []).reduce((s, x) => s + pBR(x.valor),  0);
      const despInt = (d.despesasInternas || []).reduce((s, x) => s + pBR(x.custo), 0);
      custosPorProjeto[plan.ID_Projeto] = {
        V,
        totalCusto: deducoes + terc + desp + despInt,
      };
    });

    // Recebidos = receitas liquidadas no OPP agrupadas por data de competência/vencimento
    oppReceitas
      .filter(r => r.liquidado_rec === 'Sim')
      .forEach(r => {
        const dataRef = r.data_competencia_rec || r.data_vencimento_rec;
        const mes = mesYM(dataRef);
        const valor = parseFloat(r.valor_rec || 0);
        if (mes && recebidoPorMes[mes] !== undefined) recebidoPorMes[mes] += valor;
      });

    // A Receber = medições pendentes agrupadas por Data_Previsao
    // A Pagar   = proporção do custo total do projeto (deduções + terc + equipe + despesas)
    //             distribuída pela participação de cada medição no valor total do contrato
    todasMedicoes.forEach(m => {
      if (m.statusFinanceiro === 'Recebido' || !m.dataPrevisao) return;
      const mes = mesYM(m.dataPrevisao);
      if (!mes || aReceberPorMesMap[mes] === undefined) return;
      aReceberPorMesMap[mes] += m.valor;
      const proj = custosPorProjeto[m.idProjeto];
      if (proj && proj.V > 0) {
        // proporção desta medição no contrato × custo total planejado
        aPagePorMesMap[mes] += (m.valor / proj.V) * proj.totalCusto;
      } else {
        aPagePorMesMap[mes] += m.valor * 0.355; // fallback ~35.5%
      }
    });

    // Acumula tudo antes do mês atual no primeiro ponto (mês atual)
    const mesesPassados = todosOsMeses.filter(m => m < mesAtual);
    const acumRecebido  = mesesPassados.reduce((s, m) => s + recebidoPorMes[m], 0);
    const acumAReceber  = mesesPassados.reduce((s, m) => s + aReceberPorMesMap[m], 0);
    const acumAPagar    = mesesPassados.reduce((s, m) => s + aPagePorMesMap[m], 0);

    const receitaMensal = meses.map((mes, idx) => ({
      mes,
      recebido:  Math.round(recebidoPorMes[mes] + (idx === 0 ? acumRecebido : 0)),
      aReceber:  Math.round(aReceberPorMesMap[mes] + (idx === 0 ? acumAReceber : 0)),
      aPagar:    Math.round(aPagePorMesMap[mes] + (idx === 0 ? acumAPagar : 0)),
      isFuture:  mes > mesAtual,
    }));

    // ── Fluxo de caixa: próximos 6 meses ─────────────────────────────────
    const d6m = new Date(hoje.getFullYear(), hoje.getMonth() + 6, hoje.getDate());
    const fluxo90 = {};
    todasMedicoes
      .filter(m => m.statusFinanceiro !== 'Recebido' && m.dataPrevisao)
      .forEach(m => {
        const dt = new Date(m.dataPrevisao);
        if (dt >= hoje && dt <= d6m) {
          const mes = mesYM(m.dataPrevisao);
          const setor = setorPorProjeto[m.idProjeto] || 'Outros';
          if (!fluxo90[mes]) fluxo90[mes] = { mes, valor: 0, qtd: 0, porSetor: {} };
          fluxo90[mes].valor += m.valor;
          fluxo90[mes].qtd++;
          fluxo90[mes].porSetor[setor] = (fluxo90[mes].porSetor[setor] || 0) + m.valor;
        }
      });
    const fluxoCaixa90 = Object.values(fluxo90)
      .sort((a, b) => a.mes.localeCompare(b.mes))
      .map(f => ({
        ...f,
        valor: Math.round(f.valor),
        porSetor: Object.fromEntries(Object.entries(f.porSetor).map(([k,v]) => [k, Math.round(v)])),
      }));

    // ── Aging de recebíveis (só medições vencidas não recebidas) ──────────
    const aging = { ate30: 0, de31a60: 0, de61a90: 0, acima90: 0, total: 0 };
    todasMedicoes
      .filter(m => m.statusFinanceiro !== 'Recebido' && m.dataPrevisao && new Date(m.dataPrevisao) < hoje)
      .forEach(m => {
        const diff = Math.floor((hoje - new Date(m.dataPrevisao)) / 86400000);
        aging.total += m.valor;
        if (diff <= 30)      aging.ate30   += m.valor;
        else if (diff <= 60) aging.de31a60 += m.valor;
        else if (diff <= 90) aging.de61a90 += m.valor;
        else                 aging.acima90 += m.valor;
      });
    Object.keys(aging).forEach(k => { aging[k] = Math.round(aging[k]); });

    // ── KPIs ──────────────────────────────────────────────────────────────
    // Valor de cada projeto como na lista do Planejamento Financeiro: o do plano; se o plano estiver zerado, o do projeto.
    const projetoPorId = new Map(projetosDaCarteira.map((p) => [p.ID_Projeto, p]));
    const totalCarteira  = aprovados.reduce((s, p) => s + (pBR(p.Valor_Contrato) > 0 ? pBR(p.Valor_Contrato) : pBR((projetoPorId.get(p.ID_Projeto) || {}).Valor_Global)), 0);
    // Soma o mesmo valor (motor de Medições, com reserva por centro de
    // custo) usado na coluna "Recebido" da tabela de Rentabilidade abaixo —
    // garante que esse card do topo e a tabela sempre batem.
    const totalRecebido  = aprovados.reduce((s, p) => s + recebidoDoProjeto(p.ID_Projeto), 0);
    const totalAReceber  = todasMedicoes.filter(m => m.statusFinanceiro !== 'Recebido').reduce((s, m) => s + m.valor, 0);
    const totalAtrasado  = aging.total;

    // ── Rentabilidade por projeto ──────────────────────────────────────────
    const rentabilidade = aprovados.map(plan => {
      let dados = {};
      try { dados = JSON.parse(plan.Dados_JSON || '{}'); } catch {}
      const d = dados._baseline || dados;
      const V  = pBR(d.valorContrato || plan.Valor_Contrato);
      const ip = Math.max(pBR(d.impostosPerc) || 16.33, 16.33);
      const ta = Math.max(pBR(d.taxaAdmPerc)  || 12, 5);
      const co = 7.5;
      const recLiq       = V * (1 - (ip + ta + co) / 100);
      const totalTercs   = (d.terceirizados   || []).reduce((s, t) => s + pBR(t.custo), 0);
      const totalEq      = (d.equipe          || []).reduce((s, e) => s + pBR(e.horas) * (pBR(e.mediaHora) || 36.4), 0);
      const totalDesp    = (d.despesas        || []).reduce((s, x) => s + pBR(x.valor), 0);
      const totalDespInt = (d.despesasInternas|| []).reduce((s, x) => s + pBR(x.custo), 0);
      const lucro   = recLiq - totalTercs - totalEq - totalDesp - totalDespInt;
      const margem  = V > 0 ? (lucro / V) * 100 : 0;
      // Histórico: 1) isso filtrava medicoesTabela por Status_Financeiro
      // === 'Recebido' gravado na própria linha — mas esse campo é só
      // calculado na hora (nunca salvo de volta), então vinha sempre R$ 0.
      // 2) Depois passou a usar recebidoOPPPorProjeto (casamento só por
      // centro de custo do OPP) — melhorou, mas esse vínculo só cobria 15
      // dos 61 projetos aprovados (a maioria das contas liquidadas no OPP
      // nem é de projeto, e a maioria dos projetos com centro de custo
      // cadastrado não tem nenhuma conta liquidada com esse ID específico —
      // confirmado com diagnosticar-formato-centro-custo.js). Agora usa o
      // motor de O.S./NF da tela de Medições (recebidoMedicoesPorProjeto,
      // calculado no topo do arquivo), que casa por valor da O.S./etapa do
      // cronograma + NF — a mesma lógica que já prova funcionar bem na tela
      // de Medições — com o casamento por centro de custo só como reserva.
      const recebido = recebidoDoProjeto(plan.ID_Projeto);

      return {
        id: plan.ID_Projeto,
        nome: plan.Nome_Projeto,
        setor: plan.Setor,
        valorContrato: Math.round(V),
        lucroEstimado: Math.round(lucro),
        margemPerc: parseFloat(margem.toFixed(1)),
        recebido: Math.round(recebido),
        percRecebido: V > 0 ? parseFloat((recebido / V * 100).toFixed(1)) : 0,
      };
    }).sort((a, b) => b.valorContrato - a.valorContrato);

    // ── Recebido/aReceber/atrasado por setor ──────────────────────────────
    const recebidoPorSetor = {};
    rentabilidade.forEach(r => {
      const s = r.setor || 'Outros';
      recebidoPorSetor[s] = (recebidoPorSetor[s] || 0) + r.recebido;
    });
    const aReceberPorSetor = {};
    const atrasadoPorSetor = {};
    todasMedicoes.forEach(m => {
      const s = setorPorProjeto[m.idProjeto] || 'Outros';
      if (m.statusFinanceiro !== 'Recebido') {
        aReceberPorSetor[s] = (aReceberPorSetor[s] || 0) + m.valor;
        if (m.dataPrevisao && new Date(m.dataPrevisao) < hoje) {
          atrasadoPorSetor[s] = (atrasadoPorSetor[s] || 0) + m.valor;
        }
      }
    });

    // ── Rentabilidade por setor ────────────────────────────────────────────
    const porSetor = {};
    rentabilidade.forEach(r => {
      const s = r.setor || 'Outros';
      if (!porSetor[s]) porSetor[s] = { setor: s, qtd: 0, carteira: 0, lucro: 0 };
      porSetor[s].qtd++;
      porSetor[s].carteira += r.valorContrato;
      porSetor[s].lucro    += r.lucroEstimado;
    });
    const setores = Object.values(porSetor).map(s => ({
      ...s,
      carteira:    Math.round(s.carteira),
      lucro:       Math.round(s.lucro),
      margemMedia: s.carteira > 0 ? parseFloat((s.lucro / s.carteira * 100).toFixed(1)) : 0,
      totalRecebido:  Math.round(recebidoPorSetor[s.setor] || 0),
      totalAReceber:  Math.round(aReceberPorSetor[s.setor] || 0),
      totalAtrasado:  Math.round(atrasadoPorSetor[s.setor] || 0),
    }));

    res.json({
      kpis: {
        totalCarteira:  Math.round(totalCarteira),
        totalRecebido:  Math.round(totalRecebido),
        totalAReceber:  Math.round(totalAReceber),
        aReceberPrevisto: Math.round(abatimento.previsto), // soma das medicoes planejadas ainda nao recebidas, antes de abater o OPP
        abatidoPeloOPP:   Math.round(abatimento.abatido),  // quanto do previsto o OPP ja recebeu
        totalAtrasado:  Math.round(totalAtrasado),
        saldoCarteira:  Math.round(totalCarteira) - Math.round(totalRecebido), // carteira aprovada menos o recebido dos mesmos projetos
        qtdAprovados:   aprovados.length,
      },
      auditoriaSetor: auditoriaDeSetor(planejamentos, projetosDaCarteira), // setor da sigla do nome x setor gravado no projeto e no plano
      conciliacao: oppReceitas.length > 0 ? (() => { try { const c = conciliarCarteira({ planos: aprovados, projetos: projetosDaCarteira, receitas: oppReceitas, hoje: new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10) }); return { naoBatem: c.naoBatem, projetos: c.totais.projetos, faltaLancar: c.totais.faltaLancar, excesso: c.totais.excesso, semConferencia: c.totais.semConferencia, fecha: c.totais.fecha }; } catch { return null; } })() : null, // resumo; o detalhe está em /conciliacao-carteira
      idsDaCarteira: [...idsDaCarteira], // projetos que entram em todos os cartões (carteira, recebido, a receber, atraso)
      receitaMensal,
      fluxoCaixa90,
      aging,
      rentabilidade, // toda a carteira aprovada (antes cortava nos 30 maiores contratos e a tabela dizia 30 projetos; Beto, 06/12/2026)
      setores,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
