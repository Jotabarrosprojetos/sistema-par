// Testes da fase 1 de seguranca (24/11/2026). Sem banco, sem rede: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'segredo-so-de-teste';
const { authorize, PERFIS } = require('../src/middleware/auth');
const { cabecalhosSeguranca, criarOpcoesCors, criarLimiteLogin, usuarioDoTokenWs, perfilEfetivo } = require('../src/middleware/seguranca');

const resFalso = () => {
  const r = { codigo: null, corpo: null, headers: {} };
  r.status = (c) => { r.codigo = c; return r; };
  r.json = (b) => { r.corpo = b; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  return r;
};
const roda = (mw, user) => { const req = { user }; const res = resFalso(); let seguiu = false; mw(req, res, () => { seguiu = true; }); return { seguiu, res }; };

test('authorize: Diretoria sempre passa; Admin de TI e perfil fora da lista levam 403; sem usuario leva 401; vale o perfil cadastrado', () => {
  const mw = authorize(PERFIS.DIRETORIA);
  assert.equal(roda(mw, { perfil: 'Admin' }).res.codigo, 403);
  assert.equal(roda(mw, { perfil: 'Admin', perfilCadastro: 'Diretoria' }).seguiu, true);
  assert.equal(roda(mw, { perfil: 'Admin', perfilCadastro: 'Financeiro' }).res.codigo, 403);
  assert.equal(roda(authorize('Comercial'), { perfil: 'Admin', perfilCadastro: 'Diretoria' }).seguiu, true, 'a Diretoria passa em toda rota');
  assert.equal(roda(mw, { perfil: 'Diretoria' }).seguiu, true);
  assert.equal(roda(mw, { perfil: 'Comercial' }).res.codigo, 403);
  assert.equal(roda(mw, { perfil: 'PO' }).res.codigo, 403);
  assert.equal(roda(mw, undefined).res.codigo, 401);
});

test('authorize aceita lista achatada e varios argumentos', () => {
  const mw = authorize(PERFIS.LEITURA_FINANCEIRA, 'Leitura-Comercial');
  assert.equal(roda(mw, { perfil: 'Leitura-Comercial' }).seguiu, true);
  assert.equal(roda(mw, { perfil: 'Financeiro' }).seguiu, true);
  assert.equal(roda(mw, { perfil: 'Visualizador' }).res.codigo, 403);
});

test('gestao financeira nao inclui PO nem Comercial', () => {
  assert.equal(PERFIS.GESTAO_FINANCEIRA.includes('PO'), false);
  assert.equal(PERFIS.GESTAO_FINANCEIRA.includes('Comercial'), false);
});

test('limite de login: bloqueia na 10a falha, zera no acerto, libera depois da janela', () => {
  let t = 0;
  const lim = criarLimiteLogin({ max: 3, janelaMs: 1000, agora: () => t });
  const req = { ip: '1.1.1.1', body: { email: 'A@x.com' } };
  assert.equal(lim.bloqueado(req), false);
  lim.registrarFalha(req); lim.registrarFalha(req);
  assert.equal(lim.bloqueado(req), false);
  lim.registrarFalha(req);
  assert.equal(lim.bloqueado(req), true);
  // outro IP, mesmo e-mail: NAO e bloqueado (ninguem de fora trava a conta de automacao com tentativas erradas)
  assert.equal(lim.bloqueado({ ip: '2.2.2.2', body: { email: 'a@x.com' } }), false);
  // o IP que errou em muitas contas diferentes e bloqueado (3x o limite do par)
  const atacante = { ip: '9.9.9.9' };
  for (let i = 0; i < 9; i++) lim.registrarFalha({ ...atacante, body: { email: `u${i}@x.com` } });
  assert.equal(lim.bloqueado({ ...atacante, body: { email: 'novo@x.com' } }), true);
  // retaguarda: muitos IPs diferentes contra o mesmo e-mail (10x o limite do par) bloqueiam o e-mail
  for (let i = 0; i < 30; i++) lim.registrarFalha({ ip: `10.0.0.${i}`, body: { email: 'alvo@x.com' } });
  assert.equal(lim.bloqueado({ ip: '11.1.1.1', body: { email: 'alvo@x.com' } }), true);
  t = 2000;
  assert.equal(lim.bloqueado(req), false);
  lim.registrarFalha(req); lim.zerar(req);
  assert.equal(lim.bloqueado(req), false);
});

test('CORS: sem variavel fica aberto (e marcado como aberto); com variavel so aceita a lista', () => {
  assert.equal(criarOpcoesCors({}).aberto, true);
  const c = criarOpcoesCors({ CORS_ORIGINS: 'https://a.com, https://b.com' });
  assert.equal(c.aberto, false);
  const via = (origin) => { let r; c.opcoes.origin(origin, (e, ok) => { r = ok; }); return r; };
  assert.equal(via('https://a.com'), true);
  assert.equal(via('https://evil.com'), false);
  assert.equal(via(undefined), true);
});

test('cabecalhos de seguranca', () => {
  const res = resFalso(); let seguiu = false;
  cabecalhosSeguranca({}, res, () => { seguiu = true; });
  assert.equal(seguiu, true);
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(res.headers['X-Frame-Options'], 'SAMEORIGIN');
});

test('WebSocket: identidade so do token; userId/perfil na URL sao ignorados; token falso e rejeitado', () => {
  const tk = jwt.sign({ id: 'u1', perfil: 'PO' }, process.env.JWT_SECRET);
  assert.deepEqual(usuarioDoTokenWs(`/ws?token=${tk}&userId=admin&perfil=Admin`), { id: 'u1', perfil: 'PO' });
  assert.equal(usuarioDoTokenWs('/ws?userId=admin&perfil=Admin'), null);
  assert.equal(usuarioDoTokenWs(`/ws?token=${jwt.sign({ id: 'x', perfil: 'Admin' }, 'outro-segredo')}`), null);
});

test('perfil no login: o do cadastro, sem elevar ninguém a Admin', () => {
  for (const p of ['Admin', 'Financeiro', 'Diretoria', 'PO', 'Comercial', 'Coordenador', 'Visualizador', 'Leitura-Financeiro']) assert.equal(perfilEfetivo({ Email: 'a@x.com', Perfil: p }), p, p);
  assert.equal(perfilEfetivo({ Email: 'a@x.com' }), 'Visualizador');
});

test('ACESSO_TOTAL_EMAILS deixou de valer: só a Diretoria vê tudo (Beto, 01/12/2026)', () => {
  const env = { ACESSO_TOTAL_EMAILS: 'Ricardo@x.com, claudio@x.com ,paulo@x.com' };
  assert.equal(perfilEfetivo({ Email: 'ricardo@x.com', Perfil: 'Comercial' }, env), 'Comercial');
  assert.equal(perfilEfetivo({ Email: ' PAULO@x.com', Perfil: 'Diretoria' }, env), 'Diretoria');
  assert.equal(perfilEfetivo({ Email: 'outro@x.com', Perfil: 'PO' }, env), 'PO');
  assert.equal(perfilEfetivo({ Email: 'outro@x.com' }, env), 'Visualizador');
  assert.equal(perfilEfetivo({ Email: 'ricardo@x.com', Perfil: 'Comercial' }, {}), 'Comercial');
});

// ── Varredura estatica das rotas (sem carregar banco) ──
const dir = path.join(__dirname, '..', 'src', 'routes');
const ler = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const linha = (f, trecho) => ler(f).split('\n').find((l) => l.includes(trecho)) || '';

test('rotas perigosas do OPP exigem Admin', () => {
  for (const r of ["'/corrigir-medicoes'", "'/diagnostico-medicoes-1000x'", "'/corrigir-medicoes-1000x'", "'/fix-especificos'", "'/debug-categoria'", "'/debug-oc'"]) {
    const l = ler('opp.js').split(String.fromCharCode(10)).find((x) => x.includes('router.') && x.includes(r)) || '';
    assert.ok(l.includes("authorize('Admin')"), r);
  }
});

test('vinculos do OPP exigem gestao financeira', () => {
  for (const r of ["'/vincular-os'", "'/auto-vincular'", "'/aplicar-mapeamentos'", "'/vincular-cliente'", "'/auto-vincular-cliente'"]) {
    const l = ler('opp.js').split('\n').find((x) => x.includes(`router.post(${r}`)) || '';
    assert.match(l, /GESTAO_FINANCEIRA/, r);
  }
});

test('projetos: escrita exige perfil; exclusao so Diretoria', () => {
  const t = ler('projects.js');
  assert.match(t, /router\.post\('\/', authorize\(PERFIS\.ESCRITA\)/);
  assert.match(t, /router\.put\('\/:id', authorize\(PERFIS\.ESCRITA\)/);
  assert.match(t, /router\.delete\('\/:id', authorize\(PERFIS\.DIRETORIA\)/);
});

test('auditoria so Diretoria; usuarios sem Comercial', () => {
  assert.match(ler('auditoria.js'), /authorize\('Diretoria', 'Admin'\)/);
  const a = ler('auth.js');
  assert.equal(a.includes("'Diretoria', 'Comercial'"), false);
  assert.match(a, /GESTAO_USUARIOS = \['Admin', 'Diretoria'\]/);
  assert.equal(a.includes("|| 'Admin'"), false, 'perfil vazio nao pode virar Admin');
});

test('roteadores financeiros tem authorize no router', () => {
  for (const f of ['dashboard-financeiro.js', 'extrato.js', 'relatorios.js', 'relatorio-final.js', 'baseline-real.js', 'opportune.js', 'opp.js']) {
    // opp.js guarda a leitura com um desvio só para as rotas técnicas (que têm authorize próprio); os demais usam router.use(authorize(...)) direto
    assert.match(ler(f), f === 'opp.js' ? /const leituraOpp = authorize\(PERFIS\.LEITURA_FINANCEIRA, 'Leitura-Comercial'\);\s*router\.use\(\(req, res, next\) => \(ROTAS_TECNICAS_OPP\.includes\(req\.path\) \? next\(\) : leituraOpp\(req, res, next\)\)\);/ : /router\.use\(authorize\(/, f);
  }
});

test('rotas da conferencia e das mudancas de data exigem authorize (a conta de automacao e Leitura-Financeiro)', () => {
  for (const f of ['mudancas-de-data.js', 'conferencia-diaria.js']) {
    const t = ler(f);
    assert.match(t, /router\.use\(authMiddleware\)/, f);
    assert.match(t, /authorize\(/, f + ': sem authorize');
    assert.ok(t.includes('Leitura-Financeiro'), f + ': a conta de automacao precisa estar na lista');
  }
});

test('todo arquivo de rota, exceto auth e o webhook, usa authMiddleware', () => {
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js') && x !== 'auth.js')) {
    assert.match(ler(f), /authMiddleware/, f);
  }
});

test('aprovar e rejeitar planejamento: Comercial fora (decisao de 30/11), PO, Financeiro, Coordenador e Diretoria dentro', () => {
  const fs = require('fs');
  const path = require('path');
  const linhas = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'planejamento.js'), 'utf8').split('\n');
  for (const rota of ["'/:id/aprovar'", "'/:id/rejeitar'"]) {
    const l = linhas.find((x) => x.includes(`router.post(${rota}`));
    assert.ok(l, rota);
    assert.equal(l.includes("'Comercial'"), false, rota + ' nao deve incluir Comercial');
    for (const p of ['PO', 'Financeiro', 'Coordenador', 'Diretoria']) assert.ok(l.includes(`'${p}'`), `${rota} deve incluir ${p}`);
  }
});

test('limite de login (padrão): 30 falhas de IPs diferentes travam o e-mail, 29 não; a conta de outro e-mail segue livre', () => {
  const lim = criarLimiteLogin();
  for (let i = 0; i < 29; i++) lim.registrarFalha({ ip: `10.1.0.${i}`, body: { email: 'Par-conferencia@x.com' } });
  assert.equal(lim.bloqueado({ ip: '10.9.9.9', body: { email: 'par-conferencia@x.com' } }), false);
  lim.registrarFalha({ ip: '10.1.0.99', body: { email: 'par-conferencia@x.com' } });
  assert.equal(lim.bloqueado({ ip: '10.9.9.9', body: { email: 'par-conferencia@x.com' } }), true);
  assert.equal(lim.bloqueado({ ip: '10.9.9.9', body: { email: 'outra@x.com' } }), false);
});

test('rota de diagnóstico de rede exige login e não devolve o IP inteiro dos saltos', () => {
  const fs = require('fs'); const path = require('path');
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(srv, /app\.get\('\/api\/diagnostico-rede', require\('\.\/src\/middleware\/auth'\)\.authMiddleware/);
  assert.match(srv, /xffMascarado/);
});

test('trust proxy em 2 (Railway: cliente + borda): o req.ip é o cliente e entradas falsas à esquerda não valem', () => {
  const express = require('express');
  const app = express();
  app.set('trust proxy', 2);
  const fs = require('fs'); const path = require('path');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), /app\.set\('trust proxy', 2\)/);
  const ipDe = (xff, remoto) => {
    const req = { headers: { 'x-forwarded-for': xff }, socket: { remoteAddress: remoto }, app, get(n) { return this.headers[n.toLowerCase()]; } };
    return require('proxy-addr')(req, app.get('trust proxy fn'));
  };
  // cliente real 191.190.1.1, borda 46.151.194.129, hop interno 100.64.0.5
  assert.equal(ipDe('191.190.1.1, 46.151.194.129', '100.64.0.5'), '191.190.1.1');
  assert.equal(ipDe('191.190.1.1, 46.151.194.130', '100.64.0.5'), '191.190.1.1'); // a borda alterna e o IP não muda
  // cliente tenta se passar por outro IP incluindo uma entrada falsa no começo: continua valendo o IP real
  assert.equal(ipDe('9.9.9.9, 191.190.1.1, 46.151.194.129', '100.64.0.5'), '191.190.1.1');
});
