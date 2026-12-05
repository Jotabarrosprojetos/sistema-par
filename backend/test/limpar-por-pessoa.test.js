// Limpar por pessoa (fatia 2, 05/12/2026): limpar = visto; some só para quem limpou, com registro de quem e quando. node --test
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.USE_POSTGRES;
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const express = require('express');

const tipos = [
  ['MARGEM_ABAIXO_MINIMO', 'error'], ['CUSTO_PRODUCAO_ULTRAPASSOU', 'error'], ['MEDICAO_ATRASADA', 'error'], ['FATURA_VENCIDA', 'error'],
  ['MUDANCA_DATA_RECEBIMENTO', 'warning'], ['OS_OPP_NAO_CRIADA', 'warning'], ['PLANEJAMENTO_REJEITADO', 'error'],
  ['SEM_RESPONSAVEL', 'error'], ['SEM_FASE', 'warning'], ['SEM_TEMPO_ESTIMADO', 'warning'], ['TAREFA_ATRASADA', 'error'],
  ['EAP_TAREFA_GRANDE', 'warning'], ['VINCULO_OPP_INCOMPLETO', 'warning'],
  ['VENCE_HOJE', 'warning'], ['VENCE_AMANHA', 'error'], ['MEDICAO_PROXIMA', 'warning'],
  ['TIPO_NOVO_AINDA_SEM_CLASSIFICAR', 'warning'],
];
const alertas = tipos.map(([t, n], i) => ({
  ID: 'a' + i, Tipo_Alerta: t, Status: 'ativo', Nivel: n, Setor_Destino: 'Todos', ID_Projeto: 'p1',
  Data_Geracao: new Date(2026, 11, 1, 0, i).toISOString(), Mensagem: 'm' + i, Visto_Por: '',
}));
const bancoFalso = new Proxy({
  async readSheet(t) { return t === 'Alertas' ? alertas : t === 'Projetos_Contratos' ? [{ ID_Projeto: 'p1', Nome: 'Obra', Setor: 'Arquitetura' }] : []; },
  async findOne(t, f) { return (t === 'Alertas' ? alertas : []).find(f); },
  async updateRowById(t, campo, id, novo) { const i = alertas.findIndex((a) => a.ID === id); if (i >= 0) alertas[i] = { ...alertas[i], ...novo }; },
}, { get: (alvo, nome) => alvo[nome] || (async () => []) });
function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/alertService.js', { checkAllAlerts: async () => [] });
injetar('src/middleware/audit.js', { auditMiddleware: () => (q, s, n) => n(), registrarRecusa: () => (q, s, n) => n(), registrarAuditoria: async () => {} });

