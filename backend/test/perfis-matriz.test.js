// Matriz de perfis da fatia 2 (Beto, 01/12/2026): quem VÊ e quem AGE, testada por chamada HTTP real aos roteadores.
// Regra: o servidor decide pelo perfil CADASTRADO; a Diretoria passa em tudo; o Admin de TI só nas rotas técnicas;
// o Financeiro não grava planejamento, projeto nem terceirizado; o PO não abre as telas gerenciais. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');
const { authorize, PERFIS } = require('../src/middleware/auth');

// ── banco, alertas e auditoria falsos ─────────────────────────────────────────
const bancoFalso = new Proxy({
  async readSheet() { return []; },
  async findOne() { return null; },
  async findRows() { return []; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/alertService.js', { createAlert: async () => {}, checkAllAlerts: async () => {} });
injetar('src/middleware/audit.js', { auditMiddleware: () => (q, s, n) => n(), registrarRecusa: () => (q, s, n) => n(), registrarAuditoria: async () => {} });

const ROTEADORES = {
  '/api/extrato': '../src/routes/extrato',
  '/api/dashboard-financeiro': '../src/routes/dashboard-financeiro',
  '/api/baseline-real': '../src/routes/baseline-real',
  '/api/relatorios': '../src/routes/relatorios',
  '/api/relatorio-final': '../src/routes/relatorio-final',
  '/api/terceirizados': '../src/routes/terceirizados',
  '/api/projects': '../src/routes/projects',
  '/api/planejamento': '../src/routes/planejamento',
  '/api/auditoria': '../src/routes/auditoria',
  '/api/auth': '../src/routes/auth',
  '/api/medicoes': '../src/routes/medicoes',
  '/api/fisico-financeiro': '../src/routes/fisicoFinanceiro',
  '/api/opp': '../src/routes/opp',
  '/api/clickup': '../src/routes/clickup',
  '/api/opportune': '../src/routes/opportune',
};
const app = express();
app.use(express.json());
for (const [rota, mod] of Object.entries(ROTEADORES)) app.use(rota, require(mod));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

const TODOS = ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador', 'Admin', 'Leitura-Financeiro', 'Leitura-Comercial', 'Visualizador'];
// Token como o login emite hoje: perfil = o do cadastro (sem elevação) e perfilCadastro igual.
async function chamar(perfil, metodo, caminho) {
  const token = jwt.sign({ id: 'u-' + perfil, nome: perfil, email: perfil + '@x', perfil, perfilCadastro: perfil }, process.env.JWT_SECRET, { expiresIn: '1h' });
  try {
    const r = await fetch(base + caminho, {
      method: metodo,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: metodo === 'GET' ? undefined : '{}',
      signal: AbortSignal.timeout(2500),
    });
    return r.status;
  } catch {
    return 'passou-e-demorou'; // a trava deixou passar e o código seguiu (sem banco real); 403 volta na hora
  }
}

// [descrição, método, caminho, quem passa]. Diretoria passa sempre e entra em todas as listas.
const MATRIZ = [
  ['ver extrato', 'GET', '/api/extrato/', ['Diretoria', 'Financeiro', 'Comercial', 'Coordenador', 'Leitura-Financeiro']],
  ['ver dashboard financeiro', 'GET', '/api/dashboard-financeiro/', ['Diretoria', 'Financeiro', 'Comercial', 'Coordenador', 'Leitura-Financeiro']],
  ['ver baseline x real (PO ainda abre pela rota: usa dentro do planejamento; filtro por setor na fatia 3)', 'GET', '/api/baseline-real/', ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador', 'Leitura-Financeiro']],
  ['ver relatórios gerenciais (PO ainda abre pela rota: usa dentro do planejamento; filtro por setor na fatia 3)', 'GET', '/api/relatorios/', ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador', 'Leitura-Financeiro']],
  ['ver relatório final (PO ainda abre pela rota: usa dentro do planejamento; filtro por setor na fatia 3)', 'GET', '/api/relatorio-final/', ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador', 'Leitura-Financeiro']],
  ['ver planejamento (lista)', 'GET', '/api/planejamento/', ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador', 'Leitura-Financeiro']],
  ['ver terceirizados (lista)', 'GET', '/api/terceirizados/', ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador', 'Leitura-Financeiro']],
  ['gravar planejamento (criar)', 'POST', '/api/planejamento/', ['Diretoria', 'PO', 'Coordenador']],
  ['travar baseline do plano', 'POST', '/api/planejamento/x/travar', ['Diretoria', 'PO', 'Coordenador']],
  ['terceirizados: criar', 'POST', '/api/terceirizados/', ['Diretoria', 'Comercial', 'Coordenador']],
  ['terceirizados: excluir', 'DELETE', '/api/terceirizados/x', ['Diretoria', 'Comercial', 'Coordenador']],
  ['terceirizados: editar (PO atualiza status e análise)', 'PUT', '/api/terceirizados/x', ['Diretoria', 'Comercial', 'PO', 'Coordenador']],
  ['projetos: criar', 'POST', '/api/projects/', ['Diretoria', 'PO', 'Comercial', 'Coordenador']],
  ['medições: gravar', 'POST', '/api/medicoes/', ['Diretoria', 'Financeiro']],
  ['medições: prévia de trazer do físico (só lê)', 'GET', '/api/medicoes/projeto/x/trazer-do-fisico/previa', ['Diretoria', 'Financeiro']],
  ['medições: trazer do físico (grava)', 'POST', '/api/medicoes/projeto/x/trazer-do-fisico', ['Diretoria', 'Financeiro']],
  ['físico x plano: terceirizações do físico (só lê)', 'GET', '/api/fisico-financeiro/x/terceirizacoes', ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador', 'Leitura-Financeiro']],
  ['físico x plano: medições do físico (só lê)', 'GET', '/api/fisico-financeiro/x/medicoes-do-fisico', ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador', 'Leitura-Financeiro']],
  ['físico x plano: conferir medições (só lê)', 'GET', '/api/fisico-financeiro/x/medicoes', ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador', 'Leitura-Financeiro']],
  ['físico x plano: tarefas comerciais sem física (só lê)', 'GET', '/api/fisico-financeiro/comercial', ['Diretoria', 'Financeiro', 'Comercial', 'Coordenador', 'Leitura-Financeiro']],
  ['físico x plano: conferir terceirizados (só lê)', 'GET', '/api/fisico-financeiro/x/terceirizados', ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador', 'Leitura-Financeiro']],
  ['medições: conferir com o físico (só lê)', 'GET', '/api/medicoes/projeto/x/fisico-financeiro', ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador', 'Leitura-Financeiro']],
  ['OPP: vincular O.S.', 'POST', '/api/opp/vincular-os', ['Diretoria', 'Financeiro', 'Coordenador']],
  ['OPP: rota técnica (corrigir medições)', 'POST', '/api/opp/corrigir-medicoes', ['Diretoria', 'Admin']],
  ['auditoria', 'GET', '/api/auditoria/', ['Diretoria', 'Admin']],
  ['OPP: receitas (dados gerais, PO fora)', 'GET', '/api/opp/receitas', ['Diretoria', 'Financeiro', 'Comercial', 'Coordenador', 'Leitura-Financeiro', 'Leitura-Comercial']],
  ['OPP: despesas (dados gerais, PO fora)', 'GET', '/api/opp/despesas', ['Diretoria', 'Financeiro', 'Comercial', 'Coordenador', 'Leitura-Financeiro', 'Leitura-Comercial']],
  ['OPP: financeiro (dados gerais, PO fora)', 'GET', '/api/opp/financeiro', ['Diretoria', 'Financeiro', 'Comercial', 'Coordenador', 'Leitura-Financeiro', 'Leitura-Comercial']],
  ['OPP: extrato por projeto (dados gerais, PO fora)', 'GET', '/api/opp/extrato-por-projeto', ['Diretoria', 'Financeiro', 'Comercial', 'Coordenador', 'Leitura-Financeiro', 'Leitura-Comercial']],
  ['Opportune: custos (dados gerais, PO fora)', 'GET', '/api/opportune/custos', ['Diretoria', 'Financeiro', 'Comercial', 'Coordenador', 'Leitura-Financeiro']],
  ['OPP: centros de custo (o PO usa no planejamento)', 'GET', '/api/opp/centros-custo', ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador', 'Leitura-Financeiro', 'Leitura-Comercial']],
  ['OPP: status (início)', 'GET', '/api/opp/status', ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador', 'Leitura-Financeiro', 'Leitura-Comercial']],
  ['OPP: extrato de um projeto (acompanhamento do PO)', 'GET', '/api/opp/extrato/x', ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador', 'Leitura-Financeiro', 'Leitura-Comercial']],
  ['sincronizar o ClickUp', 'POST', '/api/clickup/sync', ['Diretoria', 'Financeiro', 'Comercial', 'PO', 'Coordenador']],
  ['sincronizar o OPP (tela Comercial)', 'POST', '/api/opp/sync', ['Diretoria', 'Financeiro', 'Comercial', 'Coordenador']],
  ['usuários: listar', 'GET', '/api/auth/usuarios', ['Diretoria', 'Admin']],
  ['usuários: importar em lote', 'POST', '/api/auth/usuarios/importar', ['Diretoria', 'Admin']],
];

for (const [descricao, metodo, caminho, quemPassa] of MATRIZ) {
  test(`${descricao} (${metodo} ${caminho}): passam ${quemPassa.join(', ')}; os outros levam 403`, async () => {
    for (const perfil of TODOS) {
      const status = await chamar(perfil, metodo, caminho);
      if (quemPassa.includes(perfil)) assert.notEqual(status, 403, `${perfil} deveria passar`);
      else assert.equal(status, 403, `${perfil} deveria levar 403 (voltou ${status})`);
    }
  });
}

test('a Diretoria passa em qualquer lista; o Admin de TI nunca passa por atalho', () => {
  const roda = (mw, user) => { let r = null; mw({ user }, { status: (c) => ({ json: () => { r = c; } }) }, () => { r = 'ok'; }); return r; };
  for (const grupo of Object.values(PERFIS)) {
    assert.equal(roda(authorize(...grupo), { perfil: 'Diretoria', perfilCadastro: 'Diretoria' }), 'ok');
    if (!grupo.includes('Admin')) assert.equal(roda(authorize(...grupo), { perfil: 'Admin', perfilCadastro: 'Admin' }), 403);
  }
  assert.equal(roda(authorize('Comercial'), { perfil: 'Admin', perfilCadastro: 'Financeiro' }), 403, 'perfil do token elevado não vale: manda o cadastrado');
});

test('os grupos de perfil do auth.js refletem a matriz', () => {
  assert.deepEqual([...PERFIS.GERENCIAL].sort(), ['Comercial', 'Coordenador', 'Diretoria', 'Financeiro', 'Leitura-Financeiro']);
  assert.equal(PERFIS.ESCRITA.includes('Financeiro'), false);
  assert.equal(PERFIS.ESCRITA_PLANEJAMENTO.includes('Comercial'), false);
  assert.equal(PERFIS.ESCRITA_PLANEJAMENTO.includes('Financeiro'), false);
  assert.equal(PERFIS.TERCEIRIZADOS_CRIA_EXCLUI.includes('PO'), false);
  assert.equal(PERFIS.TERCEIRIZADOS_EDITA.includes('Financeiro'), false);
  assert.equal(PERFIS.GESTAO_FINANCEIRA.includes('Comercial'), false);
});
