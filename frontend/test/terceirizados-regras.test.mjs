// Regras da tela de Terceirizados (30/11/2026). Uso: node --test test/terceirizados-regras.test.mjs (a partir de frontend/)
import test from 'node:test'
import assert from 'node:assert'
import { valoresDaLinha, ehConcluidoEPago, ehCancelado, linkTarefaClickUp, nomeResponsavel, somarLinhas } from '../src/utils/terceirizadosRegras.js'

const t = (o) => ({ Status_ClickUp: 'Concluído', Valor_Contratado: '10000', Valor_Liquidado: '10000', Saldo: '0', ...o })

test('concluído e pago por inteiro fica escondido; com saldo ou sem valor aparece', () => {
  assert.equal(ehConcluidoEPago(t({})), true)
  assert.equal(ehConcluidoEPago(t({ Valor_Liquidado: '4000', Saldo: '6000' })), false)
  assert.equal(ehConcluidoEPago(t({ Valor_Contratado: '0', Valor_Liquidado: '0', Saldo: '0' })), false)
  assert.equal(ehConcluidoEPago(t({ Status_ClickUp: 'Em andamento' })), false)
})

test('valores em formato BR são lidos certo', () => {
  const v = valoresDaLinha({ Valor_Contratado: '10.500,00', Valor_Liquidado: '2.500,50', Saldo: '7.999,50' })
  assert.deepStrictEqual(v, { contratado: 10500, pago: 2500.5, saldo: 7999.5 })
})

test('soma só das linhas visíveis, cancelados fora, saldo é a soma dos saldos', () => {
  const linhas = [
    t({ Status_ClickUp: 'Em andamento', Valor_Contratado: '1000', Valor_Liquidado: '400', Saldo: '600' }),
    t({ Status_ClickUp: 'Em andamento', Valor_Contratado: '2000', Valor_Liquidado: '2500', Saldo: '0' }),
    t({ Status: 'Cancelado', Status_ClickUp: 'Cancelado', Valor_Contratado: '9999', Valor_Liquidado: '0', Saldo: '9999' }),
  ]
  const s = somarLinhas(linhas)
  assert.equal(s.contratado, 3000)
  assert.equal(s.pago, 2900)
  assert.equal(s.saldo, 600) // soma dos saldos; contratado - pago daria 100
  assert.equal(s.linhas, 2)
  assert.equal(s.canceladosFora, 1)
  assert.equal(ehCancelado(linhas[2]), true)
})

test('link da tarefa do ClickUp só existe quando há ID', () => {
  assert.equal(linkTarefaClickUp({ ID_Tarefa_ClickUp: '86abc12' }), 'https://app.clickup.com/t/86abc12')
  assert.equal(linkTarefaClickUp({ ID_Tarefa_ClickUp: '' }), '')
  assert.equal(linkTarefaClickUp({}), '')
})

test('responsável aceita texto simples e JSON de usuários do ClickUp', () => {
  assert.equal(nomeResponsavel('Ana Souza'), 'Ana Souza')
  assert.equal(nomeResponsavel(JSON.stringify([{ username: 'Ana' }, { name: 'Bruno' }])), 'Ana, Bruno')
  assert.equal(nomeResponsavel(''), '')
  assert.equal(nomeResponsavel(null), '')
})
