/**
 * Aprovação de pagamentos da diretoria (Beto, 01/12/2026). Regras PURAS (sem banco), testadas em test/pagamentos.test.js.
 *
 * Fluxo decidido:
 *  - quem tem a permissão avulsa de encaminhar (Paulo; Roberta; Ricardo nas férias dela) monta a lista a partir das contas a pagar do OPP;
 *  - lista criada por quem é da Diretoria já nasce com a ciência dele; criada por outra pessoa, espera a ciência de um diretor com a permissão;
 *  - só depois da ciência a lista aparece para quem aprova (Beto e Cláudio): vêm os itens encaminhados e, à parte, os demais a pagar e os atrasados;
 *  - cada aprovador vota item a item (Aprovado ou Adiado). Na reunião o item só é Aprovado com o voto de TODOS os aprovadores ativos;
 *  - (o excepcional saiu da lista em 02/12/2026: agora é a autorização avulsa, em routes/autorizacoes.js, só fora de lista aberta);
 *  - o que não é aprovado fica "Adiado para a próxima reunião";
 *  - o documento final registra tudo e a lista fechada não muda mais.
 * Valores em CENTAVOS inteiros.
 */

const STATUS = { AJUSTE: 'Devolvida para ajuste', CIENCIA: 'Aguardando ciência', DECISAO: 'Aguardando decisão', VALIDACAO: 'Aguardando validação', ENCAMINHADA: 'Encaminhada ao Financeiro', CANCELADA: 'Cancelada' };

/** Flag de usuário gravada como texto ('true'/'false'/'Sim'): só "true" e "Sim" valem. */
function flagLigada(v) { return ['true', 'sim'].includes(String(v == null ? '' : v).trim().toLowerCase()); }

function ehDiretoria(user) { return !!user && (user.perfilCadastro || '') === 'Diretoria'; }

/** Pode montar e encaminhar a lista: tem a permissão avulsa (coluna do usuário) e é Financeiro, Comercial (o Ricardo nas férias da Roberta) ou Diretoria. */
function podeEncaminhar(usuarioDoBanco, userDoToken) {
  const perfil = (userDoToken && userDoToken.perfilCadastro) || '';
  return ['Financeiro', 'Diretoria', 'Comercial'].includes(perfil) && !!usuarioDoBanco && flagLigada(usuarioDoBanco.Pode_Encaminhar_Pagamentos) && String(usuarioDoBanco.Ativo).toLowerCase() !== 'false';
}

/** Aprova pagamentos: diretor ativo com a marca de aprovador. */
function ehAprovador(usuarioDoBanco, userDoToken) {
  return ehDiretoria(userDoToken) && !!usuarioDoBanco && flagLigada(usuarioDoBanco.Aprova_Pagamentos) && String(usuarioDoBanco.Ativo).toLowerCase() !== 'false';
}

/** Cargo/setor para exibir nas telas e mensagens no lugar do nome da pessoa (Beto, 10/12/2026). */
function cargoDoUsuario(u) {
  if (!u) return '';
  if (u.Perfil === 'Diretoria') return podeEncaminhar(u, { perfilCadastro: 'Diretoria' }) ? 'Diretor Administrativo' : 'Diretoria';
  return u.Perfil || '';
}

/** Quem dá a ciência: diretor com a permissão avulsa de encaminhar (hoje o Paulo). */
function podeDarCiencia(usuarioDoBanco, userDoToken) {
  return ehDiretoria(userDoToken) && podeEncaminhar(usuarioDoBanco, userDoToken);
}

/**
 * Itens da lista a partir das contas a pagar do OPP (já normalizadas por utils/reuniaoDiretoria.js).
 * `selecionados`: ids que o encaminhador marcou. Entram também, como "não encaminhados", o resto do período e o atrasado.
 * Itens ignorados (investimento) e já liquidados nem chegam aqui. Devolve { itens, naoEncontrados }.
 */
function montarItens(pagar, selecionados) {
  const sel = new Set((selecionados || []).map(String));
  const porId = new Map([...pagar.noPeriodo, ...pagar.atrasadas].map((t) => [String(t.id), t]));
  const naoEncontrados = [...sel].filter((id) => !porId.has(id));
  const itens = [...porId.values()].map((t) => ({
    idTitulo: String(t.id), fornecedor: t.parte, descricao: [t.descricao, t.observacao].filter(Boolean).join(' · '), vencimento: t.vencimento,
    valorCentavos: t.aberto, diasAtraso: t.diasAtraso || 0, encaminhado: sel.has(String(t.id)), categoria: t.categoria || '', centros: t.centros || [],
  })).sort((a, b) => Number(b.encaminhado) - Number(a.encaminhado) || a.vencimento.localeCompare(b.vencimento) || a.fornecedor.localeCompare(b.fornecedor));
  return { itens, naoEncontrados };
}

