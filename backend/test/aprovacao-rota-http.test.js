// Chamada HTTP de verdade às rotas /aprovar e /rejeitar do planejamento, com banco e alertas falsos.
// Regras (Beto, 01/12/2026): só a Diretoria cadastrada aprova e rejeita; só PO e Diretoria reabrem plano aprovado. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

// Banco falso: guarda os planos e registra o que a rota gravou.
const planos = {};
const gravacoes = [];
const bancoFalso = new Proxy({
  async findOne(tabela, pred) {
    if (tabela === 'Planejamentos') return Object.values(planos).find(pred) || null;
    // projeto cadastrado de cada plano, no mesmo setor (o setor do PO vale o do projeto)
    if (tabela === 'Projetos_Contratos') return Object.values(planos).map((p) => ({ ID_Projeto: p.ID_Projeto, Setor: p.Setor })).find(pred) || null;
    return null;
  },
  async updateRowById(tabela, campo, id, dados) { gravacoes.push({ tabela, id, dados }); return true; },
  async readSheet() { return []; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
const alertasCriados = [];

function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/alertService.js', { createAlert: async (a) => { alertasCriados.push(a); }, checkAllAlerts: async () => {} });

const router = require('../src/routes/planejamento');
const app = express();
app.use(express.json());
app.use('/api/planejamento', router);
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => {
  await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); });
  base = 'http://127.0.0.1:' + servidor.address().port;
});
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

// Financeiro e Diretoria entram com perfil "Admin" no token; o que os distingue é o perfilCadastro (seguranca.js).
const PESSOAS = {
  diretoria:   { perfil: 'Admin', perfilCadastro: 'Diretoria' },
  financeiro:  { perfil: 'Admin', perfilCadastro: 'Financeiro' },
  adminTI:     { perfil: 'Admin', perfilCadastro: 'Admin' },
  po:          { perfil: 'PO', perfilCadastro: 'PO', email: 'arquitetura@x.com' }, // o setor do PO vem do e-mail (02/12/2026)
  coordenador: { perfil: 'Coordenador', perfilCadastro: 'Coordenador' },
  comercial:   { perfil: 'Comercial', perfilCadastro: 'Comercial' },
};
async function chamar(quem, rota, id, corpo) {
  const token = jwt.sign({ id: 'u-' + quem, nome: quem, email: quem + '@x', ...PESSOAS[quem] }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/planejamento/' + id + '/' + rota, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify(corpo || {}),
  });
  let json = {};
  try { json = await r.json(); } catch { json = {}; }
  return { status: r.status, corpo: json };
}
function plano(id, status, extra) {
  planos[id] = { ID: id, ID_Projeto: 'proj-' + id, Nome_Projeto: 'Obra X', Setor: 'Arquitetura', Status: status, Criado_Por: 'outra-pessoa', Dados_JSON: '{}', ID_Centro_Custo_OPP: '', ...(extra || {}) };
  return id;
}

test('aprovar plano Pendente Aprovação: só a Diretoria passa; Financeiro (Admin no token), Admin de TI, PO e Coordenador levam 403', async () => {
  plano('p1', 'Pendente Aprovação');
  for (const quem of ['financeiro', 'adminTI', 'po', 'coordenador']) {
    const r = await chamar(quem, 'aprovar', 'p1', { acao: 'aprovar' });
    assert.equal(r.status, 403, quem);
    if (quem !== 'adminTI') assert.equal(r.corpo.codigo, 'SO_DIRETORIA_DECIDE', quem); // o Admin de TI já cai na lista da rota
  }
  assert.equal(gravacoes.length, 0, 'nada pode ter sido gravado por quem não decide');
  // A Diretoria passa da trava de perfil: o plano sem centro de custo é barrado depois, por outra regra (409), sem efeito colateral.
  const d = await chamar('diretoria', 'aprovar', 'p1', { acao: 'aprovar' });
  assert.equal(d.status, 409);
  assert.equal(d.corpo.codigo, 'SEM_CENTRO_DE_CUSTO');
  assert.equal(gravacoes.length, 0);
});

