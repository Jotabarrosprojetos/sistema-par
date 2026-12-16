/**
 * Botões "Aprovações" e "Financeiro" do topo do Par (Beto, 16/12/2026): o que está aberto e o que depende de quem está logado,
 * contado pelo ESTADO de cada plano, lista e autorização, e não pelos avisos (aviso que falhou ou foi limpo não esconde a pendência).
 * Regras PURAS, testadas em test/pendencias.test.js. Quem vê o quê segue as mesmas funções das telas de pagamentos e autorizações.
 */
const P = require('./pagamentos');
const A = require('./autorizacoes');
const { formatarMoeda } = require('./dinheiro');

const json = (txt, padrao) => { try { return txt ? JSON.parse(txt) : padrao; } catch { return padrao; } };
const ultimaData = (...ds) => ds.filter(Boolean).map(String).sort().pop() || '';
const br = (d) => { const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(d || ''); };
// Os mesmos status que a tela de Aprovação lista (com e sem acento). 'Pendente Replanejamento' é do fluxo antigo e a tela não o mostra.
const STATUS_PLANO_PENDENTE = ['Pendente Aprovação', 'Pendente Aprovacao'];

/** Aprovações: planos financeiros que aguardam a Diretoria (só a Diretoria cadastrada decide planejamento, regra de 01/12/2026). */
function aprovacoesDe(planos, eu) {
  if (eu.perfilCadastro !== 'Diretoria') return { mostrar: false, itens: [] };
  const itens = (planos || []).filter((p) => STATUS_PLANO_PENDENTE.includes(p.Status)).map((p) => ({
    tipo: 'plano', id: p.ID, titulo: p.Nome_Projeto || p.ID_Projeto || 'Planejamento',
    etapa: 'Aguarda aprovação da Diretoria',
    suaVez: true, desde: p.Atualizado_Em || p.Criado_Em || '', link: '/aprovacao',
  })).sort((a, b) => String(a.desde).localeCompare(String(b.desde)));
  return { mostrar: true, itens };
}

function itemDaLista(l, eu) {
  const status = P.statusLista(l);
  const meu = String(eu.id);
  const retrato = json(l.Aprovadores_IDs, null);
  const ids = Array.isArray(retrato) ? retrato.map(String) : [];
  const concluidos = json(l.Concluidos, []).map((x) => String(x && x.porId));
  let suaVez = false;
  let etapa = status;
  if (status === P.STATUS.CIENCIA) { suaVez = eu.daCiencia; etapa = 'Aguarda a ciência do Diretor Administrativo'; }
  else if (status === P.STATUS.AJUSTE) { suaVez = eu.encaminha && String(l.Criada_Por_ID) === meu; etapa = 'Devolvida para ajuste a quem criou'; }
  else if (status === P.STATUS.DECISAO) {
    const faltam = ids.filter((x) => !concluidos.includes(x)).length;
    suaVez = eu.aprova && ids.includes(meu) && !concluidos.includes(meu);
    etapa = `Aguarda a decisão dos diretores (falta${faltam === 1 ? '' : 'm'} ${faltam} de ${ids.length})`;
  } else if (status === P.STATUS.VALIDACAO) {
    suaVez = eu.daCiencia; // a rota /encaminhar e /devolver aceita qualquer diretor com a marca de encaminhar
    etapa = 'Aguarda a validação do Diretor Administrativo';
  }
  return {
    tipo: 'lista', id: l.ID, titulo: `Lista de pagamentos ${br(l.Periodo_De)} a ${br(l.Periodo_Ate)}`.trim(),
    etapa, suaVez: !!suaVez, desde: ultimaData(l.Criada_Em, l.Ciente_Em, l.Fechada_Em), link: `/pagamentos/${l.ID}`,
  };
}

function itemDaAutorizacao(a, eu) {
  const status = A.statusAutorizacao(a);
  const meu = String(eu.id);
  let suaVez = false;
  let etapa = status;
  if (status === A.STATUS.CIENCIA) { suaVez = eu.daCiencia; etapa = 'Aguarda a ciência do Diretor Administrativo'; }
  else if (status === A.STATUS.DECISAO) {
    // Mesma regra da rota POST /:id/decisao: aprovador do retrato, nem quem pediu nem quem deu a ciência.
    suaVez = eu.aprova && String(a.Solicitada_Por_ID) !== meu && String(a.Ciente_Por_ID) !== meu && json(a.Aprovadores_IDs, []).map(String).includes(meu);
    etapa = 'Aguarda a aprovação de um diretor';
  } else if (status === A.STATUS.VALIDACAO) {
    suaVez = eu.daCiencia && String(a.Ciente_Por_ID) === meu;
    etapa = `${a.Decisao === 'Reprovado' ? 'Reprovada' : 'Aprovada'}: aguarda a validação do Diretor Administrativo`;
  }
  return {
    tipo: 'excepcional', id: a.ID, titulo: `Excepcional ${A.numeroDoDocumento(a)} · ${a.Fornecedor || ''} · ${formatarMoeda((Number(a.Valor_Centavos) || 0) / 100)}`,
    etapa, suaVez: !!suaVez, desde: ultimaData(a.Solicitada_Em, a.Ciente_Em, a.Decidida_Em), link: `/autorizacoes/${a.ID}`,
  };
}

/**
 * Financeiro: listas e autorizações excepcionais em andamento que a pessoa pode ver, com a etapa e se é a vez dela.
 * `eu`: { id, perfilCadastro, perfilBanco, encaminha, aprova, daCiencia }.
 */
function financeiroDe(listas, autorizacoes, eu) {
  const mostrar = eu.perfilCadastro === 'Diretoria' || eu.perfilBanco === 'Financeiro' || !!eu.encaminha;
  if (!mostrar) return { mostrar: false, itens: [] };
  const ls = (listas || []).filter((l) => P.listaAberta(l)
    && P.listaVisivelPara(l, { aprovador: eu.aprova, encaminhador: eu.encaminha, idUsuario: eu.id, perfil: eu.perfilCadastro }));
  const as = (autorizacoes || []).filter((a) => A.emAndamento(a)
    && A.visivelPara(a, { perfil: eu.perfilBanco, encaminhador: eu.encaminha, idUsuario: eu.id }));
  const itens = [...ls.map((l) => itemDaLista(l, eu)), ...as.map((a) => itemDaAutorizacao(a, eu))]
    .sort((x, y) => (Number(y.suaVez) - Number(x.suaVez)) || String(x.desde).localeCompare(String(y.desde)));
  return { mostrar: true, itens };
}

module.exports = { aprovacoesDe, financeiroDe, itemDaLista, itemDaAutorizacao };
