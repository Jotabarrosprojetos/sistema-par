const axios = require('axios');

// ── Configuração base ─────────────────────────────────────────────────────────

const BASE_URL = process.env.OPP_BASE_URL || '';
const APP_USER_AGENT = 'SistemaPAR-JotaBarros/1.0';

/**
 * Retorna os headers padrão de autenticação do OPP.
 * Todos os campos sensíveis vêm do .env — nunca hardcoded.
 */
function getHeaders() {
  return {
    'access-token': process.env.OPP_ACCESS_TOKEN,
    'secret-access-token': process.env.OPP_SECRET_ACCESS_TOKEN,
    'Content-Type': 'application/json',
    'Cache-Control': 'no-cache',
    'User-Agent': APP_USER_AGENT,
  };
}

/**
 * Valida se as variáveis de ambiente do OPP estão configuradas.
 * Lança erro descritivo se não estiverem.
 */
function assertConfig() {
  if (!BASE_URL) throw new Error('[OPP] OPP_BASE_URL não configurado no .env');
  if (!process.env.OPP_ACCESS_TOKEN) throw new Error('[OPP] OPP_ACCESS_TOKEN não configurado no .env');
  if (!process.env.OPP_SECRET_ACCESS_TOKEN) throw new Error('[OPP] OPP_SECRET_ACCESS_TOKEN não configurado no .env');
}

/**
 * Wrapper de request para tratar erros da API do OPP de forma consistente.
 * A API do OPP retorna HTTP 200 mesmo para erros — verifica o campo `code`.
 */
async function oppRequest(method, path, data = null) {
  assertConfig();
  try {
    const config = {
      method,
      url: `${BASE_URL}${path}`,
      headers: getHeaders(),
    };
    if (data) config.data = data;

    const res = await axios(config);

    // OPP pode retornar 200 com code != 200 internamente
    if (res.data?.code && res.data.code !== 200) {
      throw new Error(`[OPP] Erro na API: ${res.data.status || res.data.message || JSON.stringify(res.data)}`);
    }

    return res.data?.data ?? res.data;
  } catch (err) {
    if (err.response) {
      const msg = err.response.data?.message || err.response.data?.status || err.message;
      throw new Error(`[OPP] ${err.response.status} — ${msg}`);
    }
    throw err;
  }
}

// ── CLIENTES ─────────────────────────────────────────────────────────────────

/**
 * Lista clientes do OPP.
 * @param {object} filtros — filtros opcionais (ex: { situacao_cliente: 'Ativo' })
 */
async function listarClientes(filtros = {}) {
  const todos = [];
  let offset = 0;
  const LIMIT = 100;
  const filtrosComLixeira = { lixeira: 'Nao', ...filtros };
  while (true) {
    const params = new URLSearchParams({ ...filtrosComLixeira, limit: LIMIT, offset }).toString();
    const resultado = await oppRequest('GET', `/clientes?${params}`);
    const lista = Array.isArray(resultado) ? resultado : resultado?.data || resultado?.clientes || [];
    if (lista.length === 0) break;
    todos.push(...lista);
    if (lista.length < LIMIT) break;
    offset += LIMIT;
    if (offset > 10000) break;
  }
  return todos;
}

/**
 * Busca um cliente específico pelo ID do OPP.
 * @param {number} idCliente
 */
async function buscarCliente(idCliente) {
  return oppRequest('GET', `/clientes/${idCliente}`);
}

/**
 * Cadastra um novo cliente no OPP.
 * ATENÇÃO: isso impacta o sistema de produção.
 * @param {object} dadosCliente
 */
