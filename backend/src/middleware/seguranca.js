const jwt = require('jsonwebtoken');

/**
 * Cabecalhos de seguranca basicos (sem dependencia nova).
 * Nao define CSP de proposito: o frontend usa estilos e scripts inline e uma
 * politica sem teste quebraria as telas.
 */
function cabecalhosSeguranca(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Powered-By', '');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
}

/**
 * Origens permitidas pelo CORS, a partir de CORS_ORIGINS (separadas por virgula).
 * Sem a variavel, mantem o comportamento antigo (qualquer origem) e avisa no log,
 * para nao derrubar a producao no deploy. Definir CORS_ORIGINS fecha o acesso.
 */
function criarOpcoesCors(env = process.env) {
  const lista = (env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (lista.length === 0) {
    return { opcoes: { origin: (origin, cb) => cb(null, true), credentials: true }, aberto: true };
  }
  return {
    aberto: false,
    opcoes: {
      origin: (origin, cb) => {
        // sem Origin = mesma origem ou chamada de servidor (webhook, curl)
        if (!origin || lista.includes(origin)) return cb(null, true);
        return cb(null, false);
      },
      credentials: true,
    },
  };
}

/**
 * Limite de tentativas de login por IP e por e-mail, em memoria.
 * Padrao: 10 tentativas falhas em 15 minutos. Um login correto zera o contador.
 */
// Tres contadores de falha, para ninguem travar a conta de outra pessoa de fora (por ex. a conta de automacao Par-conferencia):
//  - par IP + e-mail: `max` falhas (10): o limite que protege uma conta, a partir de um mesmo lugar;
//  - IP sozinho: `maxIp` (3x): quem erra em muitas contas a partir do mesmo lugar;
//  - e-mail sozinho: `maxEmail` (3x, 30 falhas em 15 min desde 01/12/2026): nao depende do IP, entao vale mesmo se o IP visto pelo servidor mudar a cada requisicao ou houver varias instancias.
function criarLimiteLogin({ max = 10, maxIp = max * 3, maxEmail = max * 3, janelaMs = 15 * 60 * 1000, agora = () => Date.now() } = {}) {
  const falhas = new Map();
  const limpar = (chave) => {
    const reg = falhas.get(chave);
    if (reg && agora() - reg.inicio > janelaMs) falhas.delete(chave);
  };
  const chaves = (req) => {
    const ip = req.ip || req.socket?.remoteAddress || 'ip';
    const email = String(req.body?.email || '').toLowerCase().trim();
    const lista = [{ c: `ip:${ip}`, lim: maxIp }];
    if (email) lista.push({ c: `par:${ip}|${email}`, lim: max }, { c: `em:${email}`, lim: maxEmail });
    return lista;
  };
  return {
    bloqueado(req) {
      return chaves(req).some(({ c, lim }) => {
        limpar(c);
        return (falhas.get(c)?.n || 0) >= lim;
      });
    },
    registrarFalha(req) {
      chaves(req).forEach(({ c }) => {
        limpar(c);
        const reg = falhas.get(c) || { n: 0, inicio: agora() };
        reg.n += 1;
        falhas.set(c, reg);
      });
    },
    zerar(req) {
      // o acerto zera o par IP+e-mail; os contadores de IP e de e-mail seguem, para o acerto nao apagar o rastro de um ataque
      chaves(req).filter(({ c }) => c.startsWith('par:')).forEach(({ c }) => falhas.delete(c));
    },
  };
}

/**
 * Valida o token do WebSocket (query ?token=). Devolve o usuario do token ou null.
 * O userId e o perfil NUNCA vem da URL: vem so do token assinado.
 */
function usuarioDoTokenWs(url, segredo = process.env.JWT_SECRET) {
  try {
    const token = new URL(url, 'http://localhost').searchParams.get('token');
    if (!token) return null;
    const dec = jwt.verify(token, segredo);
    return { id: String(dec.id), perfil: dec.perfil };
  } catch {
    return null;
  }
}

/**
 * Perfil efetivo no login. Decisao do Beto em 24/11/2026: os perfis Admin, Financeiro e
 * Diretoria tem acesso total (todas as telas, funcoes e dados), entrando como Admin.
 * Alem disso, quem estiver em ACESSO_TOTAL_EMAILS (opcional, e-mails separados por virgula)
 * tambem entra como Admin, qualquer que seja o perfil. O perfil gravado no cadastro nao muda.
 * Sem perfil cadastrado, o padrao e Visualizador.
 */
const PERFIS_ACESSO_TOTAL = ['Admin', 'Financeiro', 'Diretoria'];

function perfilEfetivo(user, env = process.env) {
  if (PERFIS_ACESSO_TOTAL.includes(user.Perfil)) return 'Admin';
  const email = String(user.Email || user.Usuario || '').toLowerCase().trim();
  const total = (env.ACESSO_TOTAL_EMAILS || '').split(',').map((s) => s.toLowerCase().trim()).filter(Boolean);
  if (email && total.includes(email)) return 'Admin';
  return user.Perfil || 'Visualizador';
}

module.exports = { PERFIS_ACESSO_TOTAL, perfilEfetivo, cabecalhosSeguranca, criarOpcoesCors, criarLimiteLogin, usuarioDoTokenWs };
