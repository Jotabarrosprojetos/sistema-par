// Dashboard de terceirizados (30/11/2026). Uso: node --test test/terceirizados-painel.test.mjs (a partir de frontend/)
import test from 'node:test'
import assert from 'node:assert'
import { setorNormalizado, situacaoNoPainel, pagoEmAnaliseExterna, resumoPorSetor, limitesPorProjeto, FILTROS_PAINEL } from '../src/utils/terceirizadosPainel.js'

const HOJE = new Date(2026, 10, 30, 12)
const t = (o) => ({ Status_ClickUp: 'em andamento', Data_Vencimento: '2026-10-01', Valor_Contratado: '1000', Valor_Liquidado: '0', Saldo: '1000', Setor: 'Arquitetura', nomeProjeto: 'ARQ-1', ID_Projeto: 'p1', Percentual_Contrato: '5', ...o })

test('atrasado é só do fornecedor: prazo vencido e ainda não entregou', () => {
  assert.equal(situacaoNoPainel(t({}), HOJE), 'atrasada_fornecedor')
  assert.equal(situacaoNoPainel(t({ Status_ClickUp: 'em negociação' }), HOJE), 'atrasada_fornecedor')
  assert.equal(situacaoNoPainel(t({ Status_ClickUp: 'análise técnica' }), HOJE), 'atrasada_fornecedor')
  assert.equal(situacaoNoPainel(t({ Data_Vencimento: '2026-12-20' }), HOJE), 'no_prazo')
  assert.equal(situacaoNoPainel(t({ Data_Vencimento: '', Data_Entrega_Prevista: '2026-09-01' }), HOJE), 'atrasada_fornecedor')
})

test('análise externa não é atraso do fornecedor, mesmo com prazo vencido; concluído, arquivado e cancelado ficam fora', () => {
  assert.equal(situacaoNoPainel(t({ Status_ClickUp: 'análise externa' }), HOJE), 'aguardando_cliente')
  assert.equal(situacaoNoPainel(t({ Status_ClickUp: 'concluído' }), HOJE), 'concluida')
  assert.equal(situacaoNoPainel(t({ Status_ClickUp: 'arquivada' }), HOJE), 'arquivada')
  assert.equal(situacaoNoPainel(t({ Status: 'Cancelado' }), HOJE), 'cancelada')
})

test('pago e ainda em análise externa: candidato a tarefa esquecida', () => {
  assert.equal(pagoEmAnaliseExterna(t({ Status_ClickUp: 'análise externa', Valor_Liquidado: '1000', Saldo: '0' }), HOJE), true)
  assert.equal(pagoEmAnaliseExterna(t({ Status_ClickUp: 'análise externa' }), HOJE), false) // ainda tem saldo
  assert.equal(pagoEmAnaliseExterna(t({ Status_ClickUp: 'análise externa', Valor_Contratado: '0', Saldo: '0' }), HOJE), false) // sem valor contratado
  assert.equal(pagoEmAnaliseExterna(t({ Valor_Liquidado: '1000', Saldo: '0' }), HOJE), false) // não está em análise externa
})

test('setor vem do projeto: nome do setor, depois prefixo do projeto, senão "Sem setor"', () => {
  assert.equal(setorNormalizado({ Setor: 'ARQUITETURA / ENGENHARIA' }), 'Arquitetura')
  assert.equal(setorNormalizado({ Setor: '', nomeProjeto: 'SAN-27-SAA WENCESLAU' }), 'Saneamento')
  assert.equal(setorNormalizado({ Setor: '', nomeProjeto: 'INF-2026-1' }), 'Infraestrutura')
  assert.equal(setorNormalizado({ Setor: '', nomeProjeto: '' }), 'Sem setor')
})

test('resumo por setor soma atrasados, aguardando cliente, saldo condicionado e pagos em análise', () => {
  const rows = [
    t({}), t({ Setor: 'Infraestrutura' }),
    t({ Status_ClickUp: 'análise externa', Valor_Contratado: '2000', Valor_Liquidado: '500', Saldo: '1500' }),
    t({ Status_ClickUp: 'análise externa', Valor_Contratado: '800', Valor_Liquidado: '800', Saldo: '0' }),
    t({ Status_ClickUp: 'concluído' }),
  ]
  const r = resumoPorSetor(rows, HOJE)
  assert.equal(r.total.atrasados, 2)
  assert.equal(r.total.aguardandoCliente, 2)
  assert.equal(r.total.saldoCondicionado, 1500)
  assert.equal(r.total.pagoEmAnalise, 1)
  assert.equal(r.porSetor.Arquitetura.atrasados, 1)
  assert.equal(r.porSetor.Infraestrutura.atrasados, 1)
})

test('limites por projeto: 20% é o teto, faixa amarela a partir de 16%, cancelados fora', () => {
  const rows = [
    t({ ID_Projeto: 'a', Percentual_Contrato: '10' }), t({ ID_Projeto: 'a', Percentual_Contrato: '7' }), // 17%: amarela
    t({ ID_Projeto: 'b', Percentual_Contrato: '21,5' }), // acima
    t({ ID_Projeto: 'c', Percentual_Contrato: '3' }),
    t({ ID_Projeto: 'c', Percentual_Contrato: '50', Status: 'Cancelado' }), // fora
  ]
  const l = limitesPorProjeto(rows)
  assert.deepStrictEqual(l.map((p) => [p.idProjeto, p.perc, p.faixa]), [['b', 21.5, 'acima'], ['a', 17, 'amarela'], ['c', 3, 'ok']])
})

test('os filtros do painel usam as mesmas regras', () => {
  assert.equal(FILTROS_PAINEL.atrasados.vale(t({}), HOJE), true)
  assert.equal(FILTROS_PAINEL.aguardando_cliente.vale(t({ Status_ClickUp: 'análise externa' }), HOJE), true)
  assert.equal(FILTROS_PAINEL.pago_em_analise.vale(t({ Status_ClickUp: 'análise externa' }), HOJE), false)
})

test('setor Administrativo é reconhecido e, no painel, soma em "Sem setor" sem quebrar', () => {
  assert.equal(setorNormalizado({ Setor: 'Administrativo' }), 'Administrativo')
  const r = resumoPorSetor([t({ Setor: 'Administrativo', nomeProjeto: '' })], HOJE)
  assert.equal(r.porSetor['Sem setor'].atrasados, 1)
  assert.equal(r.total.atrasados, 1)
})