async function cadastrarCliente(dadosCliente) {
  const payload = {
    razao_cliente: dadosCliente.razao_cliente,
    tipo_pessoa: dadosCliente.tipo_pessoa || 'PJ',
    tipo_cadastro: dadosCliente.tipo_cadastro || 'Cliente',
    cnpj_cliente: dadosCliente.cnpj_cliente || '',
    fantasia_cliente: dadosCliente.fantasia_cliente || '',
    endereco_cliente: dadosCliente.endereco_cliente || '',
    numero_cliente: dadosCliente.numero_cliente || '',
    bairro_cliente: dadosCliente.bairro_cliente || '',
    complemento_cliente: dadosCliente.complemento_cliente || '',
    cep_cliente: dadosCliente.cep_cliente || '',
    cidade_cliente: dadosCliente.cidade_cliente || '',
    uf_cliente: dadosCliente.uf_cliente || '',
    contato_cliente: dadosCliente.contato_cliente || '',
    fone_cliente: dadosCliente.fone_cliente || '',
    celular_cliente: dadosCliente.celular_cliente || '',
    email_cliente: dadosCliente.email_cliente || '',
    situacao_cliente: dadosCliente.situacao_cliente || 'Ativo',
    observacoes_cliente: dadosCliente.observacoes_cliente || '',
  };

  console.log(`[OPP] Cadastrando cliente: ${payload.razao_cliente}`);
  return oppRequest('POST', '/clientes', payload);
}

/**
 * Atualiza um cliente existente no OPP.
 * ATENÇÃO: isso impacta o sistema de produção.
 * @param {number} idCliente
 * @param {object} dadosCliente
 */
async function atualizarCliente(idCliente, dadosCliente) {
  console.log(`[OPP] Atualizando cliente ID ${idCliente}`);
  return oppRequest('PUT', `/clientes/${idCliente}`, dadosCliente);
}

// ── ORDENS DE SERVIÇO (O.S.) ─────────────────────────────────────────────────

/**
 * Lista ordens de serviço do OPP.
 * @param {object} filtros — filtros opcionais
 */
async function listarOS(filtros = {}) {
  const params = new URLSearchParams(filtros).toString();
  return oppRequest('GET', `/ordens-servico${params ? '?' + params : ''}`);
}

/**
 * Busca uma O.S. específica pelo ID.
 * @param {number} idOS
 */
async function buscarOS(idOS) {
  return oppRequest('GET', `/ordens-servico/${idOS}`);
}

/**
 * Cria uma nova Ordem de Serviço no OPP.
 * ATENÇÃO: isso impacta o sistema de produção.
 * @param {object} dadosOS
 */
async function criarOS(dadosOS) {
  console.log(`[OPP] Criando O.S. para cliente ID ${dadosOS.id_cliente}`);
  return oppRequest('POST', '/ordens-servico', dadosOS);
}

/**
 * Reconcilia a tabela de Medições com o OPP — grava de volta nas linhas
 * REAIS da tabela os campos que hoje só são calculados AO VIVO pela tela
 * de Medições e pelo Dashboard Financeiro (Nr_NF, Data_Vencimento,
 * Status_Financeiro, ID_Conta_Receber_OPP), pra quem lê a tabela direto
 * (relatórios, auditoria, exportações) ver a mesma verdade das duas telas.
 *
 * ANTES: só casava medições que JÁ tinham Nr_NF preenchido manualmente na
 * própria linha, comparando por texto contra a aba separada
 * Financeiro_OPP, e gravava com `db.updateRowById('Medicoes', 'ID', ...)` —
 * 'ID' nem existe como coluna na tabela (o campo real é 'ID_Medicao'), e
 * Nr_NF quase nunca é preenchido manualmente, então isso cobria
 * praticamente nada na prática.
 * AGORA: usa o mesmo motor de O.S./NF (medicoesService.js,
 * calcularMedicoesComOPP) que a tela de Medições e o Dashboard Financeiro
 * já usam pra calcular o Recebido — muito mais abrangente, e com uma única
 * fonte de verdade reaproveitada em todo lugar.
 */
