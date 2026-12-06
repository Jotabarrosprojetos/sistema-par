// Vínculo de terceirização: rotas com banco falso. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const projetos = [
  { ID_Projeto: 'pA', Nome: 'ARQ A', Setor: 'Arquitetura' },
  { ID_Projeto: 'pI', Nome: 'INF I', Setor: 'Infraestrutura' },
];
const planos = [
  { ID: 'plA', ID_Projeto: 'pA', Status: 'Aprovado', Aprovado_Em: '2026-12-01', Dados_JSON: JSON.stringify({ terceirizados: [{ servico: 'Levantamento', idTarefa: 'F1' }, { servico: 'Topografia', idTarefa: 'F2' }, { servico: 'Antigo' }] }) },
  { ID: 'plI', ID_Projeto: 'pI', Status: 'Aprovado', Aprovado_Em: '2026-12-01', Dados_JSON: JSON.stringify({ terceirizados: [{ servico: 'Estrada', idTarefa: 'F9' }] }) },
];
const contratos = [
  { ID: 'cA1', ID_Projeto: 'pA', Servico: 'Levantamento - Agência', Fornecedor: 'Forn 1', Status: 'Confirmado', IDs_Tarefas_Ligadas: 'F1', ID_Tarefa_ClickUp: 'C1' },
  { ID: 'cA2', ID_Projeto: 'pA', Servico: 'Outro', Fornecedor: 'Forn 2', Status: 'Solicitado', IDs_Tarefas_Ligadas: '', ID_Tarefa_ClickUp: 'C2' },
  { ID: 'cSemProj', ID_Projeto: '', Servico: 'Solto', Fornecedor: 'Forn 4', Setor: 'Infraestrutura', Status: 'Solicitado', ID_Tarefa_ClickUp: 'C4' },
  { ID: 'cI1', ID_Projeto: 'pI', Servico: 'Estrada', Fornecedor: 'Forn 3', Status: 'Confirmado', IDs_Tarefas_Ligadas: 'F9', ID_Tarefa_ClickUp: 'C3' },
];
const vinculos = [];
let recusarGravacao = false; // simula o ON CONFLICT DO NOTHING do banco (índice único)
const tabelas = () => ({ Projetos_Contratos: projetos, Planejamentos: planos, Terceirizados: contratos, Vinculo_Terceirizacao: vinculos });
const bancoFalso = new Proxy({
  async readSheet(t) { return tabelas()[t] || []; },
  async findOne(t, pred) { return (tabelas()[t] || []).find(pred) || null; },
  async insertRow(t, d) { if (!recusarGravacao) (tabelas()[t]).push({ ...d }); return true; },
  async updateRowById(t, campo, id, d) { const l = tabelas()[t]; const i = l.findIndex((x) => x[campo] === id); l[i] = { ...d }; return true; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
const auditoria = [];
injetar('src/middleware/audit.js', { registrarAuditoria: (a) => { auditoria.push(a); }, auditMiddleware: () => (req, res, next) => next(), registrarRecusa: () => (req, res, next) => next() });

const app = express();
app.use(express.json());
app.use('/api/vinculo-terceirizacao', require('../src/routes/vinculo-terceirizacao'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

const PERFIL = {
  diretoria: { perfil: 'Admin', perfilCadastro: 'Diretoria', email: 'beto@x.com' },
  comercial: { perfil: 'Comercial', perfilCadastro: 'Comercial', email: 'ricardo@x.com' },
  financeiro: { perfil: 'Admin', perfilCadastro: 'Financeiro', email: 'roberta@x.com' },
  poArq: { perfil: 'PO', perfilCadastro: 'PO', email: 'arquitetura@x.com' },
};
async function chamar(quem, metodo, rota, corpo) {
  const token = jwt.sign({ id: 'u-' + quem, nome: quem, ...PERFIL[quem] }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + rota, { method: metodo, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: corpo ? JSON.stringify(corpo) : undefined });
  return { status: r.status, corpo: await r.json().catch(() => ({})) };
}
const R = '/api/vinculo-terceirizacao';

test('desligado por padrão: 404 com código DESLIGADO', async () => {
  delete process.env.VINCULO_TERCEIRIZACAO;
  const r = await chamar('diretoria', 'GET', R);
  assert.strictEqual(r.status, 404);
  assert.strictEqual(r.corpo.codigo, 'DESLIGADO');
});

test('ligado: lista com sugestão alta pela tarefa ligada, e item sem contrato', async () => {
  process.env.VINCULO_TERCEIRIZACAO = 'true';
  const r = await chamar('diretoria', 'GET', R);
  assert.strictEqual(r.status, 200);
  const a = r.corpo.projetos.find((p) => p.idProjeto === 'pA');
  const c1 = a.semItem.find((x) => x.idTerceirizado === 'cA1');
  assert.strictEqual(c1.sugestao.confianca, 'alta');
  assert.strictEqual(c1.sugestao.chave, 't:F1');
  assert.ok(a.itensSemContrato.some((i) => i.nome === 'Antigo' && i.planoAntigo));
  assert.strictEqual(r.corpo.cartoes.vinculados, 0);
});

test('PO só vê o setor dele e não confirma', async () => {
  const r = await chamar('poArq', 'GET', R);
  assert.deepStrictEqual(r.corpo.projetos.map((p) => p.idProjeto), ['pA']);
  assert.strictEqual((await chamar('poArq', 'POST', R + '/confirmar', { idTerceirizado: 'cA1', chave: 't:F1' })).status, 403);
  assert.strictEqual((await chamar('financeiro', 'POST', R + '/confirmar', { idTerceirizado: 'cA1', chave: 't:F1' })).status, 403);
});

test('Comercial confirma; repetir dá 409; o contrato sai da lista "sem item"', async () => {
  const ok = await chamar('comercial', 'POST', R + '/confirmar', { idTerceirizado: 'cA1', chave: 't:F1' });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.corpo.Origem, 'tarefa-ligada');
  assert.strictEqual(ok.corpo.Confirmado_Por, 'comercial');
  assert.strictEqual((await chamar('comercial', 'POST', R + '/confirmar', { idTerceirizado: 'cA1', chave: 't:F1' })).corpo.codigo, 'JA_VINCULADO');
  const l = await chamar('diretoria', 'GET', R);
  const a = l.corpo.projetos.find((p) => p.idProjeto === 'pA');
  assert.ok(!a.semItem.some((x) => x.idTerceirizado === 'cA1'));
  assert.strictEqual(a.vinculados.length, 1);
});

test('um para um: Comercial é barrado; Diretoria exige justificativa e grava a exceção', async () => {
  const barrado = await chamar('comercial', 'POST', R + '/confirmar', { idTerceirizado: 'cA2', chave: 't:F1', excecao: { justificativa: 'tentando passar por cima' } });
  assert.strictEqual(barrado.status, 409);
  assert.strictEqual(barrado.corpo.codigo, 'UM_PARA_UM');
  const semTexto = await chamar('diretoria', 'POST', R + '/confirmar', { idTerceirizado: 'cA2', chave: 't:F1' });
  assert.strictEqual(semTexto.corpo.codigo, 'EXCECAO_SEM_JUSTIFICATIVA');
  const ok = await chamar('diretoria', 'POST', R + '/confirmar', { idTerceirizado: 'cA2', chave: 't:F1', excecao: { justificativa: 'Um serviço cobre os dois itens do plano.' } });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.corpo.Excecao_Por, 'diretoria');
});

test('item de outro projeto ou inexistente: 404 (a rota só procura o item no plano do projeto do contrato)', async () => {
  assert.strictEqual((await chamar('diretoria', 'POST', R + '/confirmar', { idTerceirizado: 'cI1', chave: 't:F2' })).status, 404);
  assert.strictEqual((await chamar('diretoria', 'POST', R + '/confirmar', { idTerceirizado: 'cI1', chave: 't:F77' })).status, 404);
});

test('desfazer pede motivo, não apaga e libera o item', async () => {
  const id = vinculos[0].ID;
  assert.strictEqual((await chamar('comercial', 'POST', R + '/desfazer', { idVinculo: id })).corpo.codigo, 'SEM_MOTIVO');
  const ok = await chamar('comercial', 'POST', R + '/desfazer', { idVinculo: id, motivo: 'Vinculado ao serviço errado' });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(vinculos.find((v) => v.ID === id).Situacao, 'desfeito');
  assert.strictEqual((await chamar('comercial', 'POST', R + '/desfazer', { idVinculo: id, motivo: 'Outra vez, sem efeito' })).corpo.codigo, 'JA_DESFEITO');
  const livre = await chamar('comercial', 'POST', R + '/confirmar', { idTerceirizado: 'cA1', chave: 't:F1' });
  assert.strictEqual(livre.status, 409); // cA2 ainda ocupa o item pela exceção
});

test('corrida: se o banco recusa a linha em silêncio (índice único), a rota responde 409 CONFLITO e não 200', async () => {
  recusarGravacao = true;
  const r = await chamar('comercial', 'POST', R + '/confirmar', { idTerceirizado: 'cI1', chave: 't:F9' });
  recusarGravacao = false;
  assert.strictEqual(r.status, 409);
  assert.strictEqual(r.corpo.codigo, 'CONFLITO');
  assert.ok(!vinculos.some((v) => v.ID_Terceirizado === 'cI1'));
});

test('a lista avisa quando o item do vínculo saiu do plano aprovado', async () => {
  const ok = await chamar('comercial', 'POST', R + '/confirmar', { idTerceirizado: 'cI1', chave: 't:F9' });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.corpo.Item_Nome, 'Estrada');
  const antes = planos.find((p) => p.ID === 'plI').Dados_JSON;
  planos.find((p) => p.ID === 'plI').Dados_JSON = JSON.stringify({ terceirizados: [{ servico: 'Outra', idTarefa: 'F55' }] });
  const l = await chamar('diretoria', 'GET', R + '?setor=Infraestrutura');
  planos.find((p) => p.ID === 'plI').Dados_JSON = antes;
  assert.strictEqual(l.corpo.projetos[0].vinculados[0].situacaoItem, 'item-removido');
});

test('auditoria: confirmar grava CRIACAO, desfazer grava EDICAO com antes e depois, recusa não grava nada', async () => {
  const criacoes = auditoria.filter((a) => a.acao === 'CRIACAO');
  const edicoes = auditoria.filter((a) => a.acao === 'EDICAO');
  assert.ok(criacoes.length >= 3 && criacoes.every((a) => a.tabela === 'Vinculo_Terceirizacao' && a.dadosDepois.ID));
  assert.strictEqual(edicoes.length, 1);
  assert.strictEqual(edicoes[0].dadosAntes.Situacao, 'ativo');
  assert.strictEqual(edicoes[0].dadosDepois.Situacao, 'desfeito');
  const antes = auditoria.length;
  await chamar('comercial', 'POST', R + '/confirmar', { idTerceirizado: 'cA1', chave: 't:F1' }); // 409
  await chamar('poArq', 'POST', R + '/desfazer', { idVinculo: 'x', motivo: 'sem permissão' }); // 403
  assert.strictEqual(auditoria.length, antes);
});

test('contrato sem projeto aparece à parte, respeitando o setor do PO; desfazer por PO ou Financeiro é 403', async () => {
  const d = await chamar('diretoria', 'GET', R);
  assert.deepStrictEqual(d.corpo.semProjeto.map((c) => c.idTerceirizado), ['cSemProj']);
  assert.strictEqual(d.corpo.cartoes.semProjeto, 1);
  assert.strictEqual((await chamar('poArq', 'GET', R)).corpo.semProjeto.length, 0);
  assert.strictEqual((await chamar('financeiro', 'POST', R + '/desfazer', { idVinculo: vinculos[0].ID, motivo: 'tentativa' })).status, 403);
});

test('projeto sem plano aprovado (replanejamento): avisa na lista e não deixa confirmar', async () => {
  const pl = planos.find((p) => p.ID === 'plI');
  pl.Status = 'Em Elaboração';
  const l = await chamar('diretoria', 'GET', R + '?setor=Infraestrutura');
  const proj = l.corpo.projetos.find((p) => p.idProjeto === 'pI');
  assert.strictEqual(proj.planoEmReplanejamento, true);
  assert.strictEqual(proj.vinculados[0].situacaoItem, 'plano-em-replanejamento');
  assert.strictEqual(proj.vinculados[0].item, 'Estrada');
  const r = await chamar('diretoria', 'POST', R + '/confirmar', { idTerceirizado: 'cI1', chave: 't:F9' });
  pl.Status = 'Aprovado';
  assert.strictEqual(r.corpo.codigo, 'SEM_PLANO_APROVADO');
});

test('confirmar, desfazer e confirmar de novo o mesmo par funciona', async () => {
  const v = vinculos.find((x) => x.ID_Terceirizado === 'cI1' && x.Situacao === 'ativo');
  assert.strictEqual((await chamar('comercial', 'POST', R + '/desfazer', { idVinculo: v.ID, motivo: 'refazer o vínculo' })).status, 200);
  const de_novo = await chamar('comercial', 'POST', R + '/confirmar', { idTerceirizado: 'cI1', chave: 't:F9' });
  assert.strictEqual(de_novo.status, 200);
  assert.strictEqual(vinculos.filter((x) => x.ID_Terceirizado === 'cI1' && x.Situacao === 'ativo').length, 1);
});

// Plano antigo (item sem tarefa física): a rota precisa trazer o vínculo para a chave atual e travar quando o item mudou.
test('plano antigo na rota: item que ganha tarefa física segue ocupado (chave atual) e a linha "Vinculado" mostra o contrato', async () => {
  projetos.push({ ID_Projeto: 'pZ', Nome: 'SAN Z', Setor: 'Saneamento' });
  planos.push({ ID: 'plZ', ID_Projeto: 'pZ', Status: 'Aprovado', Aprovado_Em: '2026-12-01', Dados_JSON: JSON.stringify({ terceirizados: [{ servico: 'Sondagem geotécnica' }, { servico: 'Batimetria' }] }) });
  contratos.push({ ID: 'cZ1', ID_Projeto: 'pZ', Servico: 'Sondagem', Fornecedor: 'Forn Z1', Status: 'Confirmado', OC: '321', Valor_Contratado: '1500,00', ID_Tarefa_ClickUp: 'CZ1' });
  contratos.push({ ID: 'cZ2', ID_Projeto: 'pZ', Servico: 'Segundo', Fornecedor: 'Forn Z2', Status: 'Solicitado', ID_Tarefa_ClickUp: 'CZ2' });
  const ok = await chamar('comercial', 'POST', R + '/confirmar', { idTerceirizado: 'cZ1', chave: 'plZ#0' });
  assert.strictEqual(ok.status, 200);
  // o replanejamento dá tarefa física ao mesmo item, na mesma posição e com o mesmo nome
  planos.find((p) => p.ID === 'plZ').Dados_JSON = JSON.stringify({ terceirizados: [{ servico: 'Sondagem geotécnica', idTarefa: 'F70' }, { servico: 'Batimetria' }] });
  const z = (await chamar('diretoria', 'GET', R + '?projeto=pZ')).corpo.projetos[0];
  assert.strictEqual(z.vinculados[0].chave, 't:F70');
  assert.strictEqual(z.vinculados[0].situacaoItem, 'ok');
  assert.strictEqual(z.travaPlanoAntigo, false);
  assert.deepStrictEqual([z.vinculados[0].servico, z.vinculados[0].fornecedor, z.vinculados[0].oc, z.vinculados[0].valorContratado], ['Sondagem', 'Forn Z1', '321', '1500,00']);
  assert.ok(!z.itensSemContrato.some((i) => i.chave === 't:F70'));
  // segundo contrato no mesmo item, agora pela chave nova: barrado na rota
  const dois = await chamar('comercial', 'POST', R + '/confirmar', { idTerceirizado: 'cZ2', chave: 't:F70' });
  assert.strictEqual(dois.status, 409);
  assert.strictEqual(dois.corpo.codigo, 'UM_PARA_UM');
});

test('plano antigo na rota: item renomeado ou reordenado trava vínculo novo no projeto até desfazer o antigo', async () => {
  const pl = planos.find((p) => p.ID === 'plZ');
  // renomeado ao ganhar tarefa física: pela chave nova o item pareceria livre
  pl.Dados_JSON = JSON.stringify({ terceirizados: [{ servico: 'Sondagem SPT e rotativa', idTarefa: 'F70' }, { servico: 'Batimetria' }] });
  let z = (await chamar('diretoria', 'GET', R + '?projeto=pZ')).corpo.projetos[0];
  assert.strictEqual(z.vinculados[0].situacaoItem, 'item-mudou');
  assert.strictEqual(z.travaPlanoAntigo, true);
  for (const chave of ['t:F70', 'plZ#1']) {
    for (const quem of ['comercial', 'diretoria']) {
      const r = await chamar(quem, 'POST', R + '/confirmar', { idTerceirizado: 'cZ2', chave, excecao: { justificativa: 'tentativa com justificativa longa' } });
      assert.strictEqual(r.status, 409);
      assert.strictEqual(r.corpo.codigo, 'PLANO_ANTIGO_MUDOU');
    }
  }
  // reordenado sem tarefa física: mesma trava
  pl.Dados_JSON = JSON.stringify({ terceirizados: [{ servico: 'Batimetria' }, { servico: 'Sondagem geotécnica' }] });
  assert.strictEqual((await chamar('comercial', 'POST', R + '/confirmar', { idTerceirizado: 'cZ2', chave: 'plZ#1' })).corpo.codigo, 'PLANO_ANTIGO_MUDOU');
  // desfeito o vínculo antigo, o projeto volta a aceitar
  const v = vinculos.find((x) => x.ID_Terceirizado === 'cZ1' && x.Situacao === 'ativo');
  assert.strictEqual((await chamar('comercial', 'POST', R + '/desfazer', { idVinculo: v.ID, motivo: 'item reordenado no plano' })).status, 200);
  z = (await chamar('diretoria', 'GET', R + '?projeto=pZ')).corpo.projetos[0];
  assert.strictEqual(z.travaPlanoAntigo, false);
  assert.strictEqual((await chamar('comercial', 'POST', R + '/confirmar', { idTerceirizado: 'cZ2', chave: 'plZ#1' })).status, 200);
});
