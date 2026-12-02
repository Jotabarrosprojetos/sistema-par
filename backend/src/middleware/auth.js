const jwt = require('jsonwebtoken');
const { perfilCadastroDe } = require('../utils/perfis');

/**
 * Grupos de perfil usados pelas rotas (auditoria de 24/11/2026, fase 1 de seguranca).
 * Admin sempre passa em authorize(). A matriz por rota esta em
 * Memoria/transformacao-digital/2026-11-24-seguranca-fase1.md do cerebro do Beto
 * e precisa ser validada por ele antes de ir para producao.
 */
const PERFIS = {
  // Ver dados de planejamento, medições e terceirizados. O PO só dos projetos do setor dele (fatia 3).
  LEITURA_FINANCEIRA: ['PO', 'Comercial', 'Financeiro', 'Coordenador', 'Diretoria', 'Leitura-Financeiro'],
  // Extrato e dashboard financeiro: PO fora (Beto, 01/12/2026). Baseline, relatórios e relatório final seguem abertos ao PO pela rota
  // porque o planejamento os usa; as TELAS gerenciais já estão fechadas ao PO e o filtro por setor vem na fatia 3.
  GERENCIAL: ['Comercial', 'Financeiro', 'Coordenador', 'Diretoria', 'Leitura-Financeiro'],
  // Gravar dados de projeto e sincronizar ClickUp: Financeiro fora (não edita projeto nem planejamento).
  ESCRITA: ['PO', 'Comercial', 'Coordenador', 'Diretoria'],
  // Sincronizar com o ClickUp é só atualizar dados: o Financeiro continua podendo (decisão da matriz: "igual").
  SINCRONIZAR: ['PO', 'Comercial', 'Financeiro', 'Coordenador', 'Diretoria'],
  // Gravar planejamento (criar, travar, baseline): quem planeja e a Diretoria; Coordenador fica até o escritório de projetos.
  ESCRITA_PLANEJAMENTO: ['PO', 'Coordenador', 'Diretoria'],
  // Terceirizados: o cadastro vem do ClickUp; o PO atualiza status e análise técnica, o Comercial cuida de contrato e valores.
  TERCEIRIZADOS_EDITA: ['PO', 'Comercial', 'Coordenador', 'Diretoria'],
  TERCEIRIZADOS_CRIA_EXCLUI: ['Comercial', 'Coordenador', 'Diretoria'],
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
    // Senha provisoria: so pode trocar a senha (e ver quem e). O resto fica trancado no servidor, nao so na tela.
    if (decoded.trocarSenha) {
      const rota = String(req.originalUrl || '').split('?')[0].replace(/\/+$/, '').toLowerCase();
      const liberada = (req.method === 'PUT' && rota === '/api/auth/me/senha') || (req.method === 'GET' && rota === '/api/auth/me');
      if (!liberada) return res.status(403).json({ error: 'Troque a senha provisória antes de continuar.', codigo: 'TROCAR_SENHA' });
    }
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
    }
    return res.status(401).json({ error: 'Token inválido.' });
  }
}

/**
 * Middleware de autorização por perfil CADASTRADO (Beto, 01/12/2026): a Diretoria passa em tudo ("a diretoria vê tudo");
 * o Admin de TI só passa onde está na lista; Financeiro e os demais, só onde estão na lista.
 * @param  {...string} perfis - perfis autorizados
 */
function authorize(...perfis) {
  const lista = perfis.flat();
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Não autenticado.' });
    }
    const perfil = perfilCadastroDe(req.user);
    if (perfil !== 'Diretoria' && !lista.includes(perfil)) {
      return res.status(403).json({ error: 'Acesso negado para este perfil.' });
    }
    next();
  };
}

module.exports = { authMiddleware, authorize, PERFIS };