async function reconcileMedicoes(db) {
  console.log('[OPP Reconcile] Iniciando reconciliação financeira...');

  const { calcularMedicoesComOPP } = require('./medicoesService');
  const [medicoesCrua, medicoesComOPP] = await Promise.all([
    db.readSheet('Medicoes'),
    calcularMedicoesComOPP(db, {}),
  ]);

  const cruaPorId = {};
  for (const m of medicoesCrua) cruaPorId[m.ID_Medicao] = m;

  // Só os campos calculados que fazem sentido persistir — e só nas linhas
  // REAIS (prefixo nem "os_" nem "plan_", que são sintéticas: O.S. real sem
  // linha própria ainda, ou prévia do cronograma planejado — escrever essas
  // na tabela criaria registros de medição que não existem de verdade).
  const CAMPOS = ['Nr_NF', 'Data_Vencimento', 'Status_Financeiro', 'ID_Conta_Receber_OPP'];
  let count = 0;
  for (const m of medicoesComOPP) {
    if (!m.ID_Medicao) continue;
    if (String(m.ID_Medicao).startsWith('os_') || String(m.ID_Medicao).startsWith('plan_')) continue;
    const atual = cruaPorId[m.ID_Medicao];
    if (!atual) continue;

    const mudancas = {};
    for (const campo of CAMPOS) {
      const novo = m[campo] || '';
      const velho = atual[campo] || '';
      if (novo && novo !== velho) mudancas[campo] = novo;
    }
    if (Object.keys(mudancas).length === 0) continue;

    mudancas.Atualizado_Via = 'OPP Sync';
    await db.updateRowById('Medicoes', 'ID_Medicao', m.ID_Medicao, mudancas);
    count++;
  }

  console.log(`[OPP Reconcile] Concluído. ${count} medições atualizadas.`);
  return count;
}

// Alias de compatibilidade retroativa
async function listarLancamentos(filtros = {}) {
  // Agrega receitas + despesas num só retorno
  const [r, d] = await Promise.allSettled([listarReceitas(filtros), listarDespesas(filtros)]);
  const receitas = r.status === 'fulfilled' ? (Array.isArray(r.value) ? r.value : r.value?.data || []) : [];
  const despesas = d.status === 'fulfilled' ? (Array.isArray(d.value) ? d.value : d.value?.data || []) : [];
  return [...receitas, ...despesas];
}

async function buscarLancamentosPorOC(ordemCompra) {
  return oppRequest('GET', `/contas-receber?nome_conta=${encodeURIComponent(ordemCompra)}`);
}


/**
 * Lista receitas (contas a receber) do OPP.
 * @param {object} filtros — ex: { data_inicio, data_fim, situacao }
 */
async function listarReceitas(filtros = {}) {
  return listarComPaginacao('/contas-receber', filtros);
}

async function listarDespesas(filtros = {}) {
  return listarComPaginacao('/contas-pagar', filtros);
}

// Busca todas as páginas da API OPP (máximo 250 por página)
//
// IMPORTANTE: sem o parâmetro lixeira=Nao, o /contas-pagar do OPP devolve só
// lançamentos com lixeira="Sim" (confirmado: 5250 de 5250 num teste real, com
// campos vazios tipo nome_conta="" e situacao="Conta editada." — claramente
// lixo). Isso fazia qualquer chamada a listarDespesas() sem esse filtro
// explícito voltar uma lista cheia, mas 100% inútil depois do
// .filter(lixeira !== 'Sim') do lado de quem chama — zerando Custos Diretos
// e Despesas Operacionais na tela de Extrato Financeiro por Projeto inteira.
// O baseline-real.js já tinha descoberto isso e passa lixeira=Nao direto na
// query — replicando aqui pra valer pra TODO mundo que usa
// listarReceitas/listarDespesas, não só quem lembrar de passar o filtro.
async function listarComPaginacao(endpoint, filtros = {}) {
  assertConfig();
  const LIMIT = 250;
  let offset = 0;
  const todos = [];
  const filtrosComLixeira = { lixeira: 'Nao', ...filtros };
  while (true) {
    const params = new URLSearchParams({ ...filtrosComLixeira, limit: LIMIT, offset }).toString();
    const res = await oppRequest('GET', `${endpoint}?${params}`);
    const lista = Array.isArray(res) ? res : (res?.data || []);
    todos.push(...lista);
    if (lista.length < LIMIT) break;
    offset += LIMIT;
    if (offset > 5000) break; // segurança
  }
  return todos;
}

