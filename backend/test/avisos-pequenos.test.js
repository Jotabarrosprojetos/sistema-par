// 16/12/2026: chave do "Ignorar 30d" lê a NF inteira; aviso individual vai em tempo real só a quem é destino. node --test
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

function injetar(rel, exportado) {
  const f = require.resolve(path.join(__dirname, '..', rel));
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportado, children: [], paths: [] };
}
const enviados = [];
injetar('src/services/websocketService.js', {
  broadcast: (type, payload, perfis) => enviados.push({ via: 'perfil', perfis }),
  sendToUser: (id, type, payload) => enviados.push({ via: 'pessoa', id }),
  initWebSocket: () => {}, getConnectedCount: () => 0,
});
const inseridos = [];
const bancoFalso = { insertRow: async (t, r) => { inseridos.push(r); }, getAllRows: async () => [], updateManyRowsWhere: async () => {}, insertManyRows: async () => {} };
injetar('src/services/googleSheetsService.js', bancoFalso);
injetar('src/services/postgresService.js', bancoFalso);
const { chaveEspecifica, createAlert } = require('../src/services/alertService');
test.after(() => { setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

test('Ignorar 30d: NF "503 - 1" e NF "503" têm chaves diferentes', () => {
  const a = chaveEspecifica('FATURA_VENCIDA', 'NF 503 - 1 do projeto "x" venceu em 2026-12-01 sem recebimento registrado.');
  const b = chaveEspecifica('FATURA_VENCIDA', 'NF 503 do projeto "x" venceu em 2026-12-01 sem recebimento registrado.');
  assert.equal(a, '503 - 1');
  assert.equal(b, '503');
  assert.equal(chaveEspecifica('MEDICAO_ATRASADA', 'Medição "Etapa 02" atrasada'), 'Etapa 02');
  assert.equal(chaveEspecifica('OUTRO', 'NF 1'), '');
});

test('aviso com destinatários vai só a eles; sem destinatário, ao perfil', async () => {
  enviados.length = 0;
  await createAlert({ tipo: 'T', mensagem: 'm', setorDestino: 'Diretoria', usuariosDestino: ['u1', 'u2'] });
  assert.deepEqual(enviados, [{ via: 'pessoa', id: 'u1' }, { via: 'pessoa', id: 'u2' }]);
  enviados.length = 0;
  await createAlert({ tipo: 'T', mensagem: 'm', setorDestino: ['Diretoria', 'Financeiro'] });
  assert.deepEqual(enviados, [{ via: 'perfil', perfis: ['Diretoria', 'Financeiro'] }]);
  assert.equal(inseridos[0].Usuario_Destino, 'u1,u2');
});