test('rejeitar plano Pendente Aprovação: Financeiro, Admin de TI, PO e Coordenador levam 403 e nada é gravado', async () => {
  plano('p2', 'Pendente Aprovação');
  for (const quem of ['financeiro', 'adminTI', 'po', 'coordenador']) {
    const r = await chamar(quem, 'rejeitar', 'p2', { justificativa: 'motivo' });
    assert.equal(r.status, 403, quem);
    if (quem !== 'adminTI') assert.equal(r.corpo.codigo, 'SO_DIRETORIA_DECIDE', quem); // o Admin de TI já cai na lista da rota
  }
  assert.equal(gravacoes.length, 0);
});

test('Comercial já estava fora das rotas de aprovar e rejeitar (403 pela lista de perfis)', async () => {
  plano('p3', 'Pendente Aprovação');
  assert.equal((await chamar('comercial', 'aprovar', 'p3', { acao: 'aprovar' })).status, 403);
  assert.equal((await chamar('comercial', 'rejeitar', 'p3', { justificativa: 'x' })).status, 403);
});

test('replanejar plano Aprovado: PO e Diretoria reabrem (200, vai para Em Elaboração); Financeiro, Coordenador e Admin de TI levam 403', async () => {
  const antes = gravacoes.length;
  for (const quem of ['financeiro', 'coordenador', 'adminTI']) {
    plano('r-' + quem, 'Aprovado');
    const r = await chamar(quem, 'aprovar', 'r-' + quem, { acao: 'replanejamento', comentario: 'ajuste' });
    assert.equal(r.status, 403, quem);
    if (quem !== 'adminTI') assert.equal(r.corpo.codigo, 'SO_PO_OU_DIRETORIA_REABRE', quem); // o Admin de TI já cai na lista da rota
  }
  assert.equal(gravacoes.length, antes);
  for (const quem of ['po', 'diretoria']) {
    const id = plano('ok-' + quem, 'Aprovado');
    const r = await chamar(quem, 'aprovar', id, { acao: 'replanejamento', comentario: 'ajuste do escopo' });
    assert.equal(r.status, 200, quem);
    const g = gravacoes.find((x) => x.id === id);
    assert.ok(g, quem + ': deveria ter gravado');
    assert.equal(g.dados.Status, 'Em Elaboração');
  }
});

test('aprovar/rejeitar sobre plano já Aprovado é reabertura: Financeiro e Coordenador não, PO sim', async () => {
  plano('re1', 'Aprovado');
  assert.equal((await chamar('financeiro', 'rejeitar', 're1', { justificativa: 'x' })).status, 403);
  assert.equal((await chamar('coordenador', 'aprovar', 're1', { acao: 'aprovar' })).status, 403);
  const antes = gravacoes.length;
  const r = await chamar('po', 'aprovar', 're1', { acao: 'aprovar' });
  assert.equal(r.status, 200);
  assert.equal(gravacoes.length, antes + 1);
  assert.equal(gravacoes[gravacoes.length - 1].dados.Status, 'Em Elaboração');
});

test('replanejamento legado (Pendente Replanejamento): só a Diretoria aprova e rejeita', async () => {
  plano('lg1', 'Pendente Replanejamento');
  for (const acao of ['aprovar_replanejamento', 'rejeitar_replanejamento']) {
    for (const quem of ['financeiro', 'po', 'coordenador', 'adminTI']) {
      const r = await chamar(quem, 'aprovar', 'lg1', { acao });
      assert.equal(r.status, 403, acao + ' ' + quem);
    }
  }
  const antes = gravacoes.length;
  assert.equal((await chamar('diretoria', 'aprovar', 'lg1', { acao: 'aprovar_replanejamento' })).status, 200);
  assert.equal(gravacoes.length, antes + 1);
});