// Converte um número (vindo da API do OPP, em JSON — formato EN mesmo
// quando tem centavos) pro formato de texto que o resto do sistema espera
// ao ler esses campos com parseBR (BR: vírgula decimal). Gravar um valor
// com centavos usando String(numero) puro grava em formato EN (ex.:
// "47370.88"), e isso é lido errado por qualquer tela que use parseBR nesse
// campo depois — o ponto decimal é removido como se fosse separador de
// milhar, inflando o valor em 100x. Foi exatamente esse bug, só que na
// listagem de planejamentos, que causou os valores 100x inflados em
// Aprovações/Baseline (corrigido em 21/10/2026) — e o mesmo padrão existia
// aqui no sync automático do OPP (receitas, despesas, Valor_Total e
// Valor_Liquidado de OC/OS), rodando sozinho a cada 2h sem ninguém notar.
const formatarBR = (v) => (Number(v) || 0).toFixed(2).replace('.', ',');

/**
 * Sincroniza receitas e despesas do OPP com o banco local (Google Sheets).
 * Puxa os últimos 12 meses e salva na aba Financeiro_OPP.
 * @param {object} db — instância do googleSheetsService
 */
let _syncEmAndamento = false;
async function syncReceitasDespesas(db) {
  if (_syncEmAndamento) { console.log('[OPP Sync] Já em andamento, ignorando.'); return { totalReceitas: 0, totalDespesas: 0, medicoesReconciliadas: 0 }; }
  _syncEmAndamento = true;
  try {
  const agora = new Date();
  // Despesas vão também até N meses à frente (padrão 12; OPP_SYNC_MESES_A_FRENTE, 0 a 36): conta a pagar a vencer ficava fora da cópia.
  // Receitas seguem até hoje. Decisão do Beto, 06/12/2026.
  const { mesesAFrente, janelaDeSync } = require('../utils/janelaOpp');
  const janela = janelaDeSync(agora, mesesAFrente(process.env.OPP_SYNC_MESES_A_FRENTE));

  console.log(`[OPP Sync] Iniciando sync de receitas/despesas do OPP (receitas ${janela.inicio} a ${janela.fimReceitas}; despesas ${janela.inicio} a ${janela.fimDespesas})...`);

  const [receitas, despesas] = await Promise.allSettled([
    listarReceitas({ data_inicio: janela.inicio, data_fim: janela.fimReceitas }),
    listarDespesas({ data_inicio: janela.inicio, data_fim: janela.fimDespesas }),
  ]);

  const rows = [];

  if (receitas.status === 'fulfilled') {
    const lista = Array.isArray(receitas.value) ? receitas.value : (receitas.value?.data || []);
    for (const r of lista) {
      rows.push({
        ID_OPP: String(r.id_conta_rec || ''),
        Tipo: 'Receita',
        Profissional: r.centro_custos_rec || r.profissional || r.profissional_rec || r.nome_profissional || r.centro_custo || '',
        Categoria: r.categoria || r.nome_categoria || r.categoria_rec || '1.0 Receitas',
        Descricao: r.nome_conta || r.observacoes_rec || '',
        // formatarBR, não String() — ver comentário na definição de formatarBR acima
        Valor: formatarBR(r.valor_rec || 0),
        Data_Vencimento: r.vencimento_rec || '',
        Data_Competencia: r.data_emissao || '',
        Situacao: r.liquidado_rec === 'Sim' ? 'Liquidado' : (r.situacao || 'Aberto'),
        ID_Centro_Custo_OPP: r.id_centro_custos && String(r.id_centro_custos) !== '0' ? String(r.id_centro_custos) : '',
        ID_Cliente_OPP: String(r.id_cliente || ''),
        Nome_Cliente: r.nome_cliente || '',
        Nr_Documento: r.n_documento_rec || '',
        Nr_OS_OPP: (() => {
          const m = (r.observacoes_rec || '').match(/ordem de servi[çc]o\s+n[º°]?\s*(\d+)/i);
          return m ? m[1] : (r.nr_os || r.numero_os || '');
        })(),
        Sincronizado_Em: agora.toISOString(),
      });
    }
  }

  if (despesas.status === 'fulfilled') {
    const lista = Array.isArray(despesas.value) ? despesas.value : (despesas.value?.data || []);
    for (const d of lista) {
      // Ignora apenas contas estornadas (situacao = "Conta estornada.")
      if ((d.situacao || '').toLowerCase().includes('estornada')) continue;
      // Classificação automática de categoria pelo nome (fallback se API não retornar)
      const cat = d.categoria || d.nome_categoria || d.categoria_pag || '';
      const catClassificada = cat || (
        (d.nome_conta || '').toLowerCase().includes('subcontrat') ||
        (d.nome_conta || '').toLowerCase().includes('material') ||
        (d.nome_conta || '').toLowerCase().includes('terceiro')
          ? '2.0 Custos Diretos de Projetos'
          : '3.0 Despesas Operacionais'
      );
      rows.push({
        ID_OPP: String(d.id_conta_pag || ''),
        Tipo: 'Despesa',
        Profissional: d.profissional || d.profissional_pag || d.nome_profissional || d.centro_custo || '',
        Categoria: catClassificada,
        Descricao: d.nome_conta || d.observacoes_pag || '',
        // formatarBR, não String() — ver comentário na definição de formatarBR acima
        Valor: formatarBR(parseFloat(d.valor_pag || 0) || parseFloat(d.valor_pago || 0) || 0),
        Data_Vencimento: d.vencimento_pag || '',
        Data_Competencia: d.data_emissao || '',
        Situacao: d.liquidado_pag === 'Sim' ? 'Liquidado' : (d.situacao || 'Aberto'),
        ID_Centro_Custo_OPP: d.id_centro_custos && String(d.id_centro_custos) !== '0' ? String(d.id_centro_custos) : '',
        ID_Cliente_OPP: String(d.id_fornecedor || ''),
        Nome_Cliente: d.nome_fornecedor || '',
        Nr_Documento: d.n_documento_pag || '',
        Nr_OS_OPP: d.nr_os || d.numero_os || '',
        // OC: campo direto da API (id_pedido/id_ordem_compra) > extração do texto
        OC: (() => {
          // Campos diretos que o OPP pode retornar
          const direto = d.id_pedido || d.id_pedido_compra || d.id_ordem_compra
                      || d.numero_pedido || d.pedido || d.nr_pedido || '';
          if (direto) return String(direto);
          // Fallback: extrai do texto de observações/nome
          const obs = d.observacoes_pag || '';
          const nome = d.nome_conta || '';
          const m = obs.match(/ordem(?:\s+de\s+compra)?\s+n(?:r?o\.?|[º°])\s*(\d+)/i)
                 || obs.match(/\boc\s*[:\-]?\s*(\d+)/i)
                 || obs.match(/\bpedido\s+n[º°]?\s*(\d+)/i)
                 || nome.match(/\boc\s*[:\-]?\s*(\d+)/i);
          return m ? m[1] : '';
        })(),
        Sincronizado_Em: agora.toISOString(),
      });
    }
  }

  if (rows.length > 0) {
    // Deduplica por ID_OPP antes de inserir
    const rowsUnicos = Object.values(Object.fromEntries(rows.map(r => [r.ID_OPP, r])));
    console.log(`[OPP Sync] ${rows.length} linhas -> ${rowsUnicos.length} únicas após deduplicação`);
    try {
      await db.clearSheetData('Financeiro_OPP');
    } catch { /* Aba pode não existir ainda */ }
    try {
      await db.insertManyRows('Financeiro_OPP', rowsUnicos);
    } catch (e) {
      // Se a coluna ID_Centro_Custo_OPP ainda não existe no banco (migração não rodou), repõe a cópia sem ela:
      // a tabela já foi limpa acima e não pode ficar vazia até o próximo sync.
      if (!/ID_Centro_Custo_OPP/.test(String(e.message))) throw e;
      console.warn('[OPP Sync] Coluna ID_Centro_Custo_OPP ausente; gravando a cópia sem ela:', e.message);
      await db.insertManyRows('Financeiro_OPP', rowsUnicos.map(({ ID_Centro_Custo_OPP, ...resto }) => resto));
    }
  }

  console.log(`[OPP Sync] Sync concluído: ${rows.filter(r => r.Tipo === 'Receita').length} receitas, ${rows.filter(r => r.Tipo === 'Despesa').length} despesas.`);

  // Roda reconciliação automática após o sync
  const atualizados = await reconcileMedicoes(db);

  _syncEmAndamento = false;
  return {
    totalReceitas: rows.filter(r => r.Tipo === 'Receita').length,
    totalDespesas: rows.filter(r => r.Tipo === 'Despesa').length,
    medicoesReconciliadas: atualizados
  };
  } catch (err) { _syncEmAndamento = false; throw err; }
}

