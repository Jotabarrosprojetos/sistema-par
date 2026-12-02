// Regras das rotas de usuários (Beto, 01/12/2026), por chamada HTTP real com banco falso:
// só a Diretoria cria, altera, redefine ou exclui conta de Diretoria; o Admin de TI altera conta de Admin e a Diretoria só a desativa
// ou reativa; criar, alterar e excluir usuário vão para a Auditoria, sem senha. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const usuarios = [
  { ID: 'u-dir', Email: 'dir@x.com', Perfil: 'Diretoria', Nome: 'Diretor', Senha_Hash: 'h', Ativo: 'true' },
  { ID: 'u-ti', Email: 'ti@x.com', Perfil: 'Admin', Nome: 'TI', Senha_Hash: 'h', Ativo: 'true' },
  { ID: 'u-adm2', Email: 'ti2@x.com', Perfil: 'Admin', Nome: 'TI 2', Senha_Hash: 'h', Ativo: 'true' },
  { ID: 'u-po', Email: 'po@x.com', Perfil: 'PO', Nome: 'PO', Senha_Hash: 'h', Ativo: 'true' },
  { ID: 'u-quem-dir', Email: 'quem@x.com', Perfil: 'Diretoria', Nome: 'Quem chama', Senha_Hash: 'h', Ativo: 'true' }, // a conta de quem faz as chamadas da Diretoria nos testes
];
const insercoes = []; const atualizacoes = []; const exclusoes = []; const auditorias = [];
const bancoFalso = new Proxy({
  async readSheet(t) { return t === 'USER' ? usuarios : []; },
  async findOne(t, pred) { return (t === 'USER' ? usuarios : []).find(pred) || null; },
  async insertRow(t, d) { insercoes.push(d); return d; },
  async updateRowById(t, campo, id, d) { atualizacoes.push({ id, d }); return true; },
  async deleteRowById(t, campo, id) { exclusoes.push(id); return true; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/middleware/audit.js', { auditMiddleware: () => (q, s, n) => n(), registrarRecusa: () => (q, s, n) => n(), registrarAuditoria: async (a) => { auditorias.push(a); } });

const app = express();
app.use(express.json());
app.use('/api/auth', require('../src/routes/auth'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

const QUEM = {
  diretoria: { id: 'u-quem-dir', perfilCadastro: 'Diretoria' },
  adminTI: { id: 'u-quem-ti', perfilCadastro: 'Admin' },
  financeiro: { id: 'u-quem-fin', perfilCadastro: 'Financeiro' },
};
async function chamar(quem, metodo, caminho, corpo) {
  const dados = QUEM[quem];
  const token = jwt.sign({ id: dados.id, nome: quem, email: quem + '@x', perfil: dados.perfilCadastro, perfilCadastro: dados.perfilCadastro }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/auth' + caminho, { method: metodo, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: corpo ? JSON.stringify(corpo) : undefined });
  let json = {}; try { json = await r.json(); } catch { json = {}; }
  return { status: r.status, corpo: json };
}
const limpa = () => { insercoes.length = 0; atualizacoes.length = 0; exclusoes.length = 0; auditorias.length = 0; };
const novo = (perfil) => ({ nome: 'Novo', email: `novo-${perfil.toLowerCase()}@x.com`, senha: 'SenhaForte123', perfil });

test('criar usuário: o Admin de TI não cria conta de Diretoria; cria Admin e PO; a Diretoria cria todas; Financeiro não cria nada', async () => {
  limpa();
  assert.equal((await chamar('adminTI', 'POST', '/usuarios', novo('Diretoria'))).status, 403);
  assert.equal(insercoes.length, 0);
  assert.equal((await chamar('adminTI', 'POST', '/usuarios', novo('PO'))).status, 201);
  assert.equal((await chamar('adminTI', 'POST', '/usuarios', novo('Admin'))).status, 201);
  assert.equal((await chamar('diretoria', 'POST', '/usuarios', novo('Diretoria'))).status, 201);
  assert.equal((await chamar('financeiro', 'POST', '/usuarios', novo('PO'))).status, 403);
});

test('alterar usuário: o Admin de TI não toca em conta de Diretoria (nem a senha) e não vira Diretoria', async () => {
  limpa();
  assert.equal((await chamar('adminTI', 'PUT', '/usuarios/u-dir', { senha: 'NovaSenha123' })).status, 403);
  assert.equal((await chamar('adminTI', 'PUT', '/usuarios/u-dir', { ativo: false })).status, 403);
  assert.equal((await chamar('adminTI', 'PUT', '/usuarios/u-po', { perfil: 'Diretoria' })).status, 403);
  assert.equal(atualizacoes.length, 0);
  assert.equal((await chamar('adminTI', 'PUT', '/usuarios/u-po', { perfil: 'Comercial' })).status, 200);
  assert.equal((await chamar('diretoria', 'PUT', '/usuarios/u-po', { perfil: 'Diretoria' })).status, 200);
});

test('conta Admin: o Admin de TI altera; a Diretoria só desativa ou reativa (nada de nome, perfil ou senha)', async () => {
  limpa();
  assert.equal((await chamar('diretoria', 'PUT', '/usuarios/u-ti', { senha: 'NovaSenha123' })).status, 403);
  assert.equal((await chamar('diretoria', 'PUT', '/usuarios/u-ti', { perfil: 'PO' })).status, 403);
  assert.equal((await chamar('diretoria', 'PUT', '/usuarios/u-ti', { nome: 'Outro', ativo: false })).status, 403);
  assert.equal(atualizacoes.length, 0);
  const d = await chamar('diretoria', 'PUT', '/usuarios/u-ti', { ativo: false });
  assert.equal(d.status, 200);
  assert.equal(atualizacoes[0].d.Ativo, 'false');
  assert.equal((await chamar('diretoria', 'PUT', '/usuarios/u-ti', { ativo: true })).status, 200);
  assert.equal((await chamar('adminTI', 'PUT', '/usuarios/u-adm2', { senha: 'NovaSenha123' })).status, 200);
});

test('excluir usuário: o Admin de TI não exclui Diretoria; a Diretoria não exclui Admin; cada um exclui o que cabe', async () => {
  limpa();
  assert.equal((await chamar('adminTI', 'DELETE', '/usuarios/u-dir')).status, 403);
  assert.equal((await chamar('diretoria', 'DELETE', '/usuarios/u-ti')).status, 403);
  assert.equal(exclusoes.length, 0);
  assert.equal((await chamar('adminTI', 'DELETE', '/usuarios/u-adm2')).status, 200);
  assert.equal((await chamar('diretoria', 'DELETE', '/usuarios/u-dir')).status, 200);
  assert.deepEqual(exclusoes, ['u-adm2', 'u-dir']);
});

test('criar, alterar e excluir vão para a Auditoria, com quem fez, e nunca com senha', async () => {
  limpa();
  await chamar('diretoria', 'POST', '/usuarios', novo('Comercial'));
  await chamar('diretoria', 'PUT', '/usuarios/u-po', { nome: 'PO Novo', senha: 'SenhaSecreta999' });
  await chamar('diretoria', 'DELETE', '/usuarios/u-po');
  assert.deepEqual(auditorias.map((a) => a.acao), ['CRIACAO', 'EDICAO', 'EXCLUSAO']);
  for (const a of auditorias) {
    assert.equal(a.tabela, 'USER');
    assert.equal(a.usuario.perfilCadastro, 'Diretoria');
  }
  const texto = JSON.stringify(auditorias);
  assert.equal(texto.includes('SenhaSecreta999'), false);
  assert.equal(texto.includes('SenhaForte123'), false);
  assert.equal(texto.toLowerCase().includes('senha_hash'), false);
  assert.equal(auditorias[1].dadosDepois.senhaRedefinida, true);
  assert.equal(auditorias[1].dadosAntes.nome, 'PO');
});

test('importação em lote segue a mesma regra: o Admin de TI não cria nem redefine conta de Diretoria', async () => {
  limpa();
  const r = await chamar('adminTI', 'POST', '/usuarios/importar', { linhas: [{ nome: 'Dir Novo', email: 'dirnovo@x.com', perfil: 'Diretoria' }, { nome: 'Diretor', email: 'dir@x.com', perfil: 'PO' }, { nome: 'PO Novo', email: 'ponovo@x.com', perfil: 'PO' }], redefinirExistentes: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo.itens.map((i) => i.acao), ['erro', 'erro', 'criar']);
  const d = await chamar('diretoria', 'POST', '/usuarios/importar', { linhas: [{ nome: 'Dir Novo', email: 'dirnovo@x.com', perfil: 'Diretoria' }] });
  assert.equal(d.corpo.itens[0].acao, 'criar');
});

test('ninguém desativa nem rebaixa o próprio usuário', async () => {
  limpa();
  assert.equal((await chamar('diretoria', 'PUT', '/usuarios/u-quem-dir', { ativo: false })).status, 400);
  assert.equal((await chamar('diretoria', 'PUT', '/usuarios/u-quem-dir', { perfil: 'PO' })).status, 400);
  assert.equal((await chamar('diretoria', 'DELETE', '/usuarios/u-quem-dir')).status, 400);
  assert.equal(atualizacoes.length + exclusoes.length, 0);
});

test('a última conta de Diretoria ativa não é desativada, rebaixada nem excluída', async () => {
  limpa();
  const quem = usuarios.find((u) => u.ID === 'u-quem-dir');
  quem.Ativo = 'false'; // fica só o u-dir ativo
  try {
    assert.equal((await chamar('diretoria', 'PUT', '/usuarios/u-dir', { ativo: false })).status, 409);
    assert.equal((await chamar('diretoria', 'PUT', '/usuarios/u-dir', { perfil: 'PO' })).status, 409);
    assert.equal((await chamar('diretoria', 'DELETE', '/usuarios/u-dir')).status, 409);
    assert.equal(atualizacoes.length + exclusoes.length, 0);
    // mudar só o nome não é desativar nem rebaixar
    assert.equal((await chamar('diretoria', 'PUT', '/usuarios/u-dir', { nome: 'Diretor Renomeado' })).status, 200);
  } finally { quem.Ativo = 'true'; }
  // com outra Diretoria ativa, pode
  assert.equal((await chamar('diretoria', 'PUT', '/usuarios/u-dir', { ativo: false })).status, 200);
});

test('PUT só aceita perfil e ativo válidos', async () => {
  limpa();
  assert.equal((await chamar('diretoria', 'PUT', '/usuarios/u-po', { perfil: 'Chefe' })).status, 400);
  assert.equal((await chamar('diretoria', 'PUT', '/usuarios/u-po', { ativo: 'talvez' })).status, 400);
  assert.equal((await chamar('diretoria', 'PUT', '/usuarios/u-po', { ativo: 'FALSE' })).status, 200);
  assert.equal(atualizacoes[0].d.Ativo, 'false', 'grava minúsculas');
  assert.equal(atualizacoes.length, 1);
});
