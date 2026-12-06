const axios = require('axios');
const { v4: uuidv4 } = require('uuid');
const db = process.env.USE_POSTGRES === 'true'
  ? require('./postgresService')
  : require('./googleSheetsService');
const { broadcast } = require('./websocketService');
const { idsLigados } = require('../utils/vinculoTerceirizacao');

const BASE_URL = 'https://api.clickup.com/api/v2';
// Limite de 50MB por resposta para evitar OOM no parse de JSON grandes
const axiosClickUp = axios.create({ maxContentLength: 50 * 1024 * 1024, maxBodyLength: 50 * 1024 * 1024 });

function getHeaders() {
  return { Authorization: process.env.CLICKUP_API_TOKEN };
}

// ── Funções de leitura da API ClickUp ────────────────────────────────────────

async function getSpaces(teamId) {
  const res = await axios.get(`${BASE_URL}/team/${teamId}/space?archived=false`, { headers: getHeaders() });
  return res.data.spaces || [];
}

async function getFolders(spaceId) {
  const res = await axios.get(`${BASE_URL}/space/${spaceId}/folder?archived=false`, { headers: getHeaders() });
  return res.data.folders || [];
}

async function getLists(folderId) {
  const res = await axios.get(`${BASE_URL}/folder/${folderId}/list?archived=false`, { headers: getHeaders() });
  return res.data.lists || [];
}

async function getFolderlessLists(spaceId) {
  const res = await axios.get(`${BASE_URL}/space/${spaceId}/list?archived=false`, { headers: getHeaders() });
  return res.data.lists || [];
}

async function getTasks(listId) {
  const allTasks = [];
  let page = 0;
  while (true) {
    const res = await axiosClickUp.get(`${BASE_URL}/list/${listId}/task`, {
      headers: getHeaders(),
      params: { archived: false, include_closed: true, subtasks: true, include_markdown_description: false, page },
    });
    const batch = res.data.tasks || [];
    allTasks.push(...batch);
    if (batch.length < 100) break;
    page++;
  }
  return allTasks;
}

// Extrai o valor de um campo personalizado pelo nome (case-insensitive)
function getCustomField(task, nome) {
  const field = (task.custom_fields || []).find(f => f.name?.toLowerCase() === nome.toLowerCase());
  if (!field || field.value === null || field.value === undefined) return '';
  if (field.type === 'drop_down') {
    return field.type_config?.options?.find(o => o.orderindex === field.value)?.name || '';
  }
  if (field.type === 'number') return String(field.value);
  // Campos do tipo people retornam array de objetos — extrair username
  if (Array.isArray(field.value)) {
    return field.value.map(u => u.username || u.name || u.email || '').filter(Boolean).join(', ');
  }
  // Valor pode ser objeto JSON serializado (string)
  if (typeof field.value === 'string') {
    try {
      const parsed = JSON.parse(field.value);
      if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed)) return parsed.map(u => u.username || u.name || u.email || '').filter(Boolean).join(', ');
        return parsed.username || parsed.name || parsed.email || field.value;
      }
    } catch {}
  }
  return field.value || '';
}

function getAnyFieldContaining(task, substring) {
  const sub = substring.toLowerCase();
  for (const f of (task.custom_fields || [])) {
    if (!f.name?.toLowerCase().includes(sub)) continue;
    if (f.value === null || f.value === undefined || f.value === '') continue;
    if (f.type === 'drop_down') {
      const val = f.type_config?.options?.find(o => o.orderindex === f.value)?.name || '';
      if (val) return val;
    } else if (f.value) {
      return String(f.value);
    }
  }
  return '';
}

async function getListFields(listId) {
  const res = await axios.get(`${BASE_URL}/list/${listId}/field`, { headers: getHeaders() });
  return res.data.fields || [];
}

async function getListInfo(listId) {
  const res = await axios.get(`${BASE_URL}/list/${listId}`, { headers: getHeaders() });
  return res.data || null;
}

// Cria uma tarefa numa lista do ClickUp — usado pra criar a tarefa fixa de
// notificações do PAR em cada projeto (ver criarOuAcharTarefaNotificacao em
// planejamento.js). Não define status na criação de propósito — cada lista
// tem seus próprios nomes de status configurados (ex: "BACKLOG"), e mandar
// um nome que não existe nela faz a API rejeitar a criação inteira. Fica no
// status padrão da lista; não é uma tarefa de trabalho de verdade, só serve
// de âncora pros comentários, então o status dela não importa muito.
// opts.assignees: array de IDs ClickUp (números) pra preencher "Responsável".
// opts.dueDate: timestamp em milissegundos (ou Date) pra preencher "Vencimento".
async function criarTarefa(listId, nome, descricao, opts = {}) {
  const payload = { name: nome, description: descricao || '' };
  if (opts.assignees?.length) payload.assignees = opts.assignees;
  if (opts.dueDate) {
    const ms = opts.dueDate instanceof Date ? opts.dueDate.getTime() : Number(opts.dueDate);
    if (!Number.isNaN(ms)) { payload.due_date = ms; payload.due_date_time = false; }
  }
  const res = await axios.post(
    `${BASE_URL}/list/${listId}/task`,
    payload,
    { headers: getHeaders() }
  );
  return res.data;
}

async function getTimeEntries(teamId, startDate, endDate) {
  // A API ClickUp limita time_entries a 100 por request e não tem paginação real.
  // Solução: dividir em chunks de 30 dias e acumular, deduplicando por entry.id
  const end = endDate || Date.now();
  const start = startDate || Date.now() - 3 * 365 * 24 * 60 * 60 * 1000;
  const chunkMs = 30 * 24 * 60 * 60 * 1000;
  const allEntries = [];
  const seenIds = new Set();

  let chunkStart = start;
  while (chunkStart < end) {
    const chunkEnd = Math.min(chunkStart + chunkMs, end);
    try {
      const res = await axios.get(`${BASE_URL}/team/${teamId}/time_entries`, {
        headers: getHeaders(),
        params: { start_date: chunkStart, end_date: chunkEnd },
      });
      const batch = res.data.data || [];
      for (const entry of batch) {
        if (!seenIds.has(entry.id)) {
          seenIds.add(entry.id);
          allEntries.push(entry);
        }
      }
    } catch (err) {
      console.warn(`[ClickUp] Erro ao buscar time entries ${new Date(chunkStart).toISOString().slice(0,10)}→${new Date(chunkEnd).toISOString().slice(0,10)}: ${err.message}`);
    }
    chunkStart = chunkEnd + 1;
  }
  console.log(`[ClickUp] Total time entries coletadas (3 anos, chunks 30d): ${allEntries.length}`);
  return allEntries;
}

// Busca time entries de uma lista específica em chunks de 30 dias (API limita ~100 por request)
async function getTimeEntriesByList(listId, startDate, endDate) {
  const teamId = process.env.CLICKUP_TEAM_ID;
  if (!teamId || !listId) return [];
  const end = endDate || Date.now();
  const start = startDate || Date.now() - 3 * 365 * 24 * 60 * 60 * 1000;
  const chunkMs = 30 * 24 * 60 * 60 * 1000;
  const allEntries = [];
  const seenIds = new Set();
  let chunkStart = start;
  while (chunkStart < end) {
    const chunkEnd = Math.min(chunkStart + chunkMs, end);
    try {
      const res = await axios.get(`${BASE_URL}/team/${teamId}/time_entries`, {
        headers: getHeaders(),
        params: { list_id: listId, start_date: chunkStart, end_date: chunkEnd },
      });
      for (const entry of res.data.data || []) {
        if (!seenIds.has(entry.id)) { seenIds.add(entry.id); allEntries.push(entry); }
      }
    } catch (err) {
      console.warn(`[ClickUp] Erro time entries lista ${listId} chunk ${new Date(chunkStart).toISOString().slice(0,7)}:`, err.message);
    }
    chunkStart = chunkEnd + 1;
  }
  return allEntries;
}

