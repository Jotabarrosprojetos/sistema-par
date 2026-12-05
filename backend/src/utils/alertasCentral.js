// O que aparece na Central de Alertas (decisão do Beto, 01/12/2026; fatia 1 em 05/12/2026).
// Grupo A, alerta de verdade, fica na central. Grupo B (higiene de cadastro) e grupo C (informativos)
// saem da central: continuam gravados na tabela Alertas (o relatório semanal por PO e a
// "Auditoria do setor" vão ler daqui) e continuam valendo nas telas de projeto e de auditoria.
// Lista de saída, não de entrada: tipo novo de alerta aparece na central até ser classificado.

// B: higiene de cadastro e acompanhamento de tarefa (o ClickUp já avisa o responsável).
const HIGIENE_DE_CADASTRO = [
  'SEM_RESPONSAVEL', 'SEM_FASE', 'SEM_CLIENTE', 'SEM_TEMPO_ESTIMADO', 'TAREFA_SEM_PRAZO',
  'PRAZO_NAO_DEFINIDO', 'DATA_INICIAL_NAO_DEFINIDA', 'EAP_TAREFA_GRANDE', 'DAILY_SCRUM_PENDENTE',
  'PAR_PLANEJAMENTO_ATRASADO', 'TAREFA_NAO_INICIADA', 'TAREFA_ATRASADA', 'VINCULO_OPP_INCOMPLETO',
];

// Dentro da higiene, o que é execução da tarefa (atraso, não iniciada, rotina de Scrum) e o que é campo faltando no cadastro.
// Decisão do Beto, 05/12/2026: os dois viram blocos separados nos relatórios, para a leitura não misturar.
const EXECUCAO = ['TAREFA_ATRASADA', 'TAREFA_NAO_INICIADA', 'DAILY_SCRUM_PENDENTE', 'PAR_PLANEJAMENTO_ATRASADO'];
const CADASTRO_CAMPOS = HIGIENE_DE_CADASTRO.filter((t) => !EXECUCAO.includes(t));

// C: informativos, retirados por enquanto.
const INFORMATIVOS = ['VENCE_HOJE', 'VENCE_AMANHA', 'VENCE_EM_BREVE', 'MEDICAO_PROXIMA'];

const FORA_DA_CENTRAL = new Set([...HIGIENE_DE_CADASTRO, ...INFORMATIVOS]);

function naCentral(alerta) {
  return !FORA_DA_CENTRAL.has(alerta && alerta.Tipo_Alerta);
}

module.exports = { HIGIENE_DE_CADASTRO, EXECUCAO, CADASTRO_CAMPOS, INFORMATIVOS, FORA_DA_CENTRAL, naCentral };

// Ao recriar os alertas do ClickUp (apagar e reinserir por projeto), o que as pessoas já limparam passa para o
// alerta de mesmo ID. Todas as linhas levam as duas colunas (vazias se ninguém limpou): o insert em lote monta as
// colunas pela primeira linha, e uma linha sem a chave perderia o registro de quem limpou e quando.
function preservarLimpados(desejados, existentes) {
  const antes = new Map((existentes || []).filter((a) => a.Visto_Por).map((a) => [a.ID, a]));
  return desejados.map((a) => {
    const ant = antes.get(a.ID);
    return { ...a, Status: 'ativo', Visto_Por: ant ? ant.Visto_Por : '', Visto_Registro: ant ? (ant.Visto_Registro || '') : '' };
  });
}

module.exports.preservarLimpados = preservarLimpados;