const app = express();
app.use(express.json());
app.use('/api/alertas', require('../src/routes/alertas'));
app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
let servidor; let base;
test.before(async () => { await new Promise((ok) => { servidor = http.createServer(app).listen(0, ok); }); base = 'http://127.0.0.1:' + servidor.address().port; });
test.after(() => { servidor.close(); setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });
async function ler(caminho, usuario = 'u1', metodo = 'GET') {
  const token = jwt.sign({ id: usuario, nome: 'Pessoa ' + usuario, email: usuario + '@x', perfil: 'Diretoria', perfilCadastro: 'Diretoria' }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const r = await fetch(base + '/api/alertas' + caminho, { method: metodo, headers: { authorization: 'Bearer ' + token } });
  return { status: r.status, corpo: await r.json(), total: r.headers.get('x-total-count') };
}

test('limpar tira o alerta só da lista de quem limpou, e registra quem e quando', async () => {
  const antes = (await ler('', 'u1')).corpo.length;
  const alvo = (await ler('', 'u1')).corpo[0];
  assert.equal((await ler('/' + alvo.ID + '/limpar', 'u1', 'PUT')).status, 200);
  assert.equal((await ler('', 'u1')).corpo.length, antes - 1, 'some para quem limpou');
  assert.equal((await ler('', 'u2')).corpo.length, antes, 'continua para os outros');
  assert.equal((await ler('/count', 'u1')).corpo.total, antes - 1);
  assert.equal((await ler('/count', 'u2')).corpo.total, antes);
  const reg = JSON.parse(alertas.find((a) => a.ID === alvo.ID).Visto_Registro);
  assert.equal(reg.length, 1);
  assert.equal(reg[0].id, 'u1');
  assert.equal(reg[0].nome, 'Pessoa u1');
  assert.ok(reg[0].em);
  assert.equal(alertas.find((a) => a.ID === alvo.ID).Status, 'ativo', 'o alerta não é resolvido nem apagado');
});

test('limpar duas vezes não duplica o registro; /visto e /resolver fazem o mesmo (telas em cache)', async () => {
  const alvo = (await ler('', 'u3')).corpo[0];
  await ler('/' + alvo.ID + '/limpar', 'u3', 'PUT');
  await ler('/' + alvo.ID + '/limpar', 'u3', 'PUT');
  assert.equal(JSON.parse(alertas.find((a) => a.ID === alvo.ID).Visto_Registro).filter((r) => r.id === 'u3').length, 1);
  const outro = (await ler('', 'u3')).corpo[0];
  assert.equal((await ler('/' + outro.ID + '/visto', 'u3', 'PUT')).status, 200);
  const outro2 = (await ler('', 'u3')).corpo[0];
  assert.equal((await ler('/' + outro2.ID + '/resolver', 'u3', 'PUT')).status, 200);
  assert.ok(!(await ler('', 'u3')).corpo.some((a) => [alvo.ID, outro.ID, outro2.ID].includes(a.ID)));
  assert.equal((await ler('/inexistente/limpar', 'u3', 'PUT')).status, 404);
});

test('"limpar tudo" limpa só o que a central mostra a quem pediu; o escondido (cadastro) e a lista dos outros ficam', async () => {
  const visiveis = (await ler('', 'u4')).corpo.length;
  const r = await ler('/limpar', 'u4', 'POST');
  assert.equal(r.status, 200);
  assert.equal(r.corpo.limpados, visiveis);
  assert.equal((await ler('', 'u4')).corpo.length, 0);
  assert.equal((await ler('?todos=1', 'u4')).corpo.filter((a) => !a.Visto_Por.includes('u4')).length > 0, true, 'o escondido não foi tocado');
  assert.ok((await ler('', 'u5')).corpo.length > 0, 'outro usuário continua vendo');
  assert.equal((await ler('/limpar', 'u4', 'POST')).corpo.limpados, 0);
});

test('?limpados=1 devolve também o que a própria pessoa já limpou', async () => {
  assert.ok((await ler('?limpados=1', 'u4')).corpo.length > 0);
});

test('o ClickUp recria os alertas mas leva o limpado junto, em todas as linhas (o insert em lote usa as chaves da primeira)', () => {
  const { preservarLimpados } = require('../src/utils/alertasCentral');
  const existentes = [
    { ID: 'B', Visto_Por: 'u1', Visto_Registro: '[{"id":"u1"}]' },
    { ID: 'C', Visto_Por: '' },
  ];
  const novos = preservarLimpados([{ ID: 'A', Mensagem: 'a' }, { ID: 'B', Mensagem: 'b' }, { ID: 'C', Mensagem: 'c' }], existentes);
  assert.deepEqual(novos.map((a) => Object.keys(a).includes('Visto_Registro') && Object.keys(a).includes('Visto_Por')), [true, true, true]);
  assert.equal(novos[0].Visto_Por, '');
  assert.equal(novos[1].Visto_Por, 'u1');
  assert.equal(novos[1].Visto_Registro, '[{"id":"u1"}]');
  assert.equal(novos[2].Visto_Registro, '');
  assert.ok(novos.every((a) => a.Status === 'ativo'));
});

test('limpar duas pessoas o mesmo alerta mantém os dois registros e não mexe no Status', async () => {
  const alvo = (await ler('', 'u8')).corpo[0];
  await ler('/' + alvo.ID + '/limpar', 'u8', 'PUT');
  await ler('/' + alvo.ID + '/limpar', 'u9', 'PUT');
  const linha = alertas.find((a) => a.ID === alvo.ID);
  assert.ok(linha.Visto_Por.includes('u8') && linha.Visto_Por.includes('u9'));
  assert.equal(linha.Status, 'ativo');
});