async function getTaskById(taskId) {
  const res = await axios.get(`${BASE_URL}/task/${taskId}`, {
    headers: getHeaders(),
    params: { include_subtasks: true, custom_fields: true },
  });
  return res.data;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function isClosed(task) {
  const type = task.status?.type?.toLowerCase() || '';
  const name = task.status?.status?.toLowerCase() || '';
  // ClickUp usa type='closed' para o status especial Closed,
  // type='done' para status customizados de conclusão (ex: CONCLUIDO, DONE, FINALIZADO),
  // e alguns workspaces usam status names como 'complete', 'concluído', 'concluido'
  return (
    type === 'closed' ||
    type === 'done' ||
    name === 'complete' ||
    name === 'completed' ||
    name === 'concluído' ||
    name === 'concluido' ||
    name === 'finalizado' ||
    name === 'done'
  );
}

// Tarefa ainda na fila de planejamento — não iniciada, então prazo vencido
// ainda não é um atraso real (mas falta de responsável continua contando).
function isBacklog(task) {
  const status = (task.status?.status || '').toLowerCase().trim();
  return status === 'backlog' || status === 'a planejar';
}

// Retorna quantos dias faltam para o prazo (negativo = já atrasado)
function daysUntilDue(task) {
  if (!task.due_date || isClosed(task) || isBacklog(task)) return null;
  const diff = parseInt(task.due_date) - Date.now();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

// Tarefa em backlog ainda não começou (etapa futura, placeholder de fluxo): não exige responsável.
// Decisão do Beto em 05/12/2026. Ao sair do backlog sem responsável, o alerta nasce na próxima sincronização.
function emBacklog(task) {
  return (task.status?.status || '').trim().toLowerCase() === 'backlog';
}

function hasNoAssignee(task) {
  return !isClosed(task) && !emBacklog(task) && (!task.assignees || task.assignees.length === 0);
}

// ── Detecta setor pelo prefixo do nome da lista (PROJETOS 2025) ──────────────
// ARQ → Arquitetura, SAN → Saneamento, INF/INFRA → Infraestrutura, ADM → Administrativo
function detectarSetorPorPrefixo(nomeLista) {
  const n = (nomeLista || '').toUpperCase();
  if (n.startsWith('ARQ')) return 'Arquitetura';
  if (n.startsWith('SAN')) return 'Saneamento';
  if (n.startsWith('INF')) return 'Infraestrutura';
  if (n.startsWith('ADM')) return 'Administrativo';
  return '';
}

// Infere setor por palavras-chave no nome (para folders que são projetos sem prefixo padrão)
function inferirSetorPorKeyword(nome) {
  const n = (nome || '').toUpperCase();
  if (/ÁGUA|SAA\b|SES\b|SANEAMENTO|ABASTECIMENTO|ESGOTO|HIDRIC/.test(n)) return 'Saneamento';
  if (/\bARQUITETUR|\bARQ\b/.test(n)) return 'Arquitetura';
  if (/\bINFRAESTRUTUR|\bPAVIMENTAÇÃO|\bESTRADA|\bINF\b/.test(n)) return 'Infraestrutura';
  return '';
}

// ── Coletar todas as listas de um space ──────────────────────────────────────

async function getAllListsFromSpace(spaceId) {
  const result = [];
  try {
    const folders = await getFolders(spaceId);
    console.log(`[ClickUp] Space ${spaceId}: ${folders.length} pasta(s) encontradas: ${folders.map(f => f.name).join(', ')}`);
    for (const folder of folders) {
      try {
        const lists = await getLists(folder.id);
        console.log(`[ClickUp] Pasta "${folder.name}": ${lists.length} lista(s)`);
        // Verifica se alguma lista tem prefixo de setor (ARQ/SAN/INF)
        // Se sim: Pasta = Cliente, Listas = Projetos (fluxo normal)
        // Se não: Pasta = Projeto em si (ex: ÁGUAS DO SERTÃO - CONTRATO 15)
        const temListaComSetor = lists.some(l => detectarSetorPorPrefixo(l.name) !== '');
        // Removido 28/10/2026: log de diagnostico imprimia o nome de TODAS as listas de
        // TODAS as 68 pastas, por extenso, a cada ciclo de 15min (96x/dia) — sobra de uma
        // investigacao pontual anterior. So resume em 1 linha curta agora.
        if (temListaComSetor) {
          for (const list of lists) {
            result.push({ ...list, _isFolder: false, _folderId: folder.id, _folderName: folder.name, _spaceId: spaceId });
          }
        } else {
          // A pasta em si é o projeto — usa dados do folder
          result.push({ ...folder, _isFolder: true, _folderId: folder.id, _folderName: null, _spaceId: spaceId });
        }
      } catch (err) {
        console.error(`[ClickUp] Erro ao buscar listas da pasta "${folder.name}" (${folder.id}):`, err.message);
      }
    }
  } catch (err) {
    console.error(`[ClickUp] Erro ao buscar pastas do space ${spaceId}:`, err.message);
  }
  try {
    const folderlessLists = await getFolderlessLists(spaceId);
    for (const list of folderlessLists) {
      result.push({ ...list, _isFolder: false, _folderId: null, _folderName: null, _spaceId: spaceId });
    }
  } catch (err) {
    console.error(`[ClickUp] Erro ao buscar listas sem pasta do space ${spaceId}:`, err.message);
  }
  return result;
}

// ── Auto-importar listas como projetos ───────────────────────────────────────

// Extrai o código do projeto (ex: "ARQ-2026-3") do nome
function extrairCodigo(nome) {
  if (!nome) return null;
  const m = String(nome).match(/^((?:ARQ|SAN|INF)-\d{4}-\d+)/i);
  return m ? m[1].toUpperCase() : null;
}

async function autoImportProjects(items) {
  const existing = await db.readSheet('Projetos_Contratos');
  const existingIds = new Set(existing.map((p) => p.ID_ClickUp).filter(Boolean));

  const novosProjetos = [];
  const atualizacoes = [];
  const existingMap = {};
  for (const p of existing) { if (p.ID_ClickUp) existingMap[p.ID_ClickUp] = p; }

  // Mapa de código → projeto sem ID_ClickUp (para match por prefixo)
  const semVinculo = {};
  for (const p of existing) {
    if (!p.ID_ClickUp) {
      const cod = extrairCodigo(p.Nome);
      if (cod) semVinculo[cod] = p;
    }
  }

  for (const item of items) {
    if (existingIds.has(item.id)) {
      const existente = existingMap[item.id];
      if (existente) {
        const upd = {};
        // Nome: sempre usa o ClickUp como fonte de verdade
        if (item.name && existente.Nome !== item.name) {
          upd.Nome = item.name;
          upd._nomeAnterior = existente.Nome; // para atualizar Planejamentos depois
          console.log(`[ClickUp] Nome atualizado: "${existente.Nome}" → "${item.name}"`);
        }
        // Data de entrega: sempre sobrescreve com o due_date do ClickUp
        const dueDateClickUp = item.due_date
          ? new Date(parseInt(item.due_date)).toISOString().split('T')[0]
          : '';
        if (dueDateClickUp && existente.Data_Entrega_Planejada !== dueDateClickUp) {
          upd.Data_Entrega_Planejada = dueDateClickUp;
          console.log(`[ClickUp] Data entrega atualizada: "${existente.Data_Entrega_Planejada}" → "${dueDateClickUp}"`);
        }
        // Status: sincroniza status do ClickUp
        const statusClickUp = (() => {
          const s = (item.status?.status || '').toLowerCase().trim();
          if (s === 'closed' || s === 'complete' || s === 'concluído' || s === 'concluido') return 'Concluído';
          if (s === 'backlog' || s === 'a planejar') return 'A Planejar';
          if (s === 'paralisado') return 'Paralisado';
          if (s === 'arquivado') return 'Arquivado';
          if (s === 'aguardando faturamento') return 'Aguardando Faturamento';
          if (s === 'pendencia' || s === 'pendência') return 'Pendência';
          if (s === 'em andamento') return 'Em Andamento';
          return null; // não sobrescreve se não reconhecer
        })();
        // Status NAO e mais gravado aqui (28/10/2026): esta regra mandava backlog do
        // ClickUp pra "A Planejar" (que no PAR e a fase financeira, antes do ClickUp)
        // e ignorava o prazo, desfazendo a cada ciclo o que a "passagem leve" e
        // syncProjectStatuses decidiam — os status ficavam indo e voltando a cada 15min.
        // Quem decide o status agora: passagem leve (todos) + syncProjectStatuses (ativos).
        void statusClickUp;
        // Setor: corrige apenas se estiver vazio
        if (!existente.Setor || existente.Setor.trim() === '') {
          const setorInferido = inferirSetorPorKeyword(item.name);
          if (setorInferido) {
            upd.Setor = setorInferido;
            console.log(`[ClickUp] Corrigindo Setor vazio: ${item.name} → ${setorInferido}`);
          }
        }
        if (Object.keys(upd).filter(k => k !== '_nomeAnterior').length > 0) {
          atualizacoes.push({ ID_Projeto: existente.ID_Projeto, ...upd });
        }
      }
      continue;
    }

    // Tenta vincular por código (ARQ-YYYY-N) projeto sem ID_ClickUp
    const codClickUp = extrairCodigo(item.name);
    if (codClickUp && semVinculo[codClickUp]) {
      const existente = semVinculo[codClickUp];
      const upd = { ID_ClickUp: item.id };
      if (item.name && existente.Nome !== item.name) {
        upd.Nome = item.name;
        upd._nomeAnterior = existente.Nome;
        console.log(`[ClickUp] Vinculando por código ${codClickUp}: "${existente.Nome}" → "${item.name}"`);
      }
      const dueDateClickUp = item.due_date ? new Date(parseInt(item.due_date)).toISOString().split('T')[0] : '';
      if (dueDateClickUp) upd.Data_Entrega_Planejada = dueDateClickUp;
      atualizacoes.push({ ID_Projeto: existente.ID_Projeto, ...upd });
      existingIds.add(item.id); // não importa como novo
      delete semVinculo[codClickUp];
      continue;
    }

    // _isFolder=true significa que a pasta em si é o projeto (ex: ÁGUAS DO SERTÃO - CONTRATO 15)
    // _isFolder=false são listas dentro de pastas de cliente (fluxo normal ARQ/SAN/INF)
    const setor = detectarSetorPorPrefixo(item.name) || inferirSetorPorKeyword(item.name);
    const projeto = {
      ID_Projeto: uuidv4(),
      Nome: item.name,
      Cliente: item._folderName || '',   // Pasta = nome do cliente
      Valor_Global: '0',
      Teto_Terc_Perc: '30',
      Teto_Terc_Valor: '0',
      ID_ClickUp: item.id,
      Centro_Custo_OPP: '',
      Status: (() => {
        const s = (item.status?.status || '').toLowerCase().trim();
        if (s === 'closed' || s === 'complete' || s === 'concluído' || s === 'concluido' || s === 'fechado') return 'Concluído';
        if (s === 'backlog' || s === 'a planejar') return 'Backlog';
        if (s === 'paralisado') return 'Paralisado';
        if (s === 'em analise' || s === 'em análise') return 'Em Análise';
        if (s === 'arquivado') return 'Arquivado';
        if (s === 'aguardando faturamento') return 'Aguardando Faturamento';
        if (s === 'pendencia' || s === 'pendência') return 'Pendência';
        return 'Em Andamento';
      })(),
      Progresso_Perc: '0',
      Data_Inicio: item.start_date ? new Date(parseInt(item.start_date)).toISOString().split('T')[0] : '',
      Data_Entrega_Contrato: item.due_date ? new Date(parseInt(item.due_date)).toISOString().split('T')[0] : '',
      Data_Entrega_Planejada: item.due_date ? new Date(parseInt(item.due_date)).toISOString().split('T')[0] : '',
      Empresa: 'Jota Barros Projetos',
      Setor: setor,
      Tipologia: '',
      Link_ClickUp: item._isFolder
        ? `https://app.clickup.com/${process.env.CLICKUP_TEAM_ID}/v/f/${item.id}`
        : `https://app.clickup.com/${process.env.CLICKUP_TEAM_ID}/v/li/${item.id}`,
      Criado_Em: new Date().toISOString(),
      Atualizado_Em: new Date().toISOString(),
      Responsavel: '',
    };

    novosProjetos.push(projeto);
    existingIds.add(item.id);
    console.log(`[ClickUp] Na fila para importação Lista: ${item.name} | Setor: ${setor || '(sem prefixo)'} | Cliente: ${item._folderName || '—'}`);
  }

  if (novosProjetos.length > 0) {
    await db.insertManyRows('Projetos_Contratos', novosProjetos);
    console.log(`[ClickUp] ${novosProjetos.length} novos projetos importados do ClickUp em lote.`);
    broadcast('sync', { type: 'PROJETOS_IMPORTADOS', count: novosProjetos.length });
  }

  // Lê Planejamentos UMA vez antes do loop, em vez de um db.findRows por
  // projeto atualizado (= releitura completa da tabela a cada iteração, já
  // que a escrita de ID_Projeto anterior invalida o cache — achado em
  // 26/10/2026 como parte do que explicou ~23GB de transferência no Neon em
  // 3 dias pra um banco de ~9MB; mesmo padrão já corrigido no sync de
  // Log_Horas mais abaixo neste arquivo).
  const planejamentosAtual = atualizacoes.some(upd => upd.Nome)
    ? await db.readSheet('Planejamentos')
    : null;

  for (const upd of atualizacoes) {
    try {
      const { ID_Projeto, _nomeAnterior, ...campos } = upd;
      await db.updateRowById('Projetos_Contratos', 'ID_Projeto', ID_Projeto, campos);
      // Propaga novo nome para tabela Planejamentos (campo Nome_Projeto)
      if (campos.Nome && planejamentosAtual) {
        const plans = planejamentosAtual.filter(p => p.ID_Projeto === ID_Projeto);
        for (const plan of plans) {
          await db.updateRowById('Planejamentos', 'ID', plan.ID, { Nome_Projeto: campos.Nome });
        }
      }
    } catch (e) {
      console.error(`[ClickUp] Erro ao atualizar projeto ${upd.ID_Projeto}:`, e.message);
    }
  }
  if (atualizacoes.length > 0) {
    console.log(`[ClickUp] ${atualizacoes.length} projeto(s) atualizado(s) do ClickUp.`);
    broadcast('sync', { type: 'PROJETOS_ATUALIZADOS', count: atualizacoes.length });
  }
}

// ── Gerar alertas ─────────────────────────────────────────────────────────────

// Tipos gerenciados pelo ClickUp (IDs determinísticos)
const CLICKUP_TIPOS = new Set(['TAREFA_ATRASADA', 'VENCE_HOJE', 'VENCE_AMANHA', 'VENCE_EM_BREVE', 'PROJETO_VENCE_EM_BREVE', 'TAREFA_NAO_INICIADA', 'PLANEJAMENTO_REPROVADO', 'SEM_RESPONSAVEL', 'PRAZO_NAO_DEFINIDO', 'DATA_INICIAL_NAO_DEFINIDA', 'TAREFA_SEM_PRAZO', 'SEM_TEMPO_ESTIMADO', 'SEM_FASE', 'SEM_CLIENTE']);

// Gera/atualiza os alertas de UM projeto a partir das tarefas já buscadas dessa lista.
// Roda junto com syncProjectStatuses (por projeto), em vez de esperar a sincronização
// inteira terminar — assim os alertas ficam atualizados no mesmo momento que o status.
async function gerarAlertasProjeto(tasks, projeto, ctx = {}) {
  const agora = new Date().toISOString();
  const desired = new Map(); // id → alert

  for (const task of tasks) {
    const dias = daysUntilDue(task);
    const taskUrl = `https://app.clickup.com/t/${task.id}`;

    if (dias !== null && dias < 0) {
      const diasStr = Math.abs(dias) === 1 ? '1 dia' : `${Math.abs(dias)} dias`;
      const id = `ATRASADA_${task.id}`;
      desired.set(id, {
        ID: id, Tipo_Alerta: 'TAREFA_ATRASADA', ID_Projeto: projeto.ID_Projeto,
        Mensagem: `[ATRASADA ${diasStr}] "${task.name}" — ${projeto.Nome}`,
        Data_Geracao: agora, Setor_Destino: 'Coordenador', Visto_Por: '', Status: 'Ativo', Nivel: 'error',
        Link_ClickUp: taskUrl,
      });
    }
    if (dias === 0) {
      const id = `VENCE_HOJE_${task.id}`;
      desired.set(id, {
        ID: id, Tipo_Alerta: 'VENCE_HOJE', ID_Projeto: projeto.ID_Projeto,
        Mensagem: `[VENCE HOJE] "${task.name}" — ${projeto.Nome}`,
        Data_Geracao: agora, Setor_Destino: 'Coordenador', Visto_Por: '', Status: 'Ativo', Nivel: 'warning',
        Link_ClickUp: taskUrl,
      });
    }
    if (dias === 1) {
      const id = `VENCE_AMANHA_${task.id}`;
      desired.set(id, {
        ID: id, Tipo_Alerta: 'VENCE_AMANHA', ID_Projeto: projeto.ID_Projeto,
        Mensagem: `[VENCE AMANHÃ] "${task.name}" — ${projeto.Nome}`,
        Data_Geracao: agora, Setor_Destino: 'Coordenador', Visto_Por: '', Status: 'Ativo', Nivel: 'warning',
        Link_ClickUp: taskUrl,
      });
    }
    // Tarefa não iniciada: tem start_date definido, está aberta e a data inicial já passou
    if (!isClosed(task) && task.start_date) {
      const startDate = new Date(parseInt(task.start_date)); startDate.setHours(0,0,0,0);
      const hoje = new Date(); hoje.setHours(0,0,0,0);
      const statusNome = (task.status?.status || '').toLowerCase();
      const naoIniciada = statusNome === 'backlog' || statusNome === 'a fazer' || statusNome === 'to do';
      if (startDate < hoje && naoIniciada) {
        const id = `NAO_INICIADA_${task.id}`;
        desired.set(id, {
          ID: id, Tipo_Alerta: 'TAREFA_NAO_INICIADA', ID_Projeto: projeto.ID_Projeto,
          Mensagem: `[NÃO INICIADA] "${task.name}" — ${projeto.Nome}`,
          Data_Geracao: agora, Setor_Destino: 'Coordenador', Visto_Por: '', Status: 'Ativo', Nivel: 'warning',
          Link_ClickUp: taskUrl,
        });
      }
    }
    if (hasNoAssignee(task)) {
      const id = `SEM_RESP_${task.id}`;
      desired.set(id, {
        ID: id, Tipo_Alerta: 'SEM_RESPONSAVEL', ID_Projeto: projeto.ID_Projeto,
        Mensagem: `[SEM RESPONSÁVEL] "${task.name}" — ${projeto.Nome}`,
        Data_Geracao: agora, Setor_Destino: 'PO', Visto_Por: '', Status: 'Ativo', Nivel: 'error',
        Link_ClickUp: taskUrl,
      });
    }
    if (!isClosed(task) && !task.due_date) {
      const id = `TAREFA_SEM_PRAZO_${task.id}`;
      desired.set(id, {
        ID: id, Tipo_Alerta: 'TAREFA_SEM_PRAZO', ID_Projeto: projeto.ID_Projeto,
        Mensagem: `[SEM VENCIMENTO] "${task.name}" — ${projeto.Nome}`,
        Data_Geracao: agora, Setor_Destino: 'PO', Visto_Por: '', Status: 'Ativo', Nivel: 'warning',
        Link_ClickUp: taskUrl,
      });
    }
    const nomeTask = (task.name || '').toLowerCase()
    const isMedicaoOuProtocolo = /medi[çc]|protocolo/i.test(nomeTask)
    if (!isClosed(task) && !task.time_estimate && !isMedicaoOuProtocolo) {
      const id = `SEM_ESTIMATIVA_${task.id}`;
      desired.set(id, {
        ID: id, Tipo_Alerta: 'SEM_TEMPO_ESTIMADO', ID_Projeto: projeto.ID_Projeto,
        Mensagem: `[SEM ESTIMATIVA] "${task.name}" — ${projeto.Nome}`,
        Data_Geracao: agora, Setor_Destino: 'PO', Visto_Por: '', Status: 'Ativo', Nivel: 'warning',
        Link_ClickUp: taskUrl,
      });
    }
    // Aceita qualquer campo cujo nome contenha "fase" (FASE, FASE ARQ, FASES SAN, etc.)
    const fase = getAnyFieldContaining(task, 'fase')
    if (!isClosed(task) && !fase) {
      const id = `SEM_FASE_${task.id}`;
      desired.set(id, {
        ID: id, Tipo_Alerta: 'SEM_FASE', ID_Projeto: projeto.ID_Projeto,
        Mensagem: `[SEM FASE] "${task.name}" — ${projeto.Nome}`,
        Data_Geracao: agora, Setor_Destino: 'PO', Visto_Por: '', Status: 'Ativo', Nivel: 'warning',
        Link_ClickUp: taskUrl,
      });
    }
    const cliente = getAnyFieldContaining(task, 'cliente') || projeto.Cliente || projeto.Nome_Cliente
    if (!isClosed(task) && !cliente) {
      const id = `SEM_CLIENTE_${task.id}`;
      desired.set(id, {
        ID: id, Tipo_Alerta: 'SEM_CLIENTE', ID_Projeto: projeto.ID_Projeto,
        Mensagem: `[SEM CLIENTE] "${task.name}" — ${projeto.Nome}`,
        Data_Geracao: agora, Setor_Destino: 'PO', Visto_Por: '', Status: 'Ativo', Nivel: 'warning',
        Link_ClickUp: taskUrl,
      });
    }
  }

  if (!projeto.Data_Entrega_Contrato && projeto.Status?.includes('Em Andamento')) {
    const id = `SEM_PRAZO_${projeto.ID_Projeto}`;
    desired.set(id, {
      ID: id, Tipo_Alerta: 'PRAZO_NAO_DEFINIDO', ID_Projeto: projeto.ID_Projeto,
      Mensagem: `[SEM PRAZO] Projeto "${projeto.Nome}" não tem data de entrega`,
      Data_Geracao: agora, Setor_Destino: 'Comercial', Visto_Por: '', Status: 'Ativo', Nivel: 'warning',
      Link_ClickUp: projeto.Link_ClickUp || '',
    });
  }

  // Data inicial: verifica start_date nas tarefas (Data_Inicio não existe em Projetos_Contratos)
  const algumStartDate = tasks.some(t => t.start_date);
  if (!algumStartDate && projeto.Status?.includes('Em Andamento')) {
    const id = `SEM_DATA_INICIAL_${projeto.ID_Projeto}`;
    desired.set(id, {
      ID: id, Tipo_Alerta: 'DATA_INICIAL_NAO_DEFINIDA', ID_Projeto: projeto.ID_Projeto,
      Mensagem: `[SEM DATA INICIAL] Nenhuma tarefa de "${projeto.Nome}" tem data de início definida`,
      Data_Geracao: agora, Setor_Destino: 'Comercial', Visto_Por: '', Status: 'Ativo', Nivel: 'warning',
      Link_ClickUp: projeto.Link_ClickUp || '',
    });
  }

  // Projeto próximo do vencimento do contrato (15 e 30 dias antes)
  if (projeto.Data_Entrega_Contrato && projeto.Status !== 'Concluído') {
    const hoje = new Date(); hoje.setHours(0,0,0,0);
    const entrega = new Date(projeto.Data_Entrega_Contrato);
    const diasRestantes = Math.floor((entrega - hoje) / 86400000);
    if (diasRestantes === 30 || diasRestantes === 15) {
      const id = `PROJETO_VENCE_EM_BREVE_${projeto.ID_Projeto}`;
      desired.set(id, {
        ID: id, Tipo_Alerta: 'PROJETO_VENCE_EM_BREVE', ID_Projeto: projeto.ID_Projeto,
        Mensagem: `[CONTRATO VENCE EM ${diasRestantes} DIAS] Projeto "${projeto.Nome}"`,
        Data_Geracao: agora, Setor_Destino: 'Coordenador', Visto_Por: '', Status: 'Ativo', Nivel: 'warning',
        Link_ClickUp: projeto.Link_ClickUp || '',
      });
    }
  }

  // Planejamento financeiro reprovado
  const planejamentos = ctx.planejamentos || await db.readSheet('Planejamentos');
  const planProjeto = planejamentos.find(pl => pl.ID_Projeto === projeto.ID_Projeto);
  if (planProjeto && planProjeto.Status === 'Reprovado') {
    const id = `PLAN_REPROVADO_${projeto.ID_Projeto}`;
    desired.set(id, {
      ID: id, Tipo_Alerta: 'PLANEJAMENTO_REPROVADO', ID_Projeto: projeto.ID_Projeto,
      Mensagem: `[PLANEJAMENTO REPROVADO] Projeto "${projeto.Nome}" teve o planejamento financeiro reprovado`,
      Data_Geracao: agora, Setor_Destino: 'PO', Visto_Por: '', Status: 'Ativo', Nivel: 'warning',
      Link_ClickUp: projeto.Link_ClickUp || '',
    });
  }

  // Alertas ClickUp já existentes só deste projeto
  const alertasAtual = ctx.alertasAtual || await db.readSheet('Alertas');
  const existentes = alertasAtual.filter(a => a.ID_Projeto === projeto.ID_Projeto && CLICKUP_TIPOS.has(a.Tipo_Alerta));

  // Remove todos os alertas antigos deste projeto antes de reinserir os atuais
  // (alertas vistos também são removidos — se a condição não existe mais, o alerta some)
  for (const a of existentes) {
    await db.deleteRowById('Alertas', 'ID', a.ID);
  }

  // O que as pessoas já limparam (Visto_Por, Visto_Registro) passa para o alerta recriado com o mesmo ID,
  // para o alerta limpado não voltar a cada sincronização (decisão do Beto, 05/12/2026).
  const desiredNormalized = require('../utils/alertasCentral').preservarLimpados([...desired.values()], existentes);
  if (desiredNormalized.length > 0) {
    await db.insertManyRows('Alertas', desiredNormalized);
  }

  if (desired.size > 0 || existentes.length > 0) {
    broadcast('alert', { count: desired.size, projetoId: projeto.ID_Projeto });
  }

  // Aprovações e Medições abertas do projeto, para o relatório semanal (lido do banco, sem chamar o ClickUp na hora).
  try {
    await gravarMarcos(tasks, projeto, ctx.marcosAtual);
  } catch (err) {
    console.warn('[ClickUp] Tarefas_Marco não gravadas:', err.message);
  }
}

async function gravarMarcos(tasks, projeto, marcosAtual) {
  const { extrairMarcos } = require('../utils/relatorioSemanal');
  const novas = extrairMarcos(tasks, projeto, { estaFechada: isClosed });
  const antigas = (marcosAtual || await db.readSheet('Tarefas_Marco')).filter(r => r.ID_Projeto === projeto.ID_Projeto);
  for (const r of antigas) await db.deleteRowById('Tarefas_Marco', 'ID', r.ID);
  if (novas.length > 0) await db.insertManyRows('Tarefas_Marco', novas);
}

// ── Atualizar status e progresso dos projetos ─────────────────────────────────

async function syncProjectStatuses(tasks, projetos, lists = []) {
  // Mapa listId → tasks
  const tasksByList = {};
  // Mapa folderId → tasks (para projetos-pasta que agregam todas as sub-listas)
  const tasksByFolder = {};
  for (const t of tasks) {
    if (!tasksByList[t._listId]) tasksByList[t._listId] = [];
    tasksByList[t._listId].push(t);
    if (t._folderId) {
      if (!tasksByFolder[t._folderId]) tasksByFolder[t._folderId] = [];
      tasksByFolder[t._folderId].push(t);
    }
  }

  // Mapa id → item (lista ou pasta) para backfill de datas
  const itemById = {};
  for (const l of lists) {
    itemById[l.id] = l;
    // Para pastas (_isFolder), também indexa pelo folderId
    if (l._isFolder) itemById[l._folderId] = l;
  }

  for (const project of projetos) {
    if (!project.ID_ClickUp) continue;
    // Projetos-pasta: agrega tarefas de todas as sub-listas via folderId
    // Projetos-lista: usa tasksByList
    const projectTasks = tasksByFolder[project.ID_ClickUp]?.length
      ? tasksByFolder[project.ID_ClickUp]
      : (tasksByList[project.ID_ClickUp] || []);
    if (projectTasks.length === 0) continue;

    const total = projectTasks.length;
    const done = projectTasks.filter(isClosed).length;
    const progresso = total > 0 ? Math.round((done / total) * 100) : 0;

    // Coleta responsáveis únicos de todas as tarefas do projeto
    const responsaveisSet = new Set();
    for (const t of projectTasks) {
      for (const a of (t.assignees || [])) {
        if (a.username) responsaveisSet.add(a.username);
      }
    }
    const novoResponsavel = [...responsaveisSet].join(', ');

    // Status da lista no ClickUp tem prioridade
    const itemInfo2 = itemById[project.ID_ClickUp];
    const listStatusRaw = (itemInfo2?.status?.status || '').toLowerCase();
    const listStatusClosed = listStatusRaw === 'closed' || listStatusRaw === 'complete' || listStatusRaw === 'fechado' || listStatusRaw === 'concluído' || listStatusRaw === 'concluido';

    const itemInfo = itemById[project.ID_ClickUp];
    const clienteAtual = project.Cliente || '';
    const novoCliente = clienteAtual || (itemInfo?.name && itemInfo._isFolder ? itemInfo.name : (itemInfo?._folderName || ''));
    const vencAtual = project.Data_Entrega_Contrato || '';
    // Data do ClickUp tem prioridade: sempre reflete a data atual do projeto no ClickUp
    const vencClickUp = itemInfo?.due_date ? new Date(parseInt(itemInfo.due_date)).toISOString().split('T')[0] : '';
    const novoVenc = vencClickUp || vencAtual;
    if (vencClickUp && vencClickUp !== vencAtual) {
      console.log(`[ClickUp] Data de entrega atualizada: "${project.Nome}" ${vencAtual || '(vazio)'} → ${vencClickUp}`);
    }
    const mudouCliente = novoCliente !== clienteAtual;
    const mudouVenc = novoVenc !== vencAtual;

    // "Atrasado" no projeto reflete o prazo de entrega do PROJETO (contrato), não
    // tarefas individuais atrasadas — tarefa atrasada isoladamente não atrasa o projeto.
    const hojeStr = new Date().toISOString().split('T')[0];
    const prazoVencido = !!novoVenc && novoVenc < hojeStr;

    let novoStatus = project.Status;
    // Concluido segue a LISTA do ClickUp (decisao 28/10/2026): todas as tarefas
    // fechadas nao bastam se a lista ainda esta aberta. So quando o item nao tem
    // status proprio (projeto-pasta) as tarefas decidem.
    if (listStatusClosed || (!listStatusRaw && done === total)) {
      novoStatus = 'Concluído';
    } else if (listStatusRaw === 'backlog' || listStatusRaw === 'a planejar') {
      novoStatus = 'Backlog';
    } else if (listStatusRaw === 'paralisado') {
      novoStatus = 'Paralisado';
    } else if (listStatusRaw === 'em analise' || listStatusRaw === 'em análise') {
      novoStatus = 'Em Análise';
    } else if (listStatusRaw === 'arquivado') {
      novoStatus = 'Arquivado';
    } else if (listStatusRaw === 'aguardando faturamento') {
      novoStatus = 'Aguardando Faturamento';
    } else if (listStatusRaw === 'pendencia' || listStatusRaw === 'pendência') {
      novoStatus = 'Pendência';
    } else if (prazoVencido) {
      novoStatus = 'Em Andamento (Atrasado)';
    } else {
      novoStatus = 'Em Andamento';
    }

    const mudouStatus = novoStatus !== project.Status;
    const mudouProgresso = String(progresso) !== String(project.Progresso_Perc);
    const mudouResponsavel = novoResponsavel !== (project.Responsavel || '');

    if (mudouStatus || mudouProgresso || mudouCliente || mudouVenc || mudouResponsavel) {
      await db.updateRowById('Projetos_Contratos', 'ID_Projeto', project.ID_Projeto, {
        ...project,
        Status: novoStatus,
        Progresso_Perc: String(progresso),
        Total_Tarefas: total,
        Cliente: novoCliente,
        Data_Entrega_Contrato: novoVenc,
        Data_Entrega_Planejada: project.Data_Entrega_Planejada || novoVenc,
        Responsavel: novoResponsavel || project.Responsavel || '',
        Atualizado_Em: new Date().toISOString(),
      });
      if (mudouStatus) console.log(`[ClickUp] Projeto "${project.Nome}" status → ${novoStatus}`);
      // Guarda quando o projeto foi encerrado (Concluído/Arquivado) ou voltou a andar; falha aqui nunca derruba a sincronização.
      if (mudouStatus) { try { await require('./fisicoFinanceiroService').registrarEncerramento({ db, projeto: project, novoStatus }); } catch (e) { console.error('[ClickUp] Marca de encerramento:', e.message); } }
      if (mudouCliente) console.log(`[ClickUp] Projeto "${project.Nome}" cliente → ${novoCliente}`);
      if (mudouResponsavel) console.log(`[ClickUp] Projeto "${project.Nome}" responsável → ${novoResponsavel || '(sem)'}`);
    }
  }
}

// ── Sincronização completa ────────────────────────────────────────────────────

let _syncing = false; // lock para evitar execuções simultâneas

async function syncClickUp(idProjeto = null, opts = {}) {
  if (_syncing) {
    console.log('[ClickUp] Sync já em andamento, ignorando nova chamada.');
    return;
  }
  _syncing = true;
  try {
    if (idProjeto) {
      await syncSingleProject(idProjeto);
    } else {
      await _doSync(opts);
    }
  } finally {
    _syncing = false;
  }
}

async function syncSingleProject(idProjeto) {
  console.log(`[ClickUp] Sync focado no projeto: ${idProjeto}`);
  const teamId = process.env.CLICKUP_TEAM_ID;
  
  // Buscar o projeto e garantir que tem ID do ClickUp
  const projeto = await db.findOne('Projetos_Contratos', (r) => r.ID_Projeto === idProjeto);
  if (!projeto || !projeto.ID_ClickUp) {
    console.warn(`[ClickUp] Projeto ${idProjeto} não encontrado ou sem vínculo ClickUp.`);
    return;
  }

  // Projetos de pasta (estilo Jota Barros): Nome === Setor
  const isFolderProject = projeto.Setor && projeto.Setor.trim() !== '' && projeto.Nome === projeto.Setor;
  
  const allTasks = [];
  const allLists = [];

  try {
    if (isFolderProject) {
      // É uma pasta: buscar todas as listas dentro dela
      const lists = await getLists(projeto.ID_ClickUp);
      for (const list of lists) {
        const tasks = await getTasks(list.id);
        const mappedTasks = tasks.map(t => ({
          ...t,
          _listId: list.id,
          _listName: list.name,
          _folderId: projeto.ID_ClickUp,
          _folderName: projeto.Nome
        }));
        allTasks.push(...mappedTasks);
        allLists.push({ id: list.id, name: list.name, _isFolder: false, _folderId: projeto.ID_ClickUp, _folderName: projeto.Nome });
      }
    } else {
      // É uma lista avulsa
      const tasks = await getTasks(projeto.ID_ClickUp);
      const mappedTasks = tasks.map(t => ({
        ...t,
        _listId: projeto.ID_ClickUp,
        _listName: projeto.Nome,
        _folderId: null,
        _folderName: null
      }));
      allTasks.push(...mappedTasks);
      allLists.push({ id: projeto.ID_ClickUp, name: projeto.Nome, _isFolder: false, _folderId: null, _folderName: null });
    }

    // 1. Sincroniza Status e Progresso
    await syncProjectStatuses(allTasks, [projeto], allLists);

    // 1b. Gera alertas (atrasada, sem responsável, etc.) deste projeto
    await gerarAlertasProjeto(allTasks, projeto);

    // 2. Sincroniza Horas Logadas — busca entries por tarefa (mais confiável, independente de list_id)
    const totalSynced = await syncHorasPorTask(allTasks, projeto);
    console.log(`[ClickUp] syncHorasPorTask: ${totalSynced} entries processadas para ${projeto.Nome}`);
    // Fallback time_spent para tarefas sem entries rastreadas
    await syncHorasDoTimespent(allTasks, projeto);

    broadcast('sync', { type: 'SYNC_PROJETO_CONCLUIDO', idProjeto });
  } catch (err) {
    console.error(`[ClickUp] Erro no sync focado do projeto ${projeto.Nome}:`, err.message);
    throw err;
  }
}

async function _doSync(opts = {}) {
  // Por padrao (ciclo de 15min), so revalida os lancamentos de horas recentes.
  // O historico completo (3 anos) so roda 1x/dia via cron separado (ver server.js) —
  // antes disso era refeito em TODO ciclo de 15min, ~400 chamadas a API do ClickUp
  // e um array gigante em memoria por ciclo, o que estava derrubando o processo
  // no Railway por falta de memoria (OOM, achado em 28/10/2026 a partir de um
  // crash real em producao). syncTimeEntries faz upsert — nao apaga nada que
  // nao veio na busca atual, entao reduzir a janela no ciclo frequente nao
  // perde historico: ele so deixa de ser re-verificado a cada 15min.
  const fullHistorico = opts.fullHistorico === true;
  // Sync leve (botão do Planejamento Físico, 06/12/2026): só estrutura, projetos e tarefas. Fica de fora o que é pesado ou de outro assunto:
  // OS Cliente, OS Interna, terceirizados (e o vínculo automático) e horas lançadas. A sincronização completa segue no ciclo automático e na Configuração.
  const leve = opts.leve === true;
  const teamId = process.env.CLICKUP_TEAM_ID;
  const spaceIdsEnv = (process.env.CLICKUP_SPACE_IDS || '').trim();

  if (!teamId) {
    console.warn('[ClickUp] CLICKUP_TEAM_ID não configurado. Sync ignorado.');
    return;
  }

  // Busca apenas o space "PROJETOS 2026" (ou os IDs configurados em CLICKUP_SPACE_IDS)
  let spaceIds;
  if (!spaceIdsEnv || spaceIdsEnv.toUpperCase() === 'ALL') {
    try {
      const spaces = await getSpaces(teamId);
      const SPACES_PERMITIDOS = ['PROJETOS 2026'];
      const filtrados = spaces.filter(s => SPACES_PERMITIDOS.includes((s.name || '').trim()));
      spaceIds = filtrados.map(s => s.id);
      console.log(`[ClickUp] Spaces encontrados: ${spaces.map(s => s.name).join(', ')}`);
      console.log(`[ClickUp] Sincronizando apenas: ${filtrados.map(s => s.name).join(', ')} (${spaceIds.length} space(s))`);
    } catch (err) {
      console.error('[ClickUp] Erro ao buscar spaces do time:', err.message);
      spaceIds = [];
    }
  } else {
    spaceIds = spaceIdsEnv.split(',').map((s) => s.trim());
  }

  const allLists = [];

  // 1a. FASE 1: coletar estrutura (pastas + listas) de todos os spaces → importar projetos
  // Isso é rápido (apenas folders/lists, sem tasks) e garante que os projetos existam mesmo
  // se a fase de tasks for interrompida.
  for (const spaceId of spaceIds) {
    try {
      const items = await getAllListsFromSpace(spaceId);
      allLists.push(...items);
      console.log(`[ClickUp] Space ${spaceId}: ${items.filter(i=>i._isFolder).length} pastas, ${items.filter(i=>!i._isFolder).length} listas avulsas.`);
    } catch (err) {
      console.error(`[ClickUp] Erro ao processar space ${spaceId}:`, err.message);
    }
  }

  // 2. Auto-importar novas pastas/listas como projetos (ANTES de buscar tasks)
  await autoImportProjects(allLists);

  // 3. Recarregar projetos após import
  const todosProjectos = await db.readSheet('Projetos_Contratos');

  // DIAG: auto-corrige ID_ClickUp de projetos cujo ID não existe em allLists mas nome da lista bate
  const allListIds = new Set(allLists.filter(i => !i._isFolder).map(i => i.id));
  const projSemMatch = todosProjectos.filter(p => p.ID_ClickUp && !allListIds.has(p.ID_ClickUp));
  console.log(`[ClickUp DIAG] ${projSemMatch.length} projetos com ID_ClickUp que NÃO existe em allLists.`);

  // Tenta corrigir: apenas projetos cujo nome começa com código no padrão "ARQ-2025-1", "INF-2023-5", etc.
  const codigoRegex = /^[A-Z]{2,8}[-_]\d{4}[-_]\d+/;
  // IDs de ClickUp já vinculados a outro projeto — nunca reatribuir um ID em uso,
  // isso é o que causava projetos duplicados apontando pra mesma lista.
  const idsEmUso = new Set(todosProjectos.map(p => p.ID_ClickUp).filter(Boolean));
  let correcoes = 0;
  for (const proj of projSemMatch) {
    const nome = proj.Nome || '';
    const codigoMatch = nome.match(codigoRegex);
    if (!codigoMatch) continue; // ignora projetos sem código no padrão
    const codigo = codigoMatch[0]; // ex: "ARQ-2025-1"
    const listasMatch = allLists.filter(l => !l._isFolder && l.name && l.name.startsWith(codigo));
    if (listasMatch.length === 1) { // só corrige se houver exatamente 1 lista com esse código
      const listaMatch = listasMatch[0];
      if (idsEmUso.has(listaMatch.id) && listaMatch.id !== proj.ID_ClickUp) {
        console.log(`[ClickUp FIX SKIP] "${proj.Nome}": lista "${listaMatch.name}" (${listaMatch.id}) já está vinculada a outro projeto.`);
        continue;
      }
      console.log(`[ClickUp FIX] "${proj.Nome}": ID_ClickUp ${proj.ID_ClickUp} → ${listaMatch.id} ("${listaMatch.name}")`);
      await db.updateRowById('Projetos_Contratos', 'ID_Projeto', proj.ID_Projeto, { ID_ClickUp: listaMatch.id });
      proj.ID_ClickUp = listaMatch.id;
      idsEmUso.add(listaMatch.id);
      correcoes++;
    } else if (listasMatch.length > 1) {
      console.log(`[ClickUp FIX SKIP] "${proj.Nome}": ${listasMatch.length} listas com código "${codigo}", ambíguo.`);
    }
  }
  if (correcoes > 0) console.log(`[ClickUp FIX] ${correcoes} ID_ClickUp corrigidos automaticamente.`);

  // 3a. Passagem leve: atualiza status de TODOS os projetos com base no status da lista no ClickUp
  // (não busca tasks — apenas usa allLists que já está em memória)
  const allListsById = {};
  for (const l of allLists) { if (!l._isFolder) allListsById[l.id] = l; }

  for (const projeto of todosProjectos) {
    if (!projeto.ID_ClickUp) continue;
    const listItem = allListsById[projeto.ID_ClickUp];
    if (!listItem) continue;
    const listStatusRaw = (listItem?.status?.status || '').toLowerCase().trim();
    if (!listStatusRaw) continue;

    const statusMap = {
      'closed': 'Concluído', 'complete': 'Concluído', 'concluído': 'Concluído', 'concluido': 'Concluído', 'fechado': 'Concluído',
      'backlog': 'Backlog', 'a planejar': 'Backlog',
      'paralisado': 'Paralisado',
      'em analise': 'Em Análise', 'em análise': 'Em Análise',
      'arquivado': 'Arquivado',
      'aguardando faturamento': 'Aguardando Faturamento',
      'pendencia': 'Pendência', 'pendência': 'Pendência',
      'em andamento': 'Em Andamento', 'in progress': 'Em Andamento', 'planejado': 'Em Andamento',
    };
    const novoStatus = statusMap[listStatusRaw];
    // "Em Andamento (Atrasado)" e calculado por syncProjectStatuses a partir do prazo;
    // a lista no ClickUp so diz "em andamento", entao nao rebaixa o atrasado aqui.
    const preservaAtrasado = novoStatus === 'Em Andamento' && projeto.Status === 'Em Andamento (Atrasado)';
    // Só atualiza se o status mudou E o novo status é conhecido (não sobrescreve com undefined)
    if (novoStatus && novoStatus !== projeto.Status && !preservaAtrasado) {
      console.log(`[ClickUp] Status leve: "${projeto.Nome}" ${projeto.Status} → ${novoStatus}`);
      await db.updateRowById('Projetos_Contratos', 'ID_Projeto', projeto.ID_Projeto, {
        ...projeto, Status: novoStatus, Atualizado_Em: new Date().toISOString(),
      });
      projeto.Status = novoStatus; // atualiza em memória para a fase seguinte
    }
  }

  const STATUS_ATIVOS = ['Em Andamento', 'Em Andamento (Atrasado)', 'Backlog', 'A Planejar', 'Planejado'];
  const projetos = todosProjectos.filter(p => p.ID_ClickUp && STATUS_ATIVOS.includes(p.Status));
  console.log(`[ClickUp] Sincronizando ${projetos.length}/${todosProjectos.length} projetos ativos.`);

  // 1b. FASE 2: processar tarefas projeto a projeto (sem acumular tudo na memória)
  const allTasks = []; // mantém apenas tarefas para alertas (limpas a cada projeto)
  const projetoClickUpIds = new Set(projetos.map(p => p.ID_ClickUp).filter(Boolean));
  const listasAtivas = allLists.filter(i =>
    !i._isFolder && projetoClickUpIds.has(i.id)
  );
  console.log(`[ClickUp] Buscando tarefas de ${listasAtivas.length} listas ativas.`);

  // Le Planejamentos e Alertas UMA vez pra sincronizacao inteira, em vez de um
  // db.readSheet/findRows por projeto dentro do loop abaixo (ver comentario em
  // gerarAlertasProjeto — isso sozinho explicava a maior parte do consumo
  // excessivo de transferencia no Neon, achado em 26/10/2026).
  const planejamentosParaAlertas = await db.readSheet('Planejamentos');
  const alertasParaSync = await db.readSheet('Alertas');
  let marcosParaSync = null;
  try { marcosParaSync = await db.readSheet('Tarefas_Marco'); } catch { marcosParaSync = null; }

  const tarefasAbertas = {}; // por projeto, para o retrato diário (denominador do cadastro)
  let listasComFalha = 0;
  const tarefasHistorico = []; // Aprovação e Medição (abertas e fechadas) para reconstruir o passado uma vez
  for (const item of listasAtivas) {
    try {
      const tasks = await getTasks(item.id);
      const mapped = tasks.map((t) => ({
        ...t,
        _listId: item.id,
        _listName: item.name,
        _folderId: item._folderId || null,
        _folderName: item._folderName || null,
        _spaceId: item._spaceId,
      }));
      // Processa status e alertas deste projeto imediatamente, sem esperar a sincronização inteira
      const projeto = projetos.find(p => p.ID_ClickUp === item.id);
      if (projeto) {
        await syncProjectStatuses(mapped, [projeto], [item]);
        await gerarAlertasProjeto(mapped, projeto, { planejamentos: planejamentosParaAlertas, alertasAtual: alertasParaSync, marcosAtual: marcosParaSync });
        const abertas = mapped.filter((t) => !isClosed(t));
        tarefasHistorico.push(...require('../utils/retratoPassado').extrairHistorico(mapped, projeto, { estaFechada: isClosed, emBacklog: isBacklog }));
        tarefasAbertas[projeto.ID_Projeto] = { abertas: abertas.length, semBacklog: abertas.filter((t) => !isBacklog(t)).length };
      }
      // Guarda so uma versao ENXUTA de cada task pro resto do sync (OS Interna,
      // mapa lista->projeto e fallback de time_spent). A task crua do ClickUp traz
      // custom_fields com type_config (todas as opcoes de todo dropdown) repetido
      // em cada task — acumular isso de ~400 listas era o que fazia o processo
      // chegar a 4GB+ (achado 28/10/2026 nas metricas do Railway).
      for (const t of mapped) {
        const osInterna = getCustomField(t, 'OS Interna');
        allTasks.push({
          id: t.id,
          name: t.name,
          time_spent: t.time_spent,
          assignees: (t.assignees || []).slice(0, 1).map(a => ({ username: a.username, email: a.email })),
          custom_fields: osInterna ? [{ name: 'OS Interna', type: 'text', value: String(osInterna) }] : [],
          _listId: t._listId,
          _folderId: t._folderId,
        });
      }
    } catch (err) {
      listasComFalha++;
      console.error(`[ClickUp] Erro ao buscar tarefas da lista ${item.name}:`, err.message);
    }
  }

  // Retrato diário do relatório da semana: uma foto por dia, depois que as tarefas foram lidas. Falha aqui nunca derruba a sincronização.
  try {
    const r = await require('./retratoService').gravarRetratoDiario({ db, tarefasAbertas, completa: listasComFalha === 0 });
    if (r.gravado) console.log(`[Retrato] ${r.data}: ${r.marcos} tarefas e ${r.linhas} medidas gravadas.`);
    else if (r.motivo !== 'ja_existe') console.warn(`[Retrato] ${r.data}: não gravado (${r.motivo}).`);
    const p = await require('./retratoService').gravarReconstrucao({ db, tarefas: tarefasHistorico, completa: listasComFalha === 0 });
    if (p.gravado) console.log(`[Retrato] Passado reconstruído (${p.datas.join(', ')}): ${p.marcos} tarefas e ${p.linhas} medidas.`);
  } catch (err) {
    console.error('[Retrato] Falha ao gravar o retrato diário:', err.message);
  }

  if (leve) {
    broadcast('sync', { type: 'SYNC_CONCLUIDO', totalTarefas: allTasks.length });
    console.log(`[ClickUp] Sync leve concluído: ${allTasks.length} tarefas, ${allLists.length} listas (sem OS Cliente, OS Interna, terceirizados e horas).`);
    return allTasks;
  }

  // 4a. Sincronizar campo "OS Cliente" das listas → Centro_Custo_OPP nos projetos
  await syncOsCliente(allLists, projetos);

  // 4b. Sincronizar campo "OS Interna" das tarefas → Nr_OS_OPP nas medições
  await syncOsInterna(allTasks);

  // 4c. Sincronizar terceirizados do espaço Gestão
  await syncTerceirizadosClickUp();

  // 6. Sincronizar horas logadas — fetch global por equipe com chunks de 3 dias (evita limite de 100/req)
  try {
    // Mapa listId → ID_Projeto para o match após o fetch global
    const listIdToProject = {};
    for (const p of projetos) {
      if (p.ID_ClickUp) listIdToProject[p.ID_ClickUp] = p.ID_Projeto;
    }
    for (const t of allTasks) {
      if (!t._listId) continue;
      const proj = projetos.find(p => p.ID_ClickUp === t._listId || p.ID_ClickUp === t._folderId);
      if (proj) listIdToProject[t._listId] = proj.ID_Projeto;
    }

    const teamId = process.env.CLICKUP_TEAM_ID;
    const end = Date.now();
    const janelaDias = fullHistorico ? 3 * 365 : 30; // full: 3 anos (1x/dia) · incremental: 30 dias (a cada 15min)
    const start = end - janelaDias * 24 * 60 * 60 * 1000;
    const chunkMs = 3 * 24 * 60 * 60 * 1000; // chunks de 3 dias (evita limite de 100/req)
    console.log(`[ClickUp] Sync de horas: janela ${fullHistorico ? 'COMPLETA (3 anos)' : 'incremental (30 dias)'}.`);
    const allTimeEntries = [];
    const seenEntryIds = new Set();
    let chunkStart = start;
    while (chunkStart < end) {
      const chunkEnd = Math.min(chunkStart + chunkMs, end);
      try {
        const res = await axios.get(`${BASE_URL}/team/${teamId}/time_entries`, {
          headers: getHeaders(),
          params: { start_date: chunkStart, end_date: chunkEnd },
        });
        for (const e of res.data.data || []) {
          if (seenEntryIds.has(e.id)) continue;
          seenEntryIds.add(e.id);
          const listId = e.task_location?.list_id || e.task?.list?.id;
          const folderId = e.task_location?.folder_id || e.task?.folder?.id;
          e._idProjeto = listIdToProject[listId] || listIdToProject[folderId] || '';
          allTimeEntries.push(e);
        }
      } catch (err) {
        console.warn(`[ClickUp] Chunk time entries ${new Date(chunkStart).toISOString().slice(0,10)}: ${err.message}`);
      }
      chunkStart = chunkEnd + 1;
    }
    const entriesPorProjeto = {};
    for (const e of allTimeEntries) {
      if (!e._idProjeto) continue;
      entriesPorProjeto[e._idProjeto] = (entriesPorProjeto[e._idProjeto] || 0) + 1;
    }
    const semProjeto = allTimeEntries.filter(e => !e._idProjeto).length;
    console.log(`[ClickUp] Total time entries: ${allTimeEntries.length} (${semProjeto} sem projeto mapeado, ${Object.keys(entriesPorProjeto).length} projetos cobertos)`);
    await syncTimeEntries(allTimeEntries, projetos, listIdToProject);
  } catch (err) {
    console.error('[ClickUp] Erro ao sincronizar time entries:', err.message);
  }

  // 6b. Fallback: sincroniza time_spent das tasks (captura horas manuais não retornadas pela API de entries)
  try {
    const logHorasParaFallback = await db.readSheet('Log_Horas');
    for (const projeto of projetos) {
      if (!projeto.ID_ClickUp) continue;
      const tasksDoProjeto = allTasks.filter(t => t._listId === projeto.ID_ClickUp || t._folderId === projeto.ID_ClickUp);
      if (tasksDoProjeto.length > 0) await syncHorasDoTimespent(tasksDoProjeto, projeto, { logHorasAtual: logHorasParaFallback });
    }
  } catch (err) {
    console.error('[ClickUp] Erro no fallback time_spent:', err.message);
  }

  broadcast('sync', { type: 'SYNC_CONCLUIDO', totalTarefas: allTasks.length });
  console.log(`[ClickUp] Sync concluído: ${allTasks.length} tarefas, ${allLists.length} listas.`);
  return allTasks;
}

// Sincroniza tarefas do espaço Gestão → Terceirizados (Solicitação, Contratação, Execução & Pagamento)
// Extrai campo "Ordem de Compra" e salva na aba Terceirizados do Google Sheets
async function syncTerceirizadosClickUp() {
  const teamId = process.env.CLICKUP_TEAM_ID;
  if (!teamId) throw new Error('CLICKUP_TEAM_ID não configurado');

  // Busca o espaço "Gestão" pelo nome — não precisa de variável extra
  let gestaoSpaceId = process.env.CLICKUP_GESTAO_SPACE_ID;
  if (!gestaoSpaceId) {
    const spaces = await getSpaces(teamId);
    // Prioriza match exato "Gestão", depois fallback para contains
    const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const gestaoSpace = spaces.find(s => norm(s.name) === 'gestao') || spaces.find(s => norm(s.name).includes('gestao') && !norm(s.name).includes('de ') && !norm(s.name).includes('demanda'));
    if (!gestaoSpace) throw new Error('Espaço "Gestão" não encontrado no ClickUp. Configure CLICKUP_GESTAO_SPACE_ID.');
    gestaoSpaceId = gestaoSpace.id;
    console.log(`[ClickUp Terc] Espaço Gestão encontrado automaticamente: ${gestaoSpace.name} (${gestaoSpaceId})`);
  }

  try {
    console.log('[ClickUp Terc] Sincronizando terceirizados do espaço Gestão...');
    const folders = await getFolders(gestaoSpaceId);
    const tercFolder = folders.find(f => f.name?.toLowerCase().includes('terceiriz'));
    if (!tercFolder) { console.log('[ClickUp Terc] Pasta Terceirizados não encontrada no espaço Gestão.'); return 0; }

    const LISTAS_ALVO = ['solicitação', 'contratação', 'execução', 'execucao', 'pagamento'];
    // "Cadastro de Terceirizados" é um catálogo de fornecedores, não uma
    // demanda de serviço — nunca deve virar registro na tabela Terceirizados.
    // Excluído explicitamente aqui (além de já não bater com LISTAS_ALVO) pra
    // não se repetir o problema de ~2000 registros de cadastro aparecendo
    // marcados "Cancelado" na tela de Demandas (não eram cancelamentos reais).
    const LISTAS_EXCLUIR = ['cadastro'];
    const allLists = await getLists(tercFolder.id);
    const lists = allLists.filter(l =>
      LISTAS_ALVO.some(kw => l.name?.toLowerCase().includes(kw)) &&
      !LISTAS_EXCLUIR.some(kw => l.name?.toLowerCase().includes(kw))
    );
    console.log(`[ClickUp Terc] Listas filtradas: ${lists.map(l => l.name).join(', ')}`);
    // getTasks(listId) ja percorre TODAS as paginas e ignora qualquer argumento
    // de pagina. Antes havia aqui um segundo laco de paginas em volta dele:
    // como as listas tem >100 tarefas, a condicao de parada nunca batia e a
    // lista inteira era baixada de novo sem fim, acumulando em allTasks ate
    // estourar a memoria (4GB) e derrubar o servidor a cada ~2h. Causa real do
    // OOM no Railway, achada em 29/10/2026.
    const allTasks = [];
    for (const list of lists) {
      const tasks = await getTasks(list.id);
      tasks.forEach(t => { t._listName = list.name; });
      allTasks.push(...tasks);
    }
    console.log(`[ClickUp Terc] ${allTasks.length} tarefas lidas de ${lists.length} listas.`);

    const existentes = await db.readSheet('Terceirizados');
    const projetos = await db.readSheet('Projetos_Contratos');
    // Só considera projeto REAL quem tem um dos 3 setores válidos. Isso evita
    // linkar tarefas de Terceirizados às próprias listas internas da pasta
    // Gestão/Terceirizados (ex: "Execução & Pagamento", "Gestão Contratual",
    // "Solicitação") que acabaram importadas como "projeto" por engano em
    // algum sync antigo — ficam com Setor vazio/errado e não são clientes.
    const SETORES_VALIDOS = ['Arquitetura', 'Saneamento', 'Infraestrutura'];
    const projetoByClickUp = {};
    for (const p of projetos) if (p.ID_ClickUp && SETORES_VALIDOS.includes(p.Setor)) projetoByClickUp[p.ID_ClickUp] = p;

    const porTaskId = Object.fromEntries(existentes.filter(r => r.ID_Tarefa_ClickUp).map(r => [r.ID_Tarefa_ClickUp, r]));

    // Varias tarefas de terceirizados apontam pra mesma tarefa de projeto:
    // busca cada tarefa ligada uma vez so por sync.
    const linkedCache = new Map();
    let atualizados = 0, criados = 0;
    for (const task of allTasks) {
      // Extrai "Ordem de Compra" — só o número (remove prefixo "OC " se existir)
      const ocRaw = getCustomField(task, 'Ordem de Compra') || getCustomField(task, 'ordem de compra') || '';
      const oc = ocRaw.toString().replace(/^OC\s*/i, '').trim();

      const etapa = task._listName || '';
      const status = task.status?.status || '';
      const responsavel = task.assignees?.map(a => a.username).join(', ') || '';
      const fornecedor = getCustomField(task, 'Fornecedor') || getCustomField(task, 'fornecedor') || '';
      // Campo personalizado "SETOR*" da própria tarefa — pedido do chefe,
      // em vez de depender só do Setor do projeto vinculado (que ficava em
      // branco quando o vínculo com o projeto falhava). getCustomField já
      // resolve dropdown certo; getAnyFieldContaining é só uma reserva pra
      // não quebrar se o nome exato do campo no ClickUp tiver alguma
      // variação (ex.: sem o "*", ou com espaço extra).
      const setorClickUp = getCustomField(task, 'SETOR*') || getAnyFieldContaining(task, 'setor') || '';
      const descricao = task.name || '';
      const dataEntrega = task.due_date ? new Date(parseInt(task.due_date)).toISOString().split('T')[0] : '';

      // Vincula ao projeto por ordem de confiança:
      // 1) linked_tasks — vínculo estrutural do ClickUp (a tarefa de
      //    Terceirizados aponta pra uma tarefa de verdade dentro da lista do
      //    projeto). Testado com 20 tarefas reais: 20/20 bateram certo. Cobre
      //    ~metade das tarefas (antes só ~2% tinha vínculo de algum tipo).
      // 2) campo "Local da Tarefa no projeto" (URL da lista) — fallback pra
      //    quem ainda usa esse campo manualmente.
      let idProjeto = '';
      const linkedTaskId = task.linked_tasks?.[0]?.task_id || '';
      if (linkedTaskId) {
        try {
          if (!linkedCache.has(linkedTaskId)) {
            const lt = await getTaskById(linkedTaskId);
            linkedCache.set(linkedTaskId, { list: { id: lt?.list?.id }, folder: { id: lt?.folder?.id } });
          }
          const linked = linkedCache.get(linkedTaskId);
          const listIdLinked = linked?.list?.id;
          const folderIdLinked = linked?.folder?.id;
          const projLinked = (listIdLinked && projetoByClickUp[listIdLinked]) || (folderIdLinked && projetoByClickUp[folderIdLinked]);
          if (projLinked) idProjeto = projLinked.ID_Projeto;
        } catch { /* tarefa ligada pode ter sido apagada — segue pro fallback */ }
      }
      if (!idProjeto) {
        const localUrl = getCustomField(task, 'Local da Tarefa no projeto') || '';
        const matchUrl = localUrl.match(/\/li\/(\d+)/);
        const listId = matchUrl ? matchUrl[1] : '';
        const projetoVinculado = listId ? projetoByClickUp[listId] : null;
        idProjeto = projetoVinculado?.ID_Projeto || '';
      }

      const existente = porTaskId[task.id];
      // Vínculo de terceirização (bloco 2.2): guarda as tarefas ligadas à comercial (só leitura do ClickUp); a tela casa com o idTarefa do item do plano.
      const tarefasLigadas = idsLigados(task).join(',');
      // Criação da tarefa comercial no ClickUp (linha de corte do vínculo automático). Só leitura.
      const tarefaCriadaEm = task.date_created && Number.isFinite(parseInt(task.date_created)) ? new Date(parseInt(task.date_created)).toISOString() : '';
      if (existente) {
        // Status simplificado (Solicitado/Confirmado) tem que acompanhar a
        // etapa atual — antes ficava travado no valor da primeira sincronização,
        // então uma tarefa que já chegou em Execução & Pagamento continuava
        // aparecendo como "Solicitado" pra sempre (some da aba "Contratos
        // ativos", que esconde Solicitado). Nunca mexe se já foi Cancelado.
        const statusCalculado = etapa.includes('Execução') ? 'Confirmado' : etapa.includes('Contratação') ? 'Confirmado' : 'Solicitado';
        const statusFinal = existente.Status === 'Cancelado' ? 'Cancelado' : statusCalculado;
        const statusDesatualizado = existente.Status !== statusFinal;

        const ocMudou = oc && existente.OC !== oc;
        const statusMudou = existente.Status_ClickUp !== status;
        const etapaMudou = existente.Etapa_ClickUp !== etapa;
        const respMudou = responsavel && existente.Responsavel !== responsavel;
        const projetoMudou = idProjeto && existente.ID_Projeto !== idProjeto;
        // Sem isso, um Fornecedor salvo errado uma vez (ex: JSON cru de uma
        // versão antiga do parser) nunca se corrigia sozinho num re-sync,
        // porque nenhuma outra condição mudava pra essas tarefas.
        const fornecedorMudou = fornecedor && existente.Fornecedor !== fornecedor;
        // Mesma lógica do Fornecedor: sem isso, um Setor vazio ou errado de
        // um sync antigo (antes desse campo existir) nunca se corrigia.
        const setorMudou = setorClickUp && existente.Setor !== setorClickUp;
        const ligadasMudaram = (existente.IDs_Tarefas_Ligadas || '') !== tarefasLigadas;
        const faltaCriacao = !!tarefaCriadaEm && !existente.Tarefa_Criada_Em;
        if (faltaCriacao || ocMudou || statusMudou || etapaMudou || respMudou || projetoMudou || fornecedorMudou || setorMudou || ligadasMudaram || statusDesatualizado || !existente.Responsavel) {
          await db.updateRowById('Terceirizados', 'ID', existente.ID, {
            ...existente,
            OC: oc || existente.OC || '',
            Status: statusFinal,
            Status_ClickUp: status,
            Etapa_ClickUp: etapa,
            Responsavel: responsavel || existente.Responsavel || '',
            Fornecedor: fornecedor || existente.Fornecedor || '',
            Setor: setorClickUp || existente.Setor || '',
            ID_Projeto: idProjeto || existente.ID_Projeto || '',
            IDs_Tarefas_Ligadas: tarefasLigadas,
            Tarefa_Criada_Em: existente.Tarefa_Criada_Em || tarefaCriadaEm,
          });
          atualizados++;
        }
      } else {
        // Cria novo registro
        await db.insertRow('Terceirizados', {
          ID: uuidv4(),
          ID_Projeto: idProjeto,
          Servico: descricao,
          Fornecedor: fornecedor,
          Setor: setorClickUp,
          Valor_Contratado: '',
          Valor_Pago: '',
          Status: etapa.includes('Execução') ? 'Confirmado' : etapa.includes('Contratação') ? 'Confirmado' : 'Solicitado',
          ID_Tarefa_ClickUp: task.id,
          ID_Medicao_Vinculada: '',
          Percentual_do_Total: '',
          Data_Entrega_Prevista: dataEntrega,
          Data_Entrega_Real: '',
          Observacao: '',
          Aprovado_Por: '',
          Criado_Em: new Date().toISOString(),
          OC: oc,
          Status_ClickUp: status,
          Etapa_ClickUp: etapa,
          Responsavel: responsavel,
          Fornecedor: fornecedor,
          IDs_Tarefas_Ligadas: tarefasLigadas,
          Tarefa_Criada_Em: tarefaCriadaEm,
        });
        criados++;
      }
    }
    // Remove registros que vieram de listas fora das 3 alvo (ex: "Cadastro de Tercei... 2020")
    const taskIdsAlvo = new Set(allTasks.map(t => t.id));
    const paraRemover = existentes.filter(r =>
      r.ID_Tarefa_ClickUp &&
      !taskIdsAlvo.has(r.ID_Tarefa_ClickUp)
    );
    let removidos = 0;
    for (const r of paraRemover) {
      await db.updateRowById('Terceirizados', 'ID', r.ID, { ...r, Status: 'Cancelado' });
      removidos++;
    }
    console.log(`[ClickUp Terc] Concluído: ${criados} criados, ${atualizados} atualizados, ${removidos} removidos, ${allTasks.length} tarefas processadas.`);
    // Vínculo automático das solicitações novas (atrás de chave; nunca derruba a sincronização).
    try { await require('./vinculoTerceirizacaoAutomatico').vincularAutomaticamente(db); } catch (e) { console.error('[Vinculo Terc Auto] Erro:', e.message); }
    return allTasks.length;
  } catch (err) {
    console.error('[ClickUp Terc] Erro ao sincronizar terceirizados:', err.message);
    return 0;
  }
}

// Lê campo "OS Interna" de cada tarefa do ClickUp e atualiza Nr_OS_OPP nas medições vinculadas
async function syncOsInterna(allTasks) {
  try {
    const medicoes = await db.readSheet('Medicoes');
    // Índice: ID_Tarefa_ClickUp → medição
    const medicaoByTask = {};
    for (const m of medicoes) {
      if (m.ID_Tarefa_ClickUp) medicaoByTask[m.ID_Tarefa_ClickUp] = m;
    }

    let atualizadas = 0;
    for (const task of allTasks) {
      const osInterna = getCustomField(task, 'OS Interna');
      if (!osInterna) continue;

      const medicao = medicaoByTask[task.id];
      if (!medicao) continue;

      // Só atualiza se o valor mudou
      if ((medicao.Nr_OS_OPP || '') === String(osInterna)) continue;

      await db.updateRowById('Medicoes', 'ID_Medicao', medicao.ID_Medicao, {
        ...medicao,
        Nr_OS_OPP: String(osInterna),
      });
      atualizadas++;
    }

    if (atualizadas > 0) {
      console.log(`[ClickUp] OS Interna: ${atualizadas} medições atualizadas com Nr_OS_OPP.`);
    }
  } catch (err) {
    console.error('[ClickUp] Erro ao sincronizar OS Interna:', err.message);
  }
}

// Lê campo "OS Cliente" das listas do ClickUp e salva em Centro_Custo_OPP
async function syncOsCliente(allLists, projetos) {
  // Mapa ID_ClickUp → projeto
  const projetoByClickUp = {};
  for (const p of projetos) {
    if (p.ID_ClickUp) projetoByClickUp[p.ID_ClickUp] = p;
  }

  let atualizados = 0;
  for (const list of allLists) {
    if (list._isFolder) continue;
    const projeto = projetoByClickUp[list.id];
    if (!projeto) continue;

    try {
      const fields = await getListFields(list.id);
      const osField = fields.find(f => f.name === 'OS Cliente');
      if (!osField || !osField.value) continue;

      const novoOS = String(osField.value).trim();
      if (!novoOS || novoOS === (projeto.Centro_Custo_OPP || '')) continue;

      await db.updateRowById('Projetos_Contratos', 'ID_Projeto', projeto.ID_Projeto, {
        ...projeto,
        Centro_Custo_OPP: novoOS,
        Atualizado_Em: new Date().toISOString(),
      });
      console.log(`[ClickUp] OS Cliente "${novoOS}" → ${projeto.Nome}`);
      atualizados++;
    } catch (err) {
      // Silencia erros por lista individual para não travar o sync
    }
  }

  if (atualizados > 0) {
    console.log(`[ClickUp] OS Cliente: ${atualizados} projetos com Centro_Custo_OPP atualizado.`);
  }
}

// Busca time entries de uma tarefa específica via API correta do ClickUp v2
async function getTimeEntriesByTask(taskId) {
  const teamId = process.env.CLICKUP_TEAM_ID;
  try {
    const res = await axios.get(`${BASE_URL}/team/${teamId}/time_entries`, {
      headers: getHeaders(),
      params: {
        task_id: taskId,
        start_date: Date.now() - 365 * 24 * 60 * 60 * 1000,
        end_date: Date.now(),
      },
    });
    return res.data.data || [];
  } catch (err) {
    if (!getTimeEntriesByTask._loggedOnce) {
      console.warn(`[ClickUp] getTimeEntriesByTask ${taskId}:`, err.response?.status, err.response?.data?.err || err.message);
      getTimeEntriesByTask._loggedOnce = true;
    }
    return [];
  }
}

// Sincroniza horas buscando time entries de cada task individualmente (mais confiável que filtro por lista)
async function syncHorasPorTask(tasks, projeto) {
  let novos = 0, atualizados = 0;
  getTimeEntriesByTask._loggedOnce = false;
  // Lê Log_Horas UMA vez antes do loop, em vez de um db.findOne (= leitura
  // completa da tabela) por time entry — achado em 22/10/2026 investigando
  // o estouro de cota de saída do Supabase: com a tabela girando ~3000
  // linhas, cada sync de projeto rodava milhares de leituras completas só
  // aqui.
  const logHorasAtual = await db.readSheet('Log_Horas');
  const porEntryId = new Map(logHorasAtual.map(r => [String(r.ID_TimeEntry_ClickUp), r]));
  for (const task of tasks) {
    try {
      const entries = await getTimeEntriesByTask(task.id);
      for (const entry of entries) {
        const horas = entry.duration ? (parseFloat(entry.duration) / 3600000).toFixed(2) : '0';
        if (parseFloat(horas) === 0) continue;
        const entryId = String(entry.id);
        const colaborador = entry.user?.username || entry.user?.email || task.assignees?.[0]?.username || 'Não identificado';
        const exists = porEntryId.get(entryId);
        if (!exists) {
          const novaLinha = {
            ID: entryId,
            ID_Projeto: projeto.ID_Projeto,
            Colaborador: colaborador,
            Horas_Estimadas: '',
            Horas_Logadas: horas,
            Custo_Calculado: '',
            Data: entry.start ? new Date(parseInt(entry.start)).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
            ID_TimeEntry_ClickUp: entryId,
          };
          await db.insertRow('Log_Horas', novaLinha);
          porEntryId.set(entryId, novaLinha);
          novos++;
        } else if (parseFloat(exists.Horas_Logadas).toFixed(2) !== horas) {
          const atualizada = { ...exists, Horas_Logadas: horas };
          await db.updateRowById('Log_Horas', 'ID_TimeEntry_ClickUp', entryId, atualizada);
          porEntryId.set(entryId, atualizada);
          atualizados++;
        }
      }
    } catch { /* ignora erros por task */ }
  }
  if (novos > 0 || atualizados > 0) {
    console.log(`[ClickUp] syncHorasPorTask ${projeto.Nome}: ${novos} novos, ${atualizados} atualizados`);
  }
  return novos + atualizados;
}

// Fallback: extrai horas do campo time_spent das tasks (captura lançamentos manuais)
async function syncHorasDoTimespent(tasks, projeto, ctx = {}) {
  let salvos = 0;
  // Mesma correção do syncHorasPorTask acima: lê Log_Horas uma vez, não por task.
  // ctx.logHorasAtual permite ao chamador (loop 6b de _doSync) passar uma leitura
  // já feita uma vez pra sincronização inteira, em vez de 1 leitura completa de
  // Log_Horas por projeto ativo — mesmo padrão do achado de 26/10/2026 em
  // gerarAlertasProjeto/Alertas.
  const logHorasAtual = ctx.logHorasAtual || await db.readSheet('Log_Horas');
  const porEntryId = new Map(logHorasAtual.map(r => [String(r.ID_TimeEntry_ClickUp), r]));
  for (const task of tasks) {
    if (!task.time_spent || parseInt(task.time_spent) === 0) continue;
    const horas = (parseInt(task.time_spent) / 3600000).toFixed(2);
    const entryId = `timespent_${task.id}`;
    const assignee = task.assignees?.[0]?.username || task.assignees?.[0]?.email || 'Não identificado';

    try {
      const exists = porEntryId.get(entryId);
      if (!exists) {
        const novaLinha = {
          ID: entryId,
          ID_Projeto: projeto.ID_Projeto,
          Colaborador: assignee,
          Horas_Estimadas: '',
          Horas_Logadas: horas,
          Custo_Calculado: '',
          Data: new Date().toISOString().split('T')[0],
          ID_TimeEntry_ClickUp: entryId,
        };
        await db.insertRow('Log_Horas', novaLinha);
        porEntryId.set(entryId, novaLinha);
        console.log(`[ClickUp] time_spent NOVO "${task.name}": ${horas}h → projeto=${projeto.ID_Projeto}`);
        salvos++;
      } else {
        if (parseFloat(exists.Horas_Logadas).toFixed(2) !== horas || exists.ID_Projeto !== projeto.ID_Projeto) {
          const atualizada = { ...exists, Horas_Logadas: horas, ID_Projeto: projeto.ID_Projeto };
          await db.updateRowById('Log_Horas', 'ID_TimeEntry_ClickUp', entryId, atualizada);
          porEntryId.set(entryId, atualizada);
          console.log(`[ClickUp] time_spent ATUALIZADO "${task.name}": ${horas}h`);
          salvos++;
        }
      }
    } catch (err) {
      console.error(`[ClickUp] time_spent ERRO "${task.name}":`, err.message);
    }
  }
  console.log(`[ClickUp] syncHorasDoTimespent ${projeto.Nome}: ${salvos} salvos de ${tasks.filter(t => parseInt(t.time_spent) > 0).length} tasks com horas`);
}

async function syncTimeEntries(timeEntries, projetos, extraListMap = {}) {
  console.log(`[ClickUp] Sincronizando ${timeEntries.length} time entries...`);

  // Map: qualquer ID_ClickUp do projeto → ID_Projeto (lista ou pasta)
  const projectById = {};
  for (const p of projetos || []) {
    if (p.ID_ClickUp) projectById[p.ID_ClickUp] = p.ID_Projeto;
  }

  let novos = 0;
  let atualizados = 0;

  const uniqueListIds = [...new Set(timeEntries.map(e => e.task_location?.list_id || e.task?.list?.id).filter(Boolean))];
  const uniqueFolderIds = [...new Set(timeEntries.map(e => e.task_location?.folder_id || e.task?.folder?.id).filter(Boolean))];
  console.log(`[ClickUp] ${timeEntries.length} entries · list_ids: ${uniqueListIds.slice(0,10).join(',')} · folder_ids: ${uniqueFolderIds.slice(0,10).join(',')}`);
  console.log(`[ClickUp] projectById keys: ${Object.keys(projectById).join(', ')}`);
  console.log(`[ClickUp] extraListMap keys: ${Object.keys(extraListMap).slice(0,10).join(', ')}`);

  // Lê Log_Horas UMA vez pra sincronização inteira, em vez de um db.findOne
  // (= leitura completa da tabela) por time entry — era o maior responsável
  // pelo estouro de cota de saída do Supabase (achado em 22/10/2026): essa
  // função sozinha processa todas as time entries de 3 anos a cada ciclo de
  // 15min, então virava milhares de leituras completas por ciclo.
  const logHorasAtual = await db.readSheet('Log_Horas');
  const porEntryId = new Map(logHorasAtual.map(r => [String(r.ID_TimeEntry_ClickUp), r]));

  for (const entry of timeEntries) {
    const listId    = entry.task_location?.list_id  || entry.task?.list?.id;
    const folderId  = entry.task_location?.folder_id || entry.task?.folder?.id;

    // Prioridade: tag da busca por lista → listId direto → folderId → extraListMap
    const idProjeto = entry._idProjeto || projectById[listId] || projectById[folderId] || extraListMap[listId] || '';

    if (!idProjeto) continue;

    const horasLogadas = entry.duration ? (parseFloat(entry.duration) / 3600000).toFixed(2) : '0';
    const entryIdStr = String(entry.id);

    try {
      const exists = porEntryId.get(entryIdStr);

      if (!exists) {
        const novaLinha = {
          ID: entryIdStr,
          ID_Projeto: idProjeto,
          Colaborador: entry.user?.username || entry.user?.email || '',
          Horas_Estimadas: '',
          Horas_Logadas: horasLogadas,
          Custo_Calculado: '',
          Data: entry.start ? new Date(parseInt(entry.start)).toISOString().split('T')[0] : '',
          ID_TimeEntry_ClickUp: entryIdStr,
        };
        await db.insertRow('Log_Horas', novaLinha);
        porEntryId.set(entryIdStr, novaLinha);
        novos++;
      } else {
        // Normaliza para comparação (Sheets pode retornar string ou numero)
        const currentVal = parseFloat(exists.Horas_Logadas || 0).toFixed(2);
        if (currentVal !== horasLogadas) {
          const atualizada = { ...exists, Horas_Logadas: horasLogadas };
          await db.updateRowById('Log_Horas', 'ID_TimeEntry_ClickUp', entryIdStr, atualizada);
          porEntryId.set(entryIdStr, atualizada);
          console.log(`[ClickUp] Time entry ${entry.id} atualizado: ${currentVal}h → ${horasLogadas}h`);
          atualizados++;
        }
      }
    } catch (err) {
      console.error(`[ClickUp] Erro ao processar entry ${entry.id}:`, err.message);
    }
  }
  console.log(`[ClickUp] Sync de horas finalizado. Novos: ${novos}, Atualizados: ${atualizados}`);
}

// ── Webhooks ──────────────────────────────────────────────────────────────────

async function registerWebhook(teamId) {
  const baseUrl = process.env.CLICKUP_WEBHOOK_BASE_URL;
  if (!baseUrl) {
    console.warn('[ClickUp] CLICKUP_WEBHOOK_BASE_URL não configurado. Webhooks desativados.');
    return;
  }

  try {
    const res = await axios.post(
      `${BASE_URL}/team/${teamId}/webhook`,
      {
        endpoint: `${baseUrl}/api/clickup/webhook`,
        events: ['taskStatusUpdated', 'taskAssigneeUpdated', 'taskDueDateUpdated', 'taskTimeEstimateUpdated'],
      },
      { headers: getHeaders() }
    );
    console.log('[ClickUp] Webhook registrado:', res.data.id);
    return res.data;
  } catch (err) {
    console.error('[ClickUp] Erro ao registrar webhook:', err.response?.data || err.message);
  }
}

/**
 * Processa um evento de webhook recebido do ClickUp.
 * Atualiza status em tempo real sem esperar o cron.
 */
async function processWebhookEvent(event) {
  const { event: eventType, task_id } = event;
  console.log(`[ClickUp Webhook] ${eventType} para tarefa ${task_id}`);

  try {
    const task = await getTaskById(task_id);
    const listId = task.list?.id;
    const projetos = await db.readSheet('Projetos_Contratos');
    const project = projetos.find((p) => p.ID_ClickUp === listId);
    if (!project) return;

    const agora = new Date().toISOString();

    if (eventType === 'taskStatusUpdated') {
      const newStatus = task.status?.status || '';
      const critico = ['paralisado', 'bloqueado', 'cancelado', 'archived'].includes(newStatus.toLowerCase());
      if (critico) {
        const msg = `Status crítico: tarefa "${task.name}" → ${newStatus} (${project.Nome})`;
        await db.insertRow('Alertas', {
          ID: uuidv4(),
          Tipo_Alerta: 'STATUS_CRITICO',
          ID_Projeto: project.ID_Projeto,
          Mensagem: msg,
          Data_Geracao: agora,
          Setor_Destino: 'Coordenador',
          Visto_Por: '',
          Status: 'Ativo',
          Nivel: 'error',
        });
        broadcast('alert', { type: 'STATUS_CRITICO', projectId: project.ID_Projeto, message: msg });
      }
      // Sincroniza apenas o projeto afetado, não o workspace inteiro
      syncClickUp(project.ID_Projeto).catch(() => {});
    }

    if (eventType === 'taskDueDateUpdated') {
      const msg = `Prazo alterado: "${task.name}" — verifique impacto nas medições (${project.Nome})`;
      await db.insertRow('Alertas', {
        ID: uuidv4(),
        Tipo_Alerta: 'PRAZO_ALTERADO',
        ID_Projeto: project.ID_Projeto,
        Mensagem: msg,
        Data_Geracao: agora,
        Setor_Destino: 'Financeiro',
        Visto_Por: '',
        Status: 'Ativo',
        Nivel: 'warning',
      });
      broadcast('alert', { type: 'PRAZO_ALTERADO', projectId: project.ID_Projeto, message: msg });
    }

    if (eventType === 'taskAssigneeUpdated') {
      // Se ficou sem responsável, gera alerta
      if (!emBacklog(task) && (!task.assignees || task.assignees.length === 0)) {
        const msg = `Tarefa sem responsável: "${task.name}" (${project.Nome})`;
        await db.insertRow('Alertas', {
          ID: uuidv4(),
          Tipo_Alerta: 'SEM_RESPONSAVEL',
          ID_Projeto: project.ID_Projeto,
          Mensagem: msg,
          Data_Geracao: agora,
          Setor_Destino: 'PO',
          Visto_Por: '',
          Status: 'Ativo',
          Nivel: 'info',
        });
        broadcast('alert', { type: 'SEM_RESPONSAVEL', projectId: project.ID_Projeto, message: msg });
      }
    }
  } catch (err) {
    console.error('[ClickUp Webhook] Erro ao processar evento:', err.message);
  }
}

// ── Calcular progresso em tempo real (para relatórios) ─────────────────────────

async function getProjectProgressFromClickUp(clickupId) {
  try {
    if (!clickupId) return null;

    // Tenta usar como folder (pasta de projeto) primeiro
    let allTasks = [];

    // Tenta como folder
    try {
      const lists = await getLists(clickupId);
      for (const list of lists) {
        const tasks = await getTasks(list.id);
        allTasks.push(...tasks);
      }
    } catch {
      // Se falhar como folder, tenta como list
      try {
        const tasks = await getTasks(clickupId);
        allTasks = tasks;
      } catch {
        return null;
      }
    }

    if (allTasks.length === 0) return 0;

    const done = allTasks.filter(isClosed).length;
    const progresso = Math.round((done / allTasks.length) * 100);
    return progresso;
  } catch (err) {
    console.error(`[ClickUp] Erro ao calcular progresso do projeto ${clickupId}:`, err.message);
    return null;
  }
}

// Extrai o ID da tarefa de uma URL do ClickUp. Aceita tanto o formato curto
// (https://app.clickup.com/t/TASKID) quanto o formato com o ID do time na
// frente (https://app.clickup.com/t/TEAMID/TASKID, que é o que o "Copy link"
// gera nesse workspace) — nesse segundo caso o ID da tarefa é sempre o
// ÚLTIMO pedaço depois de "/t/", nunca o primeiro.
function extrairTaskId(url) {
  if (!url) return null;
  const m = url.match(/\/t\/([a-z0-9-]+(?:\/[a-z0-9-]+)?)/i);
  if (!m) return null;
  const partes = m[1].split('/').filter(Boolean);
  return partes[partes.length - 1] || null;
}

// Posta um comentário em uma tarefa do ClickUp
async function criarComentarioTask(taskId, texto) {
  if (!taskId) return null;
  const res = await axios.post(
    `${BASE_URL}/task/${taskId}/comment`,
    { comment_text: texto, notify_all: true },
    { headers: getHeaders() }
  );
  return res.data;
}

// ── Membros do time (pra casar e-mail do usuário PAR com a conta ClickUp
// dele e poder @mencionar) — cacheado 10min pra não bater na API toda hora.
let _teamMembersCache = null;
let _teamMembersCacheAt = 0;
const TEAM_CACHE_TTL_MS = 10 * 60 * 1000;

async function getTeamMembers() {
  const teamId = process.env.CLICKUP_TEAM_ID;
  if (!teamId) return [];
  const agora = Date.now();
  if (_teamMembersCache && (agora - _teamMembersCacheAt) < TEAM_CACHE_TTL_MS) return _teamMembersCache;
  try {
    const res = await axios.get(`${BASE_URL}/team/${teamId}`, { headers: getHeaders() });
    const membros = (res.data?.team?.members || [])
      .map(m => ({ id: m.user?.id, username: m.user?.username, email: m.user?.email }))
      .filter(m => m.id);
    _teamMembersCache = membros;
    _teamMembersCacheAt = agora;
    return membros;
  } catch (err) {
    console.error('[ClickUp] Erro ao buscar membros do time:', err.message);
    return _teamMembersCache || [];
  }
}

// Remove acentos e baixa a caixa, pra comparar nomes sem depender de
// digitação idêntica ("Cássio" === "cassio").
function normalizarNome(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().trim();
}

// Acha o ID ClickUp de uma pessoa pelo nome (ou pedaço do nome) — casa contra
// o username da conta ClickUp. Tenta: username igual ao nome inteiro; senão,
// o primeiro nome dado está contido no username (ex: "Cassio Dultra" casa
// com username "Cassio Dultra" ou só "Cassio"). Retorna null se não achar —
// quem chama decide o que fazer (hoje: só não menciona essa pessoa).
async function encontrarClickUpIdPorNome(nome) {
  const alvo = normalizarNome(nome);
  if (!alvo) return null;
  const primeiroNome = alvo.split(' ')[0];
  const membros = await getTeamMembers();
  const exato = membros.find(m => normalizarNome(m.username) === alvo);
  if (exato) return exato.id;
  const parcial = membros.find(m => {
    const un = normalizarNome(m.username);
    return un.includes(alvo) || un.includes(primeiroNome);
  });
  return parcial ? parcial.id : null;
}

// Posta um comentário tentando @mencionar (notificação direta e garantida,
// não depende da pessoa já estar seguindo a tarefa) quem for encontrado na
// ClickUp — por e-mail (`emails`, casamento com o e-mail de login do PAR) ou
// por nome (`nomes`, casamento com o username da conta ClickUp). Quem não
// for encontrado por nenhum dos dois simplesmente não é mencionado — o
// comentário sai do mesmo jeito (com notify_all), então ninguém deixa de
// ver, só não recebe o ping direto.
// Resolve nomes/e-mails em IDs de conta ClickUp — pedaço comum reaproveitado
// tanto pro comentário em tarefa quanto em lista (ver abaixo).
async function resolverIdsMencao({ emails = [], nomes = [] } = {}) {
  const emailsLimpos = [...new Set((emails || []).filter(Boolean).map(e => String(e).toLowerCase().trim()))];
  const idsEncontrados = new Set();
  const naoEncontrados = [];

  if (emailsLimpos.length > 0) {
    const membros = await getTeamMembers();
    for (const email of emailsLimpos) {
      const m = membros.find(mm => mm.email && String(mm.email).toLowerCase().trim() === email);
      if (m) idsEncontrados.add(m.id); else naoEncontrados.push(email);
    }
  }
  for (const nome of (nomes || []).filter(Boolean)) {
    const id = await encontrarClickUpIdPorNome(nome);
    if (id) idsEncontrados.add(id); else naoEncontrados.push(nome);
  }
  if (naoEncontrados.length > 0) {
    console.log(`[ClickUp] Não achei conta ClickUp pra: ${naoEncontrados.join(', ')} — comentário postado sem mencionar essa(s) pessoa(s).`);
  }
  return idsEncontrados;
}

function montarPartesComentario(texto, idsEncontrados) {
  const partes = [{ text: texto }];
  if (idsEncontrados.size > 0) {
    partes.push({ text: '\n\n' });
    for (const id of idsEncontrados) {
      partes.push({ type: 'tag', user: { id } });
      partes.push({ text: ' ' });
    }
  }
  return partes;
}

async function criarComentarioComMencoes(taskId, texto, opts = {}) {
  if (!taskId) return null;
  const ids = await resolverIdsMencao(opts);
  const partes = montarPartesComentario(texto, ids);
  const res = await axios.post(
    `${BASE_URL}/task/${taskId}/comment`,
    { comment: partes, notify_all: true },
    { headers: getHeaders() }
  );
  return res.data;
}

// Mesma ideia do comentário com @menção acima, só que postando na LISTA do
// ClickUp inteira (o projeto) em vez de numa tarefa específica. Usado nas
// notificações de planejamento — em vez de depender de achar "a" tarefa
// certa dentro do projeto (nem sempre tem uma só, ou nenhuma com o nome
// esperado), comenta direto no lugar mais geral que sempre existe: a lista
// que representa o projeto no ClickUp (Projetos_Contratos.ID_ClickUp).
async function criarComentarioListaComMencoes(listId, texto, opts = {}) {
  if (!listId) return null;
  const ids = await resolverIdsMencao(opts);
  const partes = montarPartesComentario(texto, ids);
  const res = await axios.post(
    `${BASE_URL}/list/${listId}/comment`,
    { comment: partes, notify_all: true },
    { headers: getHeaders() }
  );
  return res.data;
}

// Extrai o ID da lista de uma URL do ClickUp (https://app.clickup.com/TEAMID/v/li/LISTID)
// — serve de último recurso quando o projeto ainda não tem o vínculo
// automático com a lista (ID_ClickUp), por exemplo um projeto criado na mão
// direto no PAR em vez de importado do ClickUp.
function extrairListaId(url) {
  if (!url) return null;
  const m = url.match(/\/li\/(\d+)/i);
  return m ? m[1] : null;
}

module.exports = {
  syncClickUp,
  syncTerceirizadosClickUp,
  isSyncing: () => _syncing,
  syncSingleProject,
  getTaskById,
  getSpaces,
  getLists,
  getTasks,
  getTimeEntries,
  getTimeEntriesByList,
  syncTimeEntries,
  syncHorasPorTask,
  syncHorasDoTimespent,
  registerWebhook,
  processWebhookEvent,
  getProjectProgressFromClickUp,
  getListInfo,
  criarTarefa,
  criarComentarioTask,
  criarComentarioComMencoes,
  criarComentarioListaComMencoes,
  extrairListaId,
  encontrarClickUpIdPorNome,
  getTeamMembers,
  extrairTaskId,
  hasNoAssignee,
  emBacklog,
};
