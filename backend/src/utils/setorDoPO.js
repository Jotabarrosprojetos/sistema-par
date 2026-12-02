/**
 * PO só vê os projetos do seu setor (decisão do Beto, 02/12/2026). O setor vem do e-mail do login
 * (arquitetura@, infraestrutura@, saneamento@). Só vale para o perfil CADASTRADO "PO"; os demais perfis não mudam.
 * PO com e-mail que não aponta para um setor não vê nenhum projeto (falha para o lado seguro).
 */
const { perfilCadastroDe } = require('./perfis');

const SETOR_POR_EMAIL = { arquitetura: 'arquitetura', infraestrutura: 'infraestrutura', saneamento: 'saneamento' };

function normaliza(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

/** null = sem restrição; '' = PO sem setor reconhecido (não vê nada); texto = setor normalizado do PO. */
function restricaoDeSetor(user) {
  if (perfilCadastroDe(user) !== 'PO') return null;
  const local = normaliza(String((user && user.email) || '').split('@')[0]);
  return SETOR_POR_EMAIL[local] || '';
}

function podeVerSetor(user, setor) {
  const r = restricaoDeSetor(user);
  if (r === null) return true;
  return r !== '' && normaliza(setor) === r;
}

function filtrarPorSetor(user, itens, getSetor) {
  if (restricaoDeSetor(user) === null) return itens;
  return itens.filter((i) => podeVerSetor(user, getSetor(i)));
}

/** Ids dos projetos que o usuário pode ver, ou null se vê todos. `projetos` = linhas de Projetos_Contratos. */
function idsProjetosVisiveis(user, projetos) {
  if (restricaoDeSetor(user) === null) return null;
  return new Set(projetos.filter((p) => podeVerSetor(user, p.Setor)).map((p) => p.ID_Projeto));
}

/** Responde 404 e devolve true se o projeto é de outro setor (PO). 404, e não 403, para não revelar que existe. */
function negarSeOutroSetor(req, res, setor) {
  if (podeVerSetor(req.user, setor)) return false;
  res.status(404).json({ error: 'Não encontrado.' });
  return true;
}

module.exports = { restricaoDeSetor, podeVerSetor, filtrarPorSetor, idsProjetosVisiveis, negarSeOutroSetor, normaliza };
