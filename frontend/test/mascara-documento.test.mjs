// Máscara de documento nas exportações (30/11/2026). Uso: node --test test/mascara-documento.test.mjs (a partir de frontend/)
import test from 'node:test'
import assert from 'node:assert'
import { mascararDocumento } from '../src/utils/mascaraDocumento.js'

test('CPF aparece mascarado, sem os três primeiros e os dois últimos dígitos', () => {
  assert.equal(mascararDocumento('123.456.789-09'), '***.456.789-**')
  assert.equal(mascararDocumento('12345678909'), '***.456.789-**')
})

test('CNPJ é público e aparece inteiro, formatado', () => {
  assert.equal(mascararDocumento('12345678000195'), '12.345.678/0001-95')
  assert.equal(mascararDocumento('12.345.678/0001-95'), '12.345.678/0001-95')
})

test('vazio fica vazio e formato desconhecido não vaza dígitos', () => {
  assert.equal(mascararDocumento(''), '')
  assert.equal(mascararDocumento(null), '')
  assert.equal(mascararDocumento('1234567'), '***' + '4567')
  assert.equal(mascararDocumento('123'), '***')
})
