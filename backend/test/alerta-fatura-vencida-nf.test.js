// FATURA_VENCIDA: número da NF lido da mensagem, inclusive com espaço e hífen (14/12/2026). node --test
const test = require('node:test');
const assert = require('node:assert');
const { nfDoAlertaFatura } = require('../src/services/alertService');
// o serviço abre conexões ao ser carregado: encerra o processo ao fim, como nos outros testes de rota
test.after(() => { setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });

test('NF com espaço e hífen é lida inteira; NF simples continua igual', () => {
  assert.equal(nfDoAlertaFatura('NF 503 - 1 do projeto "ARQ-1 Escola" venceu em 2026-12-01 sem recebimento registrado.'), '503 - 1');
  assert.equal(nfDoAlertaFatura('NF 1287 do projeto "INF-2 Estrada" venceu em 2026-12-01 sem recebimento registrado.'), '1287');
  assert.equal(nfDoAlertaFatura('NF 503 do projeto "x" venceu'), '503');
});

test('"503" não casa com o alerta da NF "5030" nem com o da "503 - 1"', () => {
  assert.notEqual(nfDoAlertaFatura('NF 5030 do projeto "x" venceu'), '503');
  assert.notEqual(nfDoAlertaFatura('NF 503 - 1 do projeto "x" venceu'), '503');
});

test('mensagem fora do padrão: primeira palavra depois de NF; sem NF, vazio', () => {
  assert.equal(nfDoAlertaFatura('NF 77 venceu'), '77');
  assert.equal(nfDoAlertaFatura('sem número'), '');
});
