// Leitura única, com cache, das contas a receber e a pagar do OPP (Beto, 06/12/2026: as telas estavam lentas porque cada uma lia o OPP
// inteiro, em até 21 páginas, várias vezes por abertura). Todas as rotas que precisam do OPP inteiro passam por aqui.
// - Cache em memória de 15 minutos por endpoint. Vencido, devolve o que tem NA HORA e atualiza em segundo plano (stale-while-revalidate).
// - Leituras simultâneas dividem a mesma busca (uma só ida ao OPP).
// - Falha ao atualizar mantém o dado antigo (não vira zero); sem nenhum dado e com falha, o erro sobe para quem chamou decidir.
// - `forcar: true` (botão "Atualizar do OPP") ignora o cache. A cada 15 min o servidor atualiza sozinho (cron em server.js).
// Só GET; nada é gravado.
const TTL_MS = Number(process.env.OPP_CACHE_MS) > 0 ? Number(process.env.OPP_CACHE_MS) : 15 * 60 * 1000;
const RETENTATIVA_MS = Number(process.env.OPP_RETENTATIVA_MS) > 0 ? Number(process.env.OPP_RETENTATIVA_MS) : 60 * 1000;
const POR_PAGINA = 250;
const MAX_PAGINAS = 200; // trava de segurança: 50.000 registros
const ENDPOINTS = { receitas: '/contas-receber', despesas: '/contas-pagar', ordens: '/ordens-servico' };
const SEM_FILTRO_LIXEIRA = new Set(['ordens']); // a lista de O.S. traz o campo lixeira; quem usa filtra (o filtro na URL não foi testado nesse endpoint)
const estado = {}; // nome -> { dados, lidoEm, truncado, expiraEm, emAndamento }

async function lerTudo(endpoint, filtroLixeira = true) {
  const { oppRequest } = require('./oppService');
  const todos = []; let truncado = false;
  const vistos = new Set();
  for (let pagina = 0; ; pagina++) {
    if (pagina >= MAX_PAGINAS) { truncado = true; break; }
    const r = await oppRequest('GET', `${endpoint}?limit=${POR_PAGINA}&offset=${pagina * POR_PAGINA}${filtroLixeira ? '&lixeira=Nao' : ''}`);
    const lista = Array.isArray(r) ? r : (r?.data || []);
    if (lista.length === 0) break;
    // se o OPP ignorar o offset e devolver a mesma página, não repete registro e para (a rota /ordens-servico nunca teve a paginação conferida)
    const novos = lista.filter((x) => { const k = JSON.stringify(x); if (vistos.has(k)) return false; vistos.add(k); return true; });
    if (novos.length === 0) break;
    todos.push(...novos);
    if (lista.length < POR_PAGINA) break;
  }
  return { dados: todos, truncado };
}

function atualizar(nome) {
  const e = estado[nome] || (estado[nome] = {});
  if (e.emAndamento) return e.emAndamento;
  e.emAndamento = lerTudo(ENDPOINTS[nome], !SEM_FILTRO_LIXEIRA.has(nome)).then((r) => {
    // leitura vazia não derruba um dado bom: lista vazia só vale se nunca houve dado; o prazo curto evita martelar o OPP
    if (r.dados.length === 0 && e.dados && e.dados.length > 0) { e.expiraEm = Date.now() + RETENTATIVA_MS; return e.dados; }
    e.dados = r.dados; e.truncado = r.truncado; e.lidoEm = new Date().toISOString(); e.expiraEm = Date.now() + TTL_MS;
    return e.dados;
  }).catch((err) => {
    if (e.dados) e.expiraEm = Date.now() + RETENTATIVA_MS; // falhou com dado antigo: tenta de novo em 1 min, não a cada requisição
    throw err;
  }).finally(() => { e.emAndamento = null; });
  return e.emAndamento;
}

async function ler(nome, { forcar = false } = {}) {
  const e = estado[nome];
  if (!forcar && e && e.dados) {
    if (e.expiraEm > Date.now()) return e.dados;
    atualizar(nome).catch((err) => console.warn(`[OPP Leitura] atualização de ${nome} falhou, mantendo o dado de ${e.lidoEm}:`, err.message));
    return e.dados; // vencido: devolve o que tem agora e atualiza por trás
  }
  return atualizar(nome); // sem dado (ou forçado): espera a leitura; erro sobe
}

const receitas = (o) => ler('receitas', o);
const despesas = (o) => ler('despesas', o);
const ordens = (o) => ler('ordens', o);
/** Quando foi a última leitura boa e se ela bateu na trava de segurança. */
const info = (nome) => { const e = estado[nome]; return e && e.dados ? { lidoEm: e.lidoEm, truncado: !!e.truncado, registros: e.dados.length } : null; };
/** Aquecimento e atualização em segundo plano: nunca lança erro. */
async function aquecer() {
  for (const nome of Object.keys(ENDPOINTS)) {
    try { await atualizar(nome); } catch (err) { console.warn(`[OPP Leitura] aquecer ${nome}:`, err.message); }
  }
}
function limparCache() { for (const k of Object.keys(estado)) delete estado[k]; }

module.exports = { receitas, despesas, ordens, info, aquecer, limparCache, TTL_MS };
