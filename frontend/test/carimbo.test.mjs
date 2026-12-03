import test from 'node:test'
import assert from 'node:assert/strict'
import { carimboEmissao } from '../src/utils/carimbo.js'

test('carimbo em hora de Brasília: nome de arquivo, título do PDF e texto', () => {
  const c = carimboEmissao(new Date('2026-12-03T03:45:00Z'))
  assert.equal(c.arquivo, '2026-12-03_00h45')
  assert.equal(c.titulo, '2026-12-03 00h45')
  assert.equal(c.legivel, '03/12/2026 às 00:45')
  assert.equal(carimboEmissao(new Date('2026-12-03T02:59:00Z')).arquivo, '2026-12-02_23h59')
})
