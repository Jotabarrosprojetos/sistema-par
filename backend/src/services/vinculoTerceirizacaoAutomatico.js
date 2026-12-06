/**
 * Vínculo automático de terceirização (Beto, 06/12/2026): a solicitação criada a partir da linha de corte já nasce vinculada ao item do plano.
 * O Par só LÊ o ClickUp: usa as tarefas ligadas que a sincronização já guardou em `Terceirizados.IDs_Tarefas_Ligadas`. Nada é escrito no ClickUp nem no OPP.
 * Roda no fim da sincronização de terceirizados. Chaves (as duas desligadas por padrão):
 *   VINCULO_TERCEIRIZACAO=true        a tela e as rotas do vínculo;
 *   VINCULO_TERC_AUTOMATICO=simular   só escreve no log o que vincularia, sem gravar;
 *   VINCULO_TERC_AUTOMATICO=true      grava (exige VINCULO_TERCEIRIZACAO=true).
 * VINCULO_TERC_CORTE=AAAA-MM-DD muda a linha de corte (padrão 2026-12-06).
 * Só vincula quando não há o que decidir (ver planejarAutomaticos); o resto fica para o Comercial, na tela. Nunca desfaz nem troca vínculo.
 */
const { v4: uuidv4 } = require('uuid');
const { registrarAuditoria } = require('../middleware/audit');
const { planoAprovadoMaisRecente, terceirizadosDoPlano } = require('./fisicoFinanceiroTerceirizados');
const V = require('../utils/vinculoTerceirizacao');

const QUEM = 'Par (automático)';
const modo = () => {
  const m = String(process.env.VINCULO_TERC_AUTOMATICO || '').trim().toLowerCase();
  if (m === 'simular') return 'simular';
  if (m === 'true' && process.env.VINCULO_TERCEIRIZACAO === 'true') return 'gravar';
  return 'desligado';
};
const corte = () => V.linhaDeCorte(process.env.VINCULO_TERC_CORTE);

async function vincularAutomaticamente(db, { agora = new Date() } = {}) {
  const m = modo();
  if (m === 'desligado') return { modo: m, vinculados: 0, pendentes: 0 };
  const linhaDeCorte = corte();
  const contratos = (await db.readSheet('Terceirizados')).filter((c) => c.ID_Projeto && c.Status !== 'Cancelado');
  // Uma linha por rodada (só quando o serviço está ligado): sem ela, "nenhuma solicitação nova" e "chave não lida" são indistinguíveis no log.
  const comData = contratos.filter((c) => V.criadaEm(c)).length;
  const novas = contratos.filter((c) => V.ehSolicitacaoNova(c, linhaDeCorte)).length;
  console.log(`[Vinculo Terc Auto] Modo ${m}: ${contratos.length} contratos, ${comData} com data de criação lida, ${novas} solicitação(ões) nova(s) desde ${linhaDeCorte}.`);
  const projetosComNova = [...new Set(contratos.filter((c) => V.ehSolicitacaoNova(c, linhaDeCorte)).map((c) => c.ID_Projeto))];
  if (!projetosComNova.length) return { modo: m, vinculados: 0, pendentes: 0 };
  const [planos, todosVinculos] = await Promise.all([db.readSheet('Planejamentos'), db.readSheet('Vinculo_Terceirizacao')]);
  let vinculados = 0; let pendentes = 0;
  for (const idProjeto of projetosComNova) {
    const plano = planoAprovadoMaisRecente(planos.filter((p) => p.ID_Projeto === idProjeto));
    const itens = V.itensDoPlanoComChave(plano, terceirizadosDoPlano(plano));
    const vinculos = V.comChaveAtual(todosVinculos.filter((v) => v.ID_Projeto === idProjeto), itens);
    const r = V.planejarAutomaticos({ contratos: contratos.filter((c) => c.ID_Projeto === idProjeto), itens, vinculos, temPlanoAprovado: !!plano, corte: linhaDeCorte });
    pendentes += r.pendentes.length;
    for (const { contrato, item } of r.vincular) {
      if (m === 'simular') { console.log(`[Vinculo Terc Auto] (simulação) vincularia o contrato ${contrato.ID} ao item "${item.nome}" (${item.chave}).`); vinculados++; continue; }
      const quando = agora.toISOString();
      const linha = {
        ID: uuidv4(), ID_Projeto: contrato.ID_Projeto, ID_Plano: item.idPlano, Item_Chave: item.chave, Item_Indice: String(item.indice), Item_Nome: item.nome,
        ID_Terceirizado: String(contrato.ID), ID_Tarefa_Fisica: item.idTarefaFisica, ID_Tarefa_Comercial: contrato.ID_Tarefa_ClickUp || '',
        Origem: 'automatico', Confirmado_Por: QUEM, Confirmado_Em: quando,
        Excecao_Justificativa: '', Excecao_Por: '', Excecao_Em: '',
        Situacao: V.SITUACAO_ATIVO, Desfeito_Por: '', Desfeito_Em: '', Motivo: '',
      };
      await db.insertRow('Vinculo_Terceirizacao', linha);
      // O índice único do banco recusa em silêncio se alguém vinculou o mesmo contrato ou item neste meio-tempo: só conta e audita o que entrou.
      const gravada = (await db.readSheet('Vinculo_Terceirizacao')).some((v) => v.ID === linha.ID);
      if (!gravada) { pendentes++; continue; }
      await registrarAuditoria({ tabela: 'Vinculo_Terceirizacao', acao: 'CRIACAO', idRegistro: linha.ID, nomeRegistro: linha.Item_Nome || linha.Item_Chave, dadosAntes: null, dadosDepois: linha, usuario: { id: null, nome: QUEM, email: null } });
      vinculados++;
    }
  }
  console.log(`[Vinculo Terc Auto] ${m === 'simular' ? 'Simulação' : 'Concluído'}: ${vinculados} ${m === 'simular' ? 'vinculariam' : 'vinculados'}, ${pendentes} para o Comercial (linha de corte ${linhaDeCorte}).`);
  return { modo: m, vinculados, pendentes };
}

module.exports = { vincularAutomaticamente, QUEM };