/** Último voto de cada aprovador (quem votou de novo troca o voto). */
function ultimosVotos(votos) {
  const por = new Map();
  for (const v of votos || []) por.set(String(v.porId), v);
  return [...por.values()];
}

/**
 * Situação de um item: 'Aprovado', 'Adiado' ou 'Pendente'.
 * - aprovação excepcional (um aprovador, fora da reunião) vale sozinha, mas não passa por cima de um "Adiado" do colega (ver a rota);
 * - um voto "Adiado" de qualquer aprovador adia o item;
 * - na reunião, Aprovado exige o voto Aprovado de TODOS os aprovadores ativos (`necessarios`).
 */
function situacaoItem(votos, necessarios, idsPermitidos) {
  // idsPermitidos: os aprovadores da lista (retrato tirado na ciência). Voto de quem não estava nele não conta.
  const permitidos = Array.isArray(idsPermitidos) ? new Set(idsPermitidos.map(String)) : null;
  const validos = (votos || []).filter((x) => !permitidos || permitidos.has(String(x.porId)));
  if (validos.some((x) => x.excepcional && x.decisao === 'Aprovado')) return 'Aprovado'; // uma vez excepcional, vale sempre (voto posterior não desfaz)
  const v = ultimosVotos(validos);
  if (v.some((x) => x.decisao === 'Adiado')) return 'Adiado';
  const aprovados = v.filter((x) => x.decisao === 'Aprovado').length;
  return necessarios > 0 && aprovados >= necessarios ? 'Aprovado' : 'Pendente';
}

/**
 * Status da lista (Beto, 02/12/2026):
 *  ciência (espera um diretor com a permissão de encaminhar) -> decisão (os aprovadores votam item a item e concluem)
 *  -> validação (os dois concluíram: quem deu a ciência decide) -> encaminhada ao Financeiro, OU devolvida para nova decisão com justificativa.
 * Cancelada sai do fluxo. Só pode haver UMA lista aberta por vez (aberta = nem encaminhada nem cancelada).
 */
