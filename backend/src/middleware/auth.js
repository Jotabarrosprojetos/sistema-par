const jwt = require('jsonwebtoken');

/**
 * Grupos de perfil usados pelas rotas (auditoria de 24/11/2026, fase 1 de seguranca).
 * Admin sempre passa em authorize(). A matriz por rota esta em
 * Memoria/transformacao-digital/2026-11-24-seguranca-fase1.md do cerebro do Beto
 * e precisa ser validada por ele antes de ir para producao.
 */
const PERFIS = {
  // Quem pode LER dados financeiros (mesma lista que ja vale em planejamento e medicoes)
  LEITURA_FINANCEIRA: ['PO', 'Comercial', 'Financeiro', 'Coordenador', 'Diretoria', 'Leitura-Financeiro'],
  // Quem pode GRAVAR dados de projeto (exclui Visualizador e perfis de leitura)
  ESCRITA: ['PO', 'Comercial', 'Financeiro', 'Coordenador', 'Diretoria'],
  // Quem pode mexer no vinculo com o OPP e disparar importacoes financeiras
  GESTAO_FINANCEIRA: ['Financeiro', 'Coordenador', 'Diretoria'],
  // Gestao de usuarios e trilha de auditoria
  DIRETORIA: ['Diretoria'],
};

/**
 * Middleware de autenticação JWT.
 * Verifica o token Bearer no header Authorization.
 */
function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token de autenticação não fornecido.' });
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
    }
    return res.status(401).json({ error: 'Token inválido.' });
  }
}

/**
 * Middleware de autorização por perfil. Admin sempre passa.
 * @param  {...string} perfis - perfis autorizados
 */
function authorize(...perfis) {
  const lista = perfis.flat();
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Não autenticado.' });
    }
    if (!lista.includes(req.user.perfil) && req.user.perfil !== 'Admin') {
      return res.status(403).json({ error: 'Acesso negado para este perfil.' });
    }
    next();
  };
}

module.exports = { authMiddleware, authorize, PERFIS };
