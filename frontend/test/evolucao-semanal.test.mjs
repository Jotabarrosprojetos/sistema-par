// Dados da aba Evolução. node --test test/*.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { variacaoPontos, serieAtrasadas, serieFluxo, temAdiadas, descreverVariacao } from '../src/utils/evolucaoSemanal.js'

const p = (data, origem, pa, pm) => ({ data, origem, aprovacao: { pct: pa }, medicao: { pct: pm } })

test('variação em pontos entre as duas últimas fotos; sem percentual não inventa', () => {
  assert.equal(variacaoPontos([p('2026-12-07', 'real', 43, 12.5), p('2026-12-14', 'real', 38.4, 12.5)], 'aprovacao'), -4.6)
  assert.equal(variacaoPontos([p('2026-12-07', 'real', null, 1)], 'aprovacao'), null)
  assert.equal(variacaoPontos([p('2026-12-07', 'real', null, 1), p('2026-12-14', 'real', 5, 1)], 'aprovacao'), null)
})

test('estimada e real: a estimada continua até o primeiro ponto real, sem buraco', () => {
  const s = serieAtrasadas([p('2026-11-30', 'reconstruido', 50, 10), p('2026-12-07', 'real', 40, 12)])
  assert.equal(s[0].aprovReal, null); assert.equal(s[0].aprovEstimada, 50)
  assert.equal(s[1].aprovReal, 40); assert.equal(s[1].aprovEstimada, 40)
  assert.equal(s[1].rotulo, '07/12')
})

test('adiadas só aparecem quando há medida; a descrição da variação usa o sentido certo', () => {
  assert.equal(temAdiadas([{ adiadas: null }]), false)
  assert.equal(temAdiadas([{ adiadas: 0 }]), true)
  assert.deepEqual(serieFluxo([{ ate: '2026-12-14', resolvidas: 3, novas: 2, adiadas: null }]), [{ rotulo: '14/12', resolvidas: 3, novas: 2, adiadas: null }])
  assert.equal(descreverVariacao(-6.1).tom, 'ok')
  assert.equal(descreverVariacao(4.2).tom, 'critico')
  assert.match(descreverVariacao(1).texto, /1 ponto a mais/)
  assert.equal(descreverVariacao(null).tom, undefined)
})