/** Pedidos de ajuste do Paulo à Roberta (Beto, 08/12/2026): [{ por, porId, em, motivo, itens, reenviadoEm, reenviadoPor }]. O último sem `reenviadoEm` mantém a lista com quem criou. */
function ajustesDe(lista) { try { const a = JSON.parse(lista.Ajustes || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } }
function ajusteAberto(lista) { const a = ajustesDe(lista); const u = a[a.length - 1]; return !!u && !u.reenviadoEm; }

function statusLista(lista) {
  if (lista.Cancelada_Em) return STATUS.CANCELADA;
  if (lista.Encaminhada_Em) return STATUS.ENCAMINHADA;
  if (lista.Fechada_Em) return STATUS.VALIDACAO;
  if (lista.Ciente_Por) return STATUS.DECISAO;
  return ajusteAberto(lista) ? STATUS.AJUSTE : STATUS.CIENCIA;
}

const listaAberta = (lista) => ![STATUS.ENCAMINHADA, STATUS.CANCELADA].includes(statusLista(lista));

/**
 * Regra TEMPORÁRIA (Beto, 10/12/2026): até a primeira semana de fevereiro de 2027 a autorização excepcional pode ser solicitada com
 * qualquer lista aberta ou sem lista (a trava "só fora de lista aberta" fica suspensa). O objetivo é medir onde nasce a urgência e o
 * que a regra travaria; por isso cada pedido grava a categoria do motivo e o estado da lista no momento. Vale até AUTORIZACAO_LIVRE_ATE
 * (AAAA-MM-DD, padrão 2027-02-07); depois volta sozinha a regra de "só fora de lista aberta".
 */
function autorizacaoLiberadaComLista(lista, hojeISO, env = process.env) {
  if (!lista) return false;
  const ate = /^\d{4}-\d{2}-\d{2}$/.test(String(env.AUTORIZACAO_LIVRE_ATE || '')) ? env.AUTORIZACAO_LIVRE_ATE : '2027-02-07';
  return String(hojeISO || '') <= ate;
}

/**
 * Quem vê a lista: o encaminhador (Paulo, Roberta, quem tem a permissão) e quem a criou sempre; os aprovadores a partir da ciência (e, só para ler, na fase de ciência);
 * o Financeiro (quem vai pagar) só depois de encaminhada.
 */
function listaVisivelPara(lista, { aprovador, encaminhador, idUsuario, perfil }) {
  if (encaminhador || String(lista.Criada_Por_ID) === String(idUsuario)) return true;
  if (perfil === 'Financeiro' && statusLista(lista) === STATUS.ENCAMINHADA) return true;
  // Os aprovadores (Diretoria) também veem a lista que aguarda a ciência, só para ler (Beto, 10/12/2026): nada se decide nessa fase.
  return aprovador && (!!lista.Ciente_Por || statusLista(lista) === STATUS.CIENCIA);
}

/** Item com um voto Aprovado e um Adiado entre os aprovadores da lista. */
function divergente(votosUltimos) {
  return votosUltimos.some((v) => v.decisao === 'Aprovado') && votosUltimos.some((v) => v.decisao === 'Adiado');
}

/**
 * Marcas de um título que já passou por uma lista encaminhada (a mais recente vale):
 *  - REAPARECE_APROVADO: foi aprovado e encaminhado ao Financeiro e continua em aberto no OPP (baixa pendente? pagamento duplicado?);
 *  - ADIADO_ANTES: foi adiado, com os motivos de quem adiou.
 * `historico`: itens de listas já encaminhadas: { idTitulo, encaminhadaEm, periodo, situacaoFinal, adiadoPor: [{ por, motivo }] }.
 */
function avisosDosTitulos(idsTitulos, historico) {
  // O histórico acumula: o título leva todas as passagens por lista encaminhada, da mais antiga à mais nova.
  const porTitulo = new Map();
  for (const h of historico || []) {
    const k = String(h.idTitulo);
    if (!porTitulo.has(k)) porTitulo.set(k, []);
    porTitulo.get(k).push(h);
  }
  const dd = (iso) => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
  const out = {};
  for (const id of idsTitulos || []) {
    const hs = (porTitulo.get(String(id)) || []).filter((h) => h.situacaoFinal === 'Aprovado' || h.situacaoFinal === 'Adiado')
      .sort((a, b) => String(a.encaminhadaEm).localeCompare(String(b.encaminhadaEm)));
    if (!hs.length) continue;
    const trilha = hs.map((h) => {
      if (h.situacaoFinal === 'Aprovado') return `autorizado em ${dd(h.encaminhadaEm)}`;
      const quem = (h.adiadoPor || []).map((x) => `${x.por}${x.motivo ? ': ' + x.motivo : ''}`).join(' · ');
      return `adiado em ${dd(h.encaminhadaEm)}${quem ? ' (' + quem + ')' : ''}`;
    }).join(' → ');
    // Se algum dia foi autorizado e o título continua em aberto, vale a marca mais forte (exige confirmação).
    if (hs.some((h) => h.situacaoFinal === 'Aprovado')) {
      out[id] = { tipo: 'REAPARECE_APROVADO', texto: `JÁ AUTORIZADO e continua em aberto no OPP: a baixa ficou pendente? Confira antes de pagar de novo. Histórico: ${trilha}.` };
    } else {
      out[id] = { tipo: 'ADIADO_ANTES', texto: `Histórico: ${trilha}.` };
    }
  }
  return out;
}

const soma = (itens) => itens.reduce((s, i) => s + (Number(i.valorCentavos) || 0), 0);

/** Totais do documento final. */
function totais(itens) {
  const aprovados = itens.filter((i) => i.situacao === 'Aprovado');
  const adiados = itens.filter((i) => i.situacao === 'Adiado');
  const pendentes = itens.filter((i) => i.situacao === 'Pendente');
  return {
    aprovadoCentavos: soma(aprovados), adiadoCentavos: soma(adiados), pendenteCentavos: soma(pendentes),
    qtdAprovados: aprovados.length, qtdAdiados: adiados.length, qtdPendentes: pendentes.length,
    incluidosPelaDiretoria: aprovados.filter((i) => !i.encaminhado).length, retiradosPelaDiretoria: adiados.filter((i) => i.encaminhado).length,
    excepcionais: itens.filter((i) => i.excepcional).length,
    divergencias: itens.filter((i) => i.divergencia).length,
  };
}

module.exports = { cargoDoUsuario, STATUS, flagLigada, podeEncaminhar, ehAprovador, podeDarCiencia, montarItens, ultimosVotos, situacaoItem, statusLista, ajustesDe, ajusteAberto, listaAberta, autorizacaoLiberadaComLista, listaVisivelPara, divergente, avisosDosTitulos, totais };
