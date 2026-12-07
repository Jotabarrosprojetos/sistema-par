const express = require('express')
const { parseDinheiro } = require('../utils/dinheiro');
const { montarRecebimentos } = require('../utils/previstoRecebido');
const { authMiddleware, authorize, PERFIS } = require('../middleware/auth')
const { filtrarPorSetor } = require('../utils/setorDoPO')
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService')

const router = express.Router()
router.use(authMiddleware)
router.use(authorize(PERFIS.LEITURA_FINANCEIRA)) // PO ainda precisa: baseline e exportação do plano dentro do planejamento; filtro por setor na fatia 3

// Detecta formato americano (1234.56) vs BR (1.234,56 ou 1.234.567)
const pBR = (v) => {
  return parseDinheiro(v);
}

const OPP_CACHE_TTL_MS = 90 * 1000;
let oppBatchCache = null; // { dados, expiraEm }

async function fetchOppBatch() {
  const agora = Date.now();
  if (oppBatchCache && oppBatchCache.expiraEm > agora) return oppBatchCache.dados;
  const dados = await fetchOppBatchSemCache();
  // Falha de leitura não vai para o cache: senão o zero ficaria valendo por 90 segundos.
  if (!dados.indisponivel) oppBatchCache = { dados, expiraEm: agora + OPP_CACHE_TTL_MS };
  return dados;
}

// Valores do OPP chegam em dois formatos: "201199.69" (valor_rec) e "201199,69" (valor_pago, valor_baixa).
function numOpp(v) {
  if (v === null || v === undefined || v === '') return 0
  const t = String(v).trim()
  // Com vírgula é BR; ponto seguido de exatamente 3 dígitos é milhar ("1.500"); o resto é decimal EN ("1500.5").
  if (t.includes(',') || /\.\d{3}$/.test(t)) return parseDinheiro(t)
  return parseFloat(t) || 0
}

async function fetchOppBatchSemCache() {
  try {
    const { oppRequest } = require('../services/oppService')
    const todosCC = await oppRequest('GET', '/centros-custo?limit=500')
    const listaCC = Array.isArray(todosCC) ? todosCC : (todosCC?.data || [])

    // contas-pagar (despesas) e contas-receber em paralelo
    // leitura única com cache de 15 min (services/oppLeitura.js); falha sem nenhum dado antigo sobe e cai no catch
    const oppLeitura = require('../services/oppLeitura')
    const [despesas, receitas] = await Promise.all([oppLeitura.despesas(), oppLeitura.receitas()])

    // Mapa ccId → { total, totalPago } (despesas por CC id)
    const porCC = {}
    for (const d of despesas) {
      if (d.lixeira === 'Sim') continue
      if ((d.situacao || '').toLowerCase().includes('estornada')) continue
      const ccId = String(d.id_centro_custos || '')
      if (!ccId) continue
      if (!porCC[ccId]) porCC[ccId] = { total: 0, totalPago: 0 }
      porCC[ccId].total     += parseFloat(d.valor_pag  || 0)
      porCC[ccId].totalPago += parseFloat(d.valor_pago || 0)
    }

    // Agrupa receitas por id_centro_custos — fonte principal e confiável
    // (confirmado: vem preenchido em ~97% dos lançamentos; só falta em casos
    // residuais como fatura de cartão, lançamento de banco etc. O comentário
    // antigo dizia que esse campo vinha sempre nulo — não é mais verdade, ou
    // nunca foi pra Contas a Receber; só é nulo mesmo pra alguns lançamentos
    // avulsos.)
    const recebidoPorCC = {}  // ccId → total liquidado
    const titulosPorCC = {}   // ccId → títulos a receber (para o Previsto × recebido)
    const pendentePorCC = {}  // ccId → total pendente

    // Agrupa também por número de OS (extraído de observacoes_rec) — usado só
    // como reserva pros projetos que ainda não têm ID_Centro_Custo_OPP
    // confirmado no Par. Captura "OS nro. 79" (formato ativo) e "ordem de
    // serviço nº 1791" (formato legado)
    const osRegex = /(?:OS\s+nro?\.\s*|ordem de servi[cç]o\s*n[º°]?\s*)(\d+)/i
    const recebidoPorOS  = {}  // osNum → total liquidado
    const pendentesPorOS = {}  // osNum → total pendente

    for (const r of receitas) {
      if (r.lixeira === 'Sim') continue
      if (/estornad|cancelad/i.test(String(r.situacao || ''))) continue // estornado ou cancelado não é receita (mesma regra de utils/recebidoOPP.js)
      const v = parseFloat(r.valor_rec || 0)
      const liquidado = r.liquidado_rec === 'Sim'

      const ccId = String(r.id_centro_custos || '')
      if (ccId && ccId !== '0') {
        if (!titulosPorCC[ccId]) titulosPorCC[ccId] = []
        titulosPorCC[ccId].push({
          id: String(r.id_conta_rec || ''), valor: v, vencimento: r.vencimento_rec || '',
          descricao: r.observacoes_rec || r.nome_conta || '', liquidado,
          dataPagamento: liquidado ? (r.data_pagamento || '') : '',
          valorPago: liquidado ? (numOpp(r.valor_pago) || numOpp(r.valor_baixa) || v) : 0,
        })
        if (liquidado) recebidoPorCC[ccId] = (recebidoPorCC[ccId] || 0) + v
        else           pendentePorCC[ccId] = (pendentePorCC[ccId] || 0) + v
      }

      const obs = r.observacoes_rec || ''
      const match = obs.match(osRegex)
      if (!match) continue
      const osNum = match[1]
      if (liquidado) {
        recebidoPorOS[osNum]  = (recebidoPorOS[osNum]  || 0) + v
      } else {
        pendentesPorOS[osNum] = (pendentesPorOS[osNum] || 0) + v
      }
    }

    return { listaCC, porCC, recebidoPorOS, pendentesPorOS, recebidoPorCC, pendentePorCC, titulosPorCC }
  } catch (e) {
    console.error('[Baseline x Real] Falha ao ler o OPP:', e.message)
    return { indisponivel: true, listaCC: [], porCC: {}, recebidoPorOS: {}, pendentesPorOS: {}, recebidoPorCC: {}, pendentePorCC: {}, titulosPorCC: {} }
  }
}

