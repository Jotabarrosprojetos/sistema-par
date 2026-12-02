/**
 * Cadastro de usuários em lote com primeiro acesso (pedido do Beto, 01/12/2026).
 *
 * A planilha leva nome, e-mail, perfil e setor. NÃO leva senha: o servidor gera uma senha provisória aleatória para cada
 * pessoa, grava só o hash e marca "trocar a senha no primeiro acesso". A senha provisória aparece uma única vez, na
 * resposta da importação, para quem importou distribuir; nunca vai para log, auditoria nem cérebro.
 * Funções puras: quem grava no banco é a rota (routes/auth.js).
 */
const crypto = require('crypto');

const PERFIS_VALIDOS = ['Admin', 'PO', 'Coordenador', 'Comercial', 'Financeiro', 'Diretoria', 'Visualizador', 'Leitura-Financeiro', 'Leitura-Comercial'];
const MAX_LINHAS = 25; // bcrypt de custo 12 leva ~0,4 s por pessoa e a resposta (com as senhas) precisa voltar antes do limite de 30 s da tela
const SENHA_PROVISORIA_TAMANHO = 12;

// Sem 0/O, 1/l/I: a senha é lida de uma tabela e digitada à mão.
const MAIUSCULAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const MINUSCULAS = 'abcdefghijkmnopqrstuvwxyz';
const DIGITOS = '23456789';
const ESPECIAIS = '@#$%&*+=?';

function sorteia(alfabeto) { return alfabeto[crypto.randomInt(alfabeto.length)]; }

/** Senha provisória: 12 caracteres, com maiúscula, minúscula, dígito e símbolo, embaralhados com o gerador seguro do Node. */
function gerarSenhaProvisoria() {
  const todos = MAIUSCULAS + MINUSCULAS + DIGITOS + ESPECIAIS;
  const chars = [sorteia(MAIUSCULAS), sorteia(MINUSCULAS), sorteia(DIGITOS), sorteia(ESPECIAIS)];
  while (chars.length < SENHA_PROVISORIA_TAMANHO) chars.push(sorteia(todos));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  // Nunca começa por símbolo: a senha vai numa planilha (CSV) e o Excel trata "=", "+" e "@" no início como fórmula.
  if (ESPECIAIS.includes(chars[0])) {
    const k = chars.findIndex((c) => !ESPECIAIS.includes(c));
    [chars[0], chars[k]] = [chars[k], chars[0]];
  }
  return chars.join('');
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** "diretoria", "DIRETORIA " e "leitura-financeiro" viram o nome oficial do perfil; o que não existir volta como veio. */
function normalizarPerfil(texto) {
  const t = String(texto == null ? '' : texto).trim();
  const achado = PERFIS_VALIDOS.find((p) => p.toLowerCase() === t.toLowerCase());
  return achado || t;
}

/**
 * Decide o que fazer com cada linha, sem gravar nada.
 * @param linhas      [{ nome, email, perfil, setor? }]
 * @param existentes  usuários já cadastrados (registros de USER)
 * @param quem        usuário que importa ({ id, perfil } do token)
 * @param opcoes      { redefinirExistentes }
 * @returns [{ indice, nome, email, perfil, setor, acao: 'criar'|'redefinir'|'pular'|'erro', motivo, idExistente? }]
 */
function planejarImportacao(linhas, existentes, quem, opcoes = {}) {
  const redefinir = opcoes.redefinirExistentes === true;
  const porEmail = new Map();
  for (const u of existentes || []) porEmail.set(String(u.Email || '').toLowerCase().trim(), u);
  const vistos = new Set();
  // Perfil CADASTRADO de quem importa (Financeiro e Diretoria entram como Admin no token): a Diretoria cria Admin (ex.: o login de TI),
  // mas só o Admin de TI altera a conta de um Admin que já existe.
  const podeCriarAdmin = !!quem && ['Admin', 'Diretoria'].includes(quem.perfilCadastro);
  const souAdminDeTI = !!quem && quem.perfilCadastro === 'Admin';
  const souDiretoria = !!quem && quem.perfilCadastro === 'Diretoria';

  return (linhas || []).map((l, i) => {
    const nome = String((l && l.nome) || '').trim();
    const email = String((l && l.email) || '').trim().toLowerCase();
    const perfil = normalizarPerfil(l && l.perfil);
    const setor = String((l && l.setor) || '').trim();
    const base = { indice: i + 1, nome, email, perfil, setor };
    const erro = (motivo) => ({ ...base, acao: 'erro', motivo });

    if (!nome) return erro('Nome em branco.');
    if (nome.length > 120) return erro('Nome com mais de 120 caracteres.');
    if (!email || email.length > 254 || !EMAIL_RE.test(email)) return erro('E-mail inválido.');
    if (vistos.has(email)) return erro('E-mail repetido na planilha.');
    vistos.add(email);
    if (!PERFIS_VALIDOS.includes(perfil)) return erro(`Perfil inválido: "${perfil}".`);
    if (perfil === 'Admin' && !podeCriarAdmin) return erro('Só a Diretoria ou um Admin de TI cria ou dá o perfil Admin.');
    if (perfil === 'Diretoria' && !souDiretoria) return erro('Só a Diretoria cria ou dá o perfil Diretoria.');

    const existente = porEmail.get(email);
    if (!existente) return { ...base, acao: 'criar' };
    if (String(existente.ID) === String(quem && quem.id)) return { ...base, acao: 'pular', motivo: 'É o seu próprio usuário: troque a senha em "alterar senha".' };
    if (existente.Perfil === 'Diretoria' && !souDiretoria) return erro('Só a Diretoria altera a conta de um diretor.');
    if (existente.Perfil === 'Admin' && !souAdminDeTI) return erro('Só um Admin de TI altera a conta de um Admin.');
    if (!redefinir) return { ...base, acao: 'pular', motivo: 'Já cadastrado (marque "redefinir" para trocar a senha e o perfil).', idExistente: existente.ID };
    const inativo = String(existente.Ativo).toLowerCase() === 'false';
    return { ...base, acao: 'redefinir', idExistente: existente.ID, ...(inativo ? { motivo: 'Estava INATIVO: será reativado e poderá entrar de novo.' } : {}) };
  });
}

module.exports = { PERFIS_VALIDOS, MAX_LINHAS, SENHA_PROVISORIA_TAMANHO, gerarSenhaProvisoria, normalizarPerfil, planejarImportacao };
