// Trava do front para conta com senha provisória (achado da revisão de 02/12/2026):
// o 403 TROCAR_SENHA não pode apagar a sessão, e os alertas não podem ser buscados antes da troca.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const api = readFileSync(new URL('../src/utils/api.js', import.meta.url), 'utf8')
const alertas = readFileSync(new URL('../src/contexts/AlertContext.jsx', import.meta.url), 'utf8')

test('o interceptor só derruba a sessão em 401, nunca em TROCAR_SENHA', () => {
  const bloco = api.slice(api.indexOf('interceptors.response'))
  assert.match(bloco, /status === 401/)
  assert.doesNotMatch(bloco, /TROCAR_SENHA['"]\)?\s*\{/)
  assert.doesNotMatch(bloco, /codigo === 'TROCAR_SENHA'/)
})

test('alertas e WebSocket só funcionam depois da troca de senha', () => {
  assert.match(alertas, /const ativo = !!user && !user\.deveTrocarSenha/)
  assert.doesNotMatch(alertas, /if \(!user\) return/)
})