/**
 * Cria uma O.S. no OPP a partir de um planejamento aprovado do Sistema PAR.
 * @param {object} planejamento — linha do Google Sheets (Planejamentos)
 * @param {object} projeto — linha do Google Sheets (Projetos_Contratos)
 */
async function criarOSDoPlano(planejamento, projeto) {
  const dados = (() => {
    try { return JSON.parse(planejamento.Dados_JSON || '{}'); } catch { return {}; }
  })();

  const payload = {
    problema_ordem: `${planejamento.Nome_Projeto || projeto?.Nome || 'Projeto PAR'}`,
    data_pedido: new Date().toISOString().split('T')[0],
    data_entrega: planejamento.Data_Entrega_Contrato || dados.dataEntregaContrato || '',
    situacao: 'Aberta',
    obs_pedido: [
      `Criado automaticamente pelo Sistema PAR em ${new Date().toLocaleString('pt-BR')}.`,
      `Nr. Contrato: ${planejamento.Nr_Contrato_OS || '—'}`,
      `Responsável PAR: ${planejamento.Resp_Planejamento || '—'}`,
      `Setor: ${planejamento.Setor || '—'}`,
    ].join('\n'),
  };

  // Vincula ao cliente OPP se o projeto tiver id_OPP_cliente
  if (projeto?.ID_OPP_Cliente) {
    payload.id_cliente = parseInt(projeto.ID_OPP_Cliente);
  }

  console.log(`[OPP] Criando O.S. no OPP para: ${payload.descricao_os}`);
  return oppRequest('POST', '/ordens-servico', payload);
}

