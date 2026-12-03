import test from 'node:test'
import assert from 'node:assert/strict'
import { ehDataISO, dataOuTexto, rotuloInicioOS, diasEntre } from '../src/utils/osExterna.js'

test('Nº de O.S. não vira data: texto volta como está, rótulo muda, dias é null', () => {
  assert.equal(ehDataISO('2026/0142'), false)
  assert.equal(ehDataISO('2026-12-0001'), false)
  assert.equal(ehDataISO('2026-13-45'), false)
  assert.equal(ehDataISO('2026-12-03'), true)
  assert.equal(ehDataISO('2026-12-03T00:00:00.000Z'), true)
  assert.equal(dataOuTexto('2026/0142'), '2026/0142')
  assert.equal(dataOuTexto('2026-12-03'), '03/12/2026')
  assert.equal(dataOuTexto(''), '—')
  assert.equal(dataOuTexto(null), '—')
  assert.equal(rotuloInicioOS('2026/0142'), 'Nº O.S. Externa')
  assert.equal(rotuloInicioOS('2026-12-03'), 'Início O.S.')
  assert.equal(diasEntre('2026/0142', '2026-12-03'), null)
  assert.equal(diasEntre('2026-12-01', '2026-12-03'), 2)
  assert.equal(diasEntre('2026-12-03', '2026-12-01'), -2)
})
