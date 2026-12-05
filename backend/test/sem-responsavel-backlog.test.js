const test = require('node:test');
const assert = require('node:assert');
const { hasNoAssignee, emBacklog } = require('../src/services/clickupService');

const tarefa = (status, assignees = [], type = 'custom') => ({ status: { status, type }, assignees });

test('tarefa em backlog sem responsável não gera alerta', () => {
  assert.strictEqual(hasNoAssignee(tarefa('backlog')), false);
  assert.strictEqual(hasNoAssignee(tarefa(' Backlog ')), false);
  assert.strictEqual(emBacklog(tarefa('BACKLOG')), true);
});

test('tarefa fora do backlog sem responsável continua gerando alerta', () => {
  assert.strictEqual(hasNoAssignee(tarefa('em andamento')), true);
  assert.strictEqual(hasNoAssignee(tarefa('a fazer')), true);
  assert.strictEqual(hasNoAssignee({ status: { status: 'em andamento' } }), true);
});

test('tarefa com responsável ou concluída não gera alerta', () => {
  assert.strictEqual(hasNoAssignee(tarefa('em andamento', [{ id: 1 }])), false);
  assert.strictEqual(hasNoAssignee(tarefa('concluído', [], 'closed')), false);
});

test('tarefa sem status não é backlog', () => {
  assert.strictEqual(emBacklog({}), false);
});

test.after(() => { setTimeout(() => process.exit(process.exitCode || 0), 300).unref(); });