// ── VERIFICAÇÃO DE CONECTIVIDADE ──────────────────────────────────────────────

/**
 * Testa a conexão com a API do OPP.
 * Faz uma listagem leve para validar autenticação.
 * @returns {{ ok: boolean, message: string }}
 */
async function testarConexao() {
  try {
    assertConfig();
    await listarClientes({ limit: 1 });
    return { ok: true, message: 'Conexão com OPP estabelecida com sucesso.' };
  } catch (err) {
    return { ok: false, message: err.message };
  }
}

// Extrai o número de OC citado no texto de uma conta a pagar (campo
// observacoes_pag, com nome_conta como reserva) — confirmado com dados reais
// (21/10/2026, universo completo: 1090 OCs x 1671 contas a pagar liquidadas)
// que o próprio OPP escreve "Ordem nro. X" na observação quando gera a conta
// a pagar a partir de uma Ordem de Compra. 70,2% das liquidadas têm esse
// texto, e NAS 1173 vezes que bateu, bateu uma OC de verdade (100%) — não é
// um palpite, é uma referência que o OPP já grava. Muito mais preciso que o
// casamento por fornecedor+valor abaixo (que só acerta ~50%), então passa a
// ser tentado primeiro.
function extrairNumeroOCDoTexto(conta) {
  const obs = conta.observacoes_pag || '';
  const nome = conta.nome_conta || '';
  const m = obs.match(/ordem(?:\s+de\s+compra)?\s+n(?:r?o\.?|[º°])\s*(\d+)/i)
         || obs.match(/\boc\s*[:\-]?\s*(\d+)/i)
         || obs.match(/\bpedido\s+n[º°]?\s*(\d+)/i)
         || nome.match(/\boc\s*[:\-]?\s*(\d+)/i);
  return m ? m[1] : null;
}

// Indexa as contas a pagar pelo número de OC extraído do texto (uma OC pode
// ter várias parcelas/contas referenciando o mesmo número — ex.: "1ª/2ª
// PARCELA REF OC X").
function indexarContasPorNumeroOC(contasPagar) {
  const indice = new Map();
  for (const c of contasPagar) {
    const num = extrairNumeroOCDoTexto(c);
    if (!num) continue;
    if (!indice.has(num)) indice.set(num, []);
    indice.get(num).push(c);
  }
  return indice;
}

