// Trava de execução (utils/trava.js): ordem, cliente que desiste na fila e no meio, chaves diferentes em paralelo. node --test
const test = require('node:test');
const assert = require('node:assert');
const { serializar } = require('../src/utils/trava');

const dorme = (ms) => new Promise((ok) => setTimeout(ok, ms));
function pedido(chave, nome, log, { duracao = 20, desisteNaFila = false, desisteNoMeio = false } = {}) {
  const req = { socket: { destroyed: false } };
  const res = { end() { log.push('fim ' + nome); } };
  const mw = serializar(() => chave);
  const pronto = new Promise((ok) => {
    mw(req, res, async () => {
      log.push('ini ' + nome);
      if (desisteNoMeio) req.socket.destroyed = true; // o cliente foi embora, o handler segue gravando
      await dorme(duracao);
      res.end();
      ok();
    });
    if (desisteNaFila) { req.socket.destroyed = true; setTimeout(ok, 120); }
  });
  return pronto;
}

test('mesma chave roda uma de cada vez, na ordem de chegada', async () => {
  const log = [];
  await Promise.all([pedido('k1', 'A', log), pedido('k1', 'B', log), pedido('k1', 'C', log)]);
  assert.deepEqual(log, ['ini A', 'fim A', 'ini B', 'fim B', 'ini C', 'fim C']);
});

test('chaves diferentes não se esperam', async () => {
  const log = [];
  await Promise.all([pedido('x', 'A', log, { duracao: 40 }), pedido('y', 'B', log, { duracao: 5 })]);
  assert.deepEqual(log.slice(0, 2), ['ini A', 'ini B']);
  assert.equal(log.indexOf('fim B') < log.indexOf('fim A'), true);
});

test('quem desiste na fila não roda e não deixa o seguinte correr junto', async () => {
  const log = [];
  await Promise.all([pedido('k2', 'A', log, { duracao: 40 }), pedido('k2', 'B', log, { desisteNaFila: true }), pedido('k2', 'C', log)]);
  assert.deepEqual(log, ['ini A', 'fim A', 'ini C', 'fim C'], 'B nunca rodou e C só começou depois do fim de A');
});

test('quem desiste no meio continua com a vez até o handler terminar', async () => {
  const log = [];
  await Promise.all([pedido('k3', 'A', log, { duracao: 40, desisteNoMeio: true }), pedido('k3', 'B', log)]);
  assert.deepEqual(log, ['ini A', 'fim A', 'ini B', 'fim B'], 'B só começa depois de A terminar de gravar');
});
