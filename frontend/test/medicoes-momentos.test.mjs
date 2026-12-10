// Medições: momentos, atraso, período e somas (30/11/2026). Uso: node --test test/medicoes-momentos.test.mjs (a partir de frontend/)
import test from 'node:test'
import assert from 'node:assert'
import { momentoDaMedicao, marcaDeAtraso, dataParaPeriodo, somarMedicoes, intervaloDoMes, mesRelativo, dentroDoPeriodo, valoresDaMedicao } from '../src/utils/medicoesMomentos.js'

const HOJE = new Date(2026, 10, 30, 12) // 30/11/2026

test('quatro momentos: medição, a faturar, faturado, recebido', () => {
  assert.equal(momentoDaMedicao({}), 'medicao')
  assert.equal(momentoDaMedicao({ Nr_OS_OPP: '187' }), 'a_faturar')
  assert.equal(momentoDaMedicao({ Nr_OS_OPP: '187', Nr_NF: '417' }), 'faturado')
  assert.equal(momentoDaMedicao({ Nr_OS_OPP: '187', Nr_NF: '417', Status_Financeiro: 'Recebido' }), 'recebido')
})

test('dois tipos de atraso: vencida sem faturar e faturado vencido sem receber', () => {
  assert.equal(marcaDeAtraso({ Data_Previsao: '2026-10-10' }, HOJE), 'vencida_sem_faturar')
  assert.equal(marcaDeAtraso({ Nr_OS_OPP: '1', Data_Prevista: '2026-12-10' }, HOJE), null)
  assert.equal(marcaDeAtraso({ Nr_NF: '5', Data_Vencimento: '2026-11-01' }, HOJE), 'faturado_vencido')
  assert.equal(marcaDeAtraso({ Nr_NF: '5', Data_Vencimento: '2026-12-01' }, HOJE), null)
  assert.equal(marcaDeAtraso({ Nr_NF: '5', Data_Vencimento: '2026-01-01', Status_Financeiro: 'Recebido' }, HOJE), null)
  assert.equal(marcaDeAtraso({ Nr_NF: '5' }, HOJE), null) // nota sem vencimento não é atraso
})

test('período: faturadas pelo vencimento, as demais pela data prevista; sem data fica fora quando há período', () => {
  assert.equal(dataParaPeriodo({ Nr_NF: '5', Data_Vencimento: '2026-12-15', Data_Prevista: '2026-10-01' }), '2026-12-15')
  assert.equal(dataParaPeriodo({ Data_Prevista: '2026-10-01' }), '2026-10-01')
  assert.equal(dentroDoPeriodo({ Data_Prevista: '2026-12-10' }, '2026-12-01', '2026-12-31'), true)
  assert.equal(dentroDoPeriodo({ Data_Prevista: '2027-01-10' }, '2026-12-01', '2026-12-31'), false)
  assert.equal(dentroDoPeriodo({ Nr_NF: '9' }, '2026-12-01', '2026-12-31'), false)
  assert.equal(dentroDoPeriodo({ Nr_NF: '9' }, '', ''), true)
})

test('atalhos de mês', () => {
  assert.deepStrictEqual(intervaloDoMes(2026, 2), ['2026-02-01', '2026-02-28'])
  assert.deepStrictEqual(mesRelativo(HOJE, 0), ['2026-11-01', '2026-11-30'])
  assert.deepStrictEqual(mesRelativo(HOJE, 1), ['2026-12-01', '2026-12-31'])
})

test('valores: número do servidor não perde o decimal; saldo nunca é negativo; soma é soma dos saldos', () => {
  assert.equal(valoresDaMedicao({ Valor_Medicao: 77785.12 }).total, 77785.12)
  assert.equal(valoresDaMedicao({ Valor_Medicao: '77.785,12' }).total, 77785.12)
  const s = somarMedicoes([
    { Valor_Medicao: 1000, valorRecebidoOPP: 400 },
    { Valor_Medicao: 2000, Status_Financeiro: 'Recebido' },
    { Valor_Medicao: 500, valorRecebidoOPP: 700 },
  ])
  assert.deepStrictEqual(s, { total: 3500, recebido: 3100, saldo: 600, linhas: 3 })
})

test('Nr_NF no formato "O.S. - parcela" é documento do OPP, não nota fiscal (10/12/2026)', async () => {
  const { ehDocumentoOPP, nfDaMedicao, documentoOPPDaMedicao, momentoDaMedicao } = await import('../src/utils/medicoesMomentos.js')
  assert.equal(ehDocumentoOPP({ Nr_NF: '78 - 1', Nr_OS_OPP: '78' }), true)
  assert.equal(ehDocumentoOPP({ Nr_NF: '176-1', Nr_OS_OPP: '0176' }), true, 'zeros à esquerda não atrapalham')
  assert.equal(ehDocumentoOPP({ Nr_NF: '78 - 1', OC: '78' }), true, 'a base pode ser a OC')
  assert.equal(ehDocumentoOPP({ Nr_NF: '503 - 1', Nr_OS_OPP: '90' }), false, 'base diferente da O.S. da linha: pode ser NF - parcela')
  assert.equal(ehDocumentoOPP({ Nr_NF: '62 - 1' }), false, 'sem O.S. na linha não dá para afirmar')
  assert.equal(ehDocumentoOPP({ Nr_NF: '2026-150', Nr_OS_OPP: '2026' }), false, 'parcela de mais de 2 dígitos não é documento')
  assert.equal(ehDocumentoOPP({ Nr_NF: '503', Nr_OS_OPP: '503' }), false)
  assert.equal(ehDocumentoOPP({ Nr_NF: 'NF-12345', Nr_OS_OPP: '12345' }), false)
  assert.equal(ehDocumentoOPP({ Nr_NF: '' }), false)
  assert.equal(nfDaMedicao({ Nr_NF: '503' }), '503')
  assert.equal(nfDaMedicao({ Nr_NF: '78 - 1', Nr_OS_OPP: '78' }), '')
  assert.equal(nfDaMedicao({ Nr_NF: '503 - 1', Nr_OS_OPP: '90' }), '503 - 1')
  assert.equal(documentoOPPDaMedicao({ Nr_NF: '78 - 1', Nr_OS_OPP: '78' }), '78 - 1')
  assert.equal(documentoOPPDaMedicao({ Nr_NF: '503' }), '')
  // documento do OPP sem baixa não vira "faturado": com O.S. é a faturar
  assert.equal(momentoDaMedicao({ Nr_NF: '78 - 1', Nr_OS_OPP: '78', Status_Financeiro: 'Pendente' }), 'a_faturar')
  assert.equal(momentoDaMedicao({ Nr_NF: '78 - 1', Nr_OS_OPP: '78', Status_Financeiro: 'Recebido' }), 'recebido')
  assert.equal(momentoDaMedicao({ Nr_NF: '503', Status_Financeiro: 'Faturado' }), 'faturado')
})

test('campos Doc_OPP e Nota_Fiscal do backend têm prioridade sobre a regra local', async () => {
  const { nfDaMedicao, documentoOPPDaMedicao } = await import('../src/utils/medicoesMomentos.js')
  assert.equal(nfDaMedicao({ Nr_NF: '78 - 1', Nota_Fiscal: '', Doc_OPP: '78 - 1' }), '')
  assert.equal(documentoOPPDaMedicao({ Nr_NF: '78 - 1', Nota_Fiscal: '', Doc_OPP: '78 - 1' }), '78 - 1')
  assert.equal(nfDaMedicao({ Nr_NF: '503', Nota_Fiscal: '503', Doc_OPP: '' }), '503')
})