// Reserva pra quando a OC não tem nenhuma conta a pagar com o texto "Ordem
// nro. X" (os ~30% restantes — normalmente despesas administrativas sem
// vínculo a uma OC específica, tipo contabilidade/seguro). Tenta achar, pra
// uma Ordem de Compra (fornecedor + valor), uma conta a pagar única que bata
// os dois — já que o OPP não tem nenhum campo direto que ligue uma conta a
// pagar de volta à O.C. (confirmado com dados reais: nem id_pedido/
// id_ordem_compra, nem o filtro ?id_pedido=X, que a API ignora e sempre
// devolve a mesma lista genérica, nem centro de custo — a OC não tem esse
// campo). Testado com 8 O.C. reais: 4 bateram único (fornecedor+valor
// exatos), 4 não bateram nada. Então isso é "melhor esforço": acerta boa
// parte, mas não todas. Só usa o match quando sobra EXATAMENTE UMA conta —
// com mais de uma batendo o mesmo fornecedor+valor, ou nenhuma, fica em
// branco (desconhecido) em vez de arriscar mostrar o valor errado.
function casarValorPagoPorFornecedorValor(oc, contasPagar) {
  const norm = (s) => (s || '').toString().toLowerCase().trim().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const fornecedorOC = norm(oc.nome_cliente);
  const valorOC = parseFloat(oc.valor_total_nota || 0);
  if (!fornecedorOC || valorOC <= 0) return null;
  const tolerancia = 0.5;
  const candidatas = contasPagar.filter((c) => {
    const fornecedorConta = norm(c.nome_fornecedor);
    if (!fornecedorConta) return false;
    if (!(fornecedorConta.includes(fornecedorOC) || fornecedorOC.includes(fornecedorConta))) return false;
    const valorConta = parseFloat(c.valor_pag || 0);
    return Math.abs(valorConta - valorOC) <= tolerancia;
  });
  if (candidatas.length !== 1) return null;
  return candidatas[0];
}

// Busca ordens de compra do OPP e salva na aba OrdensCompra_OPP
async function syncOrdensCompra(db) {
  console.log('[OPP OC] Sincronizando ordens de compra...');
  const [todos, contasPagar] = await Promise.all([
    listarComPaginacao('/ordens-compra'),
    listarComPaginacao('/contas-pagar').catch(() => []),
  ]);
  const indiceTexto = indexarContasPorNumeroOC(contasPagar);
  let viaTexto = 0, viaFornecedorValor = 0;
  const rows = todos
    .filter(o => o.id_pedido != null && String(o.id_pedido).trim() !== '')
    .map(o => {
      const contasDaOC = indiceTexto.get(String(o.id_pedido));
      let valorLiquidado = '';
      if (contasDaOC && contasDaOC.length > 0) {
        // Achou pelo texto ("Ordem nro. X") — soma só as parcelas já
        // liquidadas; valor_pago (realmente pago) tem prioridade sobre
        // valor_pag (valor da parcela) quando vier preenchido.
        const soma = contasDaOC
          .filter((c) => c.liquidado_pag === 'Sim')
          .reduce((acc, c) => acc + (parseFloat(c.valor_pago || 0) || parseFloat(c.valor_pag || 0) || 0), 0);
        valorLiquidado = formatarBR(soma);
        viaTexto++;
      } else {
        const contaPaga = casarValorPagoPorFornecedorValor(o, contasPagar);
        if (contaPaga) {
          valorLiquidado = formatarBR(contaPaga.valor_pag || 0);
          viaFornecedorValor++;
        }
      }
      return {
        ID_OC: String(o.id_pedido),
        ID_Ordem_OPP: String(o.id_ordem || ''),
        Nome_Fornecedor: o.nome_cliente || '',
        // formatarBR, não String() — ver comentário na definição de formatarBR acima
        Valor_Total: formatarBR(o.valor_total_nota || 0),
        // Valor_Liquidado: primeiro tenta pelo texto "Ordem nro. X" na conta
        // a pagar (ver extrairNumeroOCDoTexto — bate 100% quando acha), e só
        // cai pro casamento por fornecedor+valor (~50%) quando não achou
        // nenhuma conta com esse texto. Fica vazio só quando nenhum dos dois
        // achou nada — "desconhecido", não "não pago".
        Valor_Liquidado: valorLiquidado,
        Data_Pedido: o.data_pedido || '',
        Situacao: o.situacao_pedido || o.status_pedido || '',
        Observacao: o.obs_pedido || '',
        Sincronizado_Em: new Date().toISOString(),
      };
    });

  try { await db.clearSheetData('OrdensCompra_OPP'); } catch {}
  if (rows.length > 0) await db.insertManyRows('OrdensCompra_OPP', rows);
  const comValor = rows.filter(r => r.Valor_Liquidado).length;
  console.log(`[OPP OC] ${rows.length} ordens de compra sincronizadas (${comValor} com Valor Liquidado — ${viaTexto} casadas pelo texto "Ordem nro. X", ${viaFornecedorValor} pelo fornecedor+valor; o restante fica em branco por falta de vínculo confiável no OPP).`);
  return rows.length;
}

