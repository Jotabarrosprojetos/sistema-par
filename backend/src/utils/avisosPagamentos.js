/**
 * Para quem vai cada aviso da lista de pagamentos e da autorização excepcional (Beto, 14/12/2026): só para quem tem de agir,
 * e não para a Diretoria inteira. Funções puras sobre a tabela USER.
 */
const P = require('./pagamentos');

const ativo = (u) => !!u && String(u.Ativo).toLowerCase() !== 'false';
const ids = (lista) => [...new Set((lista || []).map((u) => String(u && u.ID !== undefined ? u.ID : u)).filter(Boolean))];

/** Quem dá a ciência e valida: diretor ativo com a marca de encaminhar pagamentos (hoje o Diretor Administrativo). */
function quemDaCiencia(usuarios) {
  return ids((usuarios || []).filter((u) => u.Perfil === 'Diretoria' && ativo(u) && P.flagLigada(u.Pode_Encaminhar_Pagamentos)));
}

/** Aprovadores ativos (diretor com a marca de aprovador), menos os ids de `exceto`. */
function aprovadores(usuarios, exceto = []) {
  const fora = new Set(ids(exceto));
  return ids((usuarios || []).filter((u) => u.Perfil === 'Diretoria' && ativo(u) && P.flagLigada(u.Aprova_Pagamentos))).filter((id) => !fora.has(id));
}

/** Cargo de quem agiu, para a mensagem (nunca o nome). */
function cargoDe(usuarios, id) {
  return P.cargoDoUsuario((usuarios || []).find((u) => String(u.ID) === String(id))) || 'Diretor';
}

module.exports = { quemDaCiencia, aprovadores, cargoDe, ids };