router.get('/', async (req, res, next) => {
  try {
    const [planejamentos, medicoes, logHoras, oppData, projetosCadastro] = await Promise.all([
      db.readSheet('Planejamentos'),
      db.readSheet('Medicoes'),
      db.readSheet('Log_Horas'),
      fetchOppBatch(),
      db.readSheet('Projetos_Contratos'),
    ])
    // O setor vale o do projeto cadastrado (o gravado no plano vem do formulário e pode estar vazio ou errado)
    const setorDoProjeto = {}
    const statusDoProjeto = {}
    projetosCadastro.forEach(pr => { setorDoProjeto[pr.ID_Projeto] = pr.Setor; statusDoProjeto[pr.ID_Projeto] = pr.Status })

    // Projeto arquivado (como os duplicados de 06/12, SAN-28 Urandi e o Túnel) não entra: o plano antigo continua "Aprovado", mas o projeto saiu da carteira.
    const aprovados = planejamentos.filter(p => p.Status === 'Aprovado' && statusDoProjeto[p.ID_Projeto] !== 'Arquivado')

    const medPorProjeto = {}
    medicoes.forEach(m => {
      if (!medPorProjeto[m.ID_Projeto]) medPorProjeto[m.ID_Projeto] = []
      medPorProjeto[m.ID_Projeto].push(m)
    })

    const horasPorProjeto = {}
    logHoras.forEach(h => {
      const id = h.ID_Projeto
      if (!id) return
      if (!horasPorProjeto[id]) horasPorProjeto[id] = 0
      horasPorProjeto[id] += parseFloat(h.Horas_Logadas || h.Horas || h.horas || 0)
    })

    const { listaCC, porCC, recebidoPorOS, pendentesPorOS, recebidoPorCC, pendentePorCC, titulosPorCC = {} } = oppData

    function findCC(nome) {
      if (!nome) return null
      const norm = nome.toLowerCase().trim()
      return listaCC.find(c => {
        const desc = (c.desc_centro_custos || '').toLowerCase().trim()
        return desc === norm || desc.includes(norm) || norm.includes(desc)
      }) || null
    }

    const projetos = aprovados.map(plan => {
      let dados = {}
      try { dados = JSON.parse(plan.Dados_JSON || '{}') } catch {}
      const d = dados._baseline || dados

      const V  = pBR(d.valorContrato  || plan.Valor_Contrato)
      // Imposto: vale o percentual do plano, com mínimo de 16,33% (decisão de 30/11); vazio usa o mínimo.
      const ip = Math.max(pBR(d.impostosPerc) || 16.33, 16.33)
      const ta = Math.max(pBR(d.taxaAdmPerc)  || 12, 5)
      // Comissão é fixa em 7,5% (3 diretores a 2%, PO 1%, líder técnico 0,5%); o valor gravado no plano não manda.
      const co = 7.5
      const recLiq       = V * (1 - (ip + ta + co) / 100)
      const totalTercs   = (d.terceirizados    || []).reduce((s, t) => s + pBR(t.custo), 0)
      const totalEq      = (d.equipe           || []).reduce((s, e) => s + pBR(e.horas) * (pBR(e.mediaHora) || 36.4), 0)
      const totalDesp    = (d.despesas         || []).reduce((s, x) => s + pBR(x.valor), 0)
      const totalDespInt = (d.despesasInternas || []).reduce((s, x) => s + pBR(x.custo), 0)
      const totalCustos  = totalTercs + totalEq + totalDesp + totalDespInt
      const lucroPlan    = recLiq - totalCustos
      const margemPlan   = V > 0 ? lucroPlan / V * 100 : 0

      // Centro de custo do projeto: prioriza o vínculo confirmado
      // (ID_Centro_Custo_OPP, conferido manualmente contra o cadastro real do
      // OPP), cai pro casamento por texto (Nr_Contrato_OS) só pros projetos
      // que ainda não têm esse vínculo revisado.
      const ccIdConfirmado = plan.ID_Centro_Custo_OPP ? String(plan.ID_Centro_Custo_OPP) : null
      const ccFuzzy = ccIdConfirmado ? null : findCC(plan.Nr_Contrato_OS || '')
      const ccId = ccIdConfirmado || (ccFuzzy ? String(ccFuzzy.id_centro_custos) : null)

      // Custo real — OPP (despesas pagas)
      const oppCC = ccId ? (porCC[ccId] || { total: 0, totalPago: 0 }) : { total: 0, totalPago: 0 }
      const custoRealOPP = oppCC.totalPago

      // Custo real — equipe (horas rastreadas * média/hora)
      const mediaHora = (d.equipe || []).length > 0
        ? (d.equipe || []).reduce((s, e) => s + (pBR(e.mediaHora) || 36.4), 0) / (d.equipe || []).length
        : 36.4
      const horasRastreadas = horasPorProjeto[plan.ID_Projeto] || 0
      const horasPlan = (d.equipe || []).reduce((s, e) => s + pBR(e.horas), 0)
      const custoRealEquipe = horasRastreadas * mediaHora

      const custoRealTotal = custoRealOPP + custoRealEquipe

      const medsPlan  = d.medicoesCronograma || d.medicoes || []
      const medsReais = medPorProjeto[plan.ID_Projeto] || []

      // totalRecebido vem do OPP. Prioridade: centro de custo confirmado
      // (ID_Centro_Custo_OPP) — muito mais confiável que texto digitado à mão
      // na observação. Só cai pro método antigo (Nr_OS_OPP + texto da
      // observação) pros projetos que ainda não têm um centro de custo
      // confirmado no Par.
      let totalRecebido, totalPendenteOPP
      if (ccIdConfirmado) {
        totalRecebido    = recebidoPorCC[ccIdConfirmado] || 0
        totalPendenteOPP = pendentePorCC[ccIdConfirmado] || 0
      } else {
        const osNums = String(plan.Nr_OS_OPP || '').split(',').map(s => s.trim()).filter(Boolean)
        totalRecebido    = osNums.reduce((s, n) => s + (recebidoPorOS[n]  || 0), 0)
        totalPendenteOPP = osNums.reduce((s, n) => s + (pendentesPorOS[n] || 0), 0)
      }
      const totalPendente = totalPendenteOPP ||
        medsReais.filter(m => m.Status_Financeiro !== 'Recebido').reduce((s, m) => s + pBR(m.Valor), 0)
      const percRecebido   = V > 0 ? totalRecebido / V * 100 : 0

      const maxLen = Math.max(medsPlan.length, medsReais.length)
      const cronograma = Array.from({ length: maxLen }, (_, i) => {
        const mp = medsPlan[i]  || null
        const mr = medsReais[i] || null
        return {
          etapa:          mp ? (mp.etapa || mp.descricao || `Medição ${i + 1}`) : `Medição ${i + 1}`,
          percentualPlan: mp ? pBR(mp.percentual) : null,
          valorPlan:      mp ? pBR(mp.valor || mp.valorPlanejado) : null,
          dataPrevista:   mp ? (mp.dataPrevisao || mp.dataPrevista || '') : '',
          valorReal:      mr ? pBR(mr.Valor) : null,
          dataRecebimento:mr ? (mr.Data_Recebimento || '') : null,
          statusReal:     mr ? mr.Status_Financeiro : null,
        }
      })

      // Previsto x recebido: cada medição do plano contra o título do OPP e a data da baixa
      const recebimentos = montarRecebimentos({
        medsPlan: medsPlan.map(mp => ({
          etapa: mp.etapa || mp.descricao || '', percentual: pBR(mp.percentual),
          valor: pBR(mp.valor || mp.valorPlanejado), dataPrevisao: mp.dataPrevisao || mp.dataPrevista || '',
        })),
        titulos: ccIdConfirmado ? (titulosPorCC[ccIdConfirmado] || []) : [],
        chave: ccIdConfirmado, nomeProjeto: plan.Nome_Projeto || '',
      })

      return {
        id:          plan.ID,
        idProjeto:   plan.ID_Projeto,
        nome:        plan.Nome_Projeto,
        cliente:     plan.Cliente || '',
        setor:       setorDoProjeto[plan.ID_Projeto] || plan.Setor, // exibição e filtros de todos os perfis: reserva no setor do plano
        setorDoProjeto: setorDoProjeto[plan.ID_Projeto] || '', // só para o filtro do PO (abaixo); sai da resposta
        responsavel: plan.Resp_Planejamento || '',
        ccLigado:    !!ccIdConfirmado,
        recebimentos,
        valorContrato:   Math.round(V),
        receitaLiquida:  Math.round(recLiq),
        // custos planejados (PAR)
        totalCustos:     Math.round(totalCustos),
        totalTercs:      Math.round(totalTercs),
        totalEq:         Math.round(totalEq),
        totalDesp:       Math.round(totalDesp + totalDespInt),
        lucroPlan:       Math.round(lucroPlan),
        margemPlan:      parseFloat(margemPlan.toFixed(1)),
        // custos reais
        custoRealOPP:    Math.round(custoRealOPP),
        custoRealEquipe: Math.round(custoRealEquipe),
        custoRealTotal:  Math.round(custoRealTotal),
        horasPlan:       Math.round(horasPlan),
        horasRastreadas: parseFloat(horasRastreadas.toFixed(1)),
        // medições (faturamento) — dados ao vivo do OPP
        totalRecebido:  Math.round(totalRecebido),
        totalPendente:  Math.round(totalPendente),
        saldoReceber:   Math.max(0, Math.round(V - totalRecebido)),
        percRecebido:   parseFloat(percRecebido.toFixed(1)),
        qtdMedPlan:     medsPlan.length,
        qtdMedReais:    medsReais.length,
        qtdMedRecebidas:medsReais.filter(m => m.Status_Financeiro === 'Recebido').length,
        cronograma,
      }
    }).sort((a, b) => b.valorContrato - a.valorContrato)

    res.json({ projetos: filtrarPorSetor(req.user, projetos, (p) => p.setorDoProjeto).map(({ setorDoProjeto, ...resto }) => resto), oppIndisponivel: !!oppData.indisponivel }) // PO só do seu setor
  } catch (err) {
    next(err)
  }
})

module.exports = router