// Busca TODAS as Ordens de Serviço reais do OPP e salva na tabela
// OrdensServico_OPP. Diferente de OrdensCompra_OPP (que é o lado de
// fornecedor/Terceirizados), isso é o lado de cliente — cada medição de
// verdade vira sua própria O.S. no OPP (confirmado: campo valor_total_os
// preenchido, referência tipo "2ª MEDIÇÃO - NF_Nº 417"). O Par, até agora,
// só guardava UM número de O.S. por projeto (Planejamentos.Nr_OS_OPP) — essa
// tabela traz o dado real, usado pela tela de Medições & Faturamento.
async function syncOrdensServico(db) {
  console.log('[OPP OS] Sincronizando ordens de serviço...');
  const LIMIT = 200;
  let offset = 0;
  const todas = [];
  let primeiraIdPaginaAnterior = null;
  while (true) {
    const data = await oppRequest('GET', `/ordens-servico?limit=${LIMIT}&offset=${offset}`);
    const lista = Array.isArray(data) ? data : (data?.data || []);
    if (lista.length === 0) break;
    // segurança: se a API ignorar "offset" e devolver sempre a mesma página, para
    if (primeiraIdPaginaAnterior !== null && lista[0]?.id_pedido === primeiraIdPaginaAnterior) break;
    primeiraIdPaginaAnterior = lista[0]?.id_pedido;
    todas.push(...lista);
    if (lista.length < LIMIT) break;
    offset += LIMIT;
    if (offset > 20000) break; // segurança
  }

  const rows = todas
    .filter((o) => o.lixeira !== 'Sim' && o.id_pedido != null && String(o.id_pedido).trim() !== '')
    .map((o) => ({
      ID_OS_OPP: String(o.id_pedido),
      ID_Ordem_OPP: String(o.id_ordem || ''),
      ID_Cliente_OPP: String(o.id_cliente || ''),
      Nome_Cliente: o.nome_cliente || '',
      Referencia: o.referencia_ordem || '',
      Problema: o.problema_ordem || '',
      Observacao: o.obs_pedido || '',
      // formatarBR, não String() — ver comentário na definição de formatarBR acima
      Valor_Total: formatarBR(o.valor_total_os || 0),
      Status: o.status_pedido || '',
      Data_Pedido: o.data_pedido || '',
      Data_Entrega: o.data_entrega || '',
      Data_Realizacao: (o.data_realizacao && o.data_realizacao !== '0000-00-00') ? o.data_realizacao : '',
      Sincronizado_Em: new Date().toISOString(),
    }));

  try { await db.clearSheetData('OrdensServico_OPP'); } catch {}
  if (rows.length > 0) await db.insertManyRows('OrdensServico_OPP', rows);
  console.log(`[OPP OS] ${rows.length} ordens de serviço sincronizadas.`);
  return rows.length;
}

// ── Exports ───────────────────────────────────────────────────────────────────

module.exports = {
  // Clientes
  listarClientes,
  buscarCliente,
  cadastrarCliente,
  atualizarCliente,

  // Ordens de Serviço
  listarOS,
  buscarOS,
  criarOS,
  criarOSDoPlano,

  // Financeiro
  listarLancamentos,
  buscarLancamentosPorOC,
  listarReceitas,
  listarDespesas,
  syncReceitasDespesas,
  syncOrdensCompra,
  syncOrdensServico,
  reconcileMedicoes,

  // Utilitários
  testarConexao,
  oppRequest, // exposto para endpoints específicos quando a doc expandir
};

