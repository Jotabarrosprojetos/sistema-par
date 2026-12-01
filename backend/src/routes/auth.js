const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const db = process.env.USE_POSTGRES === 'true' ? require('../services/postgresService') : require('../services/googleSheetsService');

const router = express.Router();
const { criarLimiteLogin, perfilEfetivo } = require('../middleware/seguranca');
const limiteLogin = criarLimiteLogin();
const GESTAO_USUARIOS = ['Admin', 'Diretoria']; // Comercial removido em 24/11/2026 (auditoria)
const SENHA_MINIMA = 8;
const { MAX_LINHAS, gerarSenhaProvisoria, planejarImportacao } = require('../utils/usuariosEmLote');
const { registrarAuditoria } = require('../middleware/audit');
const { perfilCadastroDe } = require('../utils/perfis');

// POST /api/auth/login
router.post('/login', async (req, res, next) => {
  try {
    const { email, senha } = req.body;

    if (!email || !senha) {
      return res.status(400).json({ error: 'E-mail e senha são obrigatórios.' });
    }
    if (limiteLogin.bloqueado(req)) {
      return res.status(429).json({ error: 'Muitas tentativas. Aguarde 15 minutos e tente de novo.' });
    }

    // Busca tanto na coluna 'Email' (novo padrão) quanto 'Usuario' (tabela antiga do usuário)
    const user = await db.findOne('USER', (u) => {
      const emailDigitado = email.toLowerCase().trim();
      const dbEmail = u.Email ? u.Email.toLowerCase().trim() : null;
      const dbUsuario = u.Usuario ? u.Usuario.toLowerCase().trim() : null;
      return dbEmail === emailDigitado || dbUsuario === emailDigitado;
    });

    if (!user) {
      limiteLogin.registrarFalha(req);
      return res.status(401).json({ error: 'Credenciais inválidas.' });
    }

    // Se 'Ativo' existir, checa. Converte para string para suportar boolean (PostgreSQL) e string (Sheets)
    if (user.Ativo !== undefined && user.Ativo !== null && user.Ativo !== '') {
      const ativoStr = String(user.Ativo).toLowerCase();
      if (ativoStr !== 'true' && ativoStr !== '1') {
        return res.status(403).json({ error: 'Usuário inativo. Contate o administrador.' });
      }
    }

    // Verifica a senha. Se houver Senha (texto puro no legado), compara direto. Se houver Senha_Hash, usa bcrypt.
    let senhaValida = false;
    if (user.Senha_Hash) {
      senhaValida = await bcrypt.compare(senha, user.Senha_Hash);
    } else if (user.Senha) {
      senhaValida = (senha === user.Senha); // Legado em texto puro
    }

    if (!senhaValida) {
      limiteLogin.registrarFalha(req);
      return res.status(401).json({ error: 'Credenciais inválidas.' });
    }
    limiteLogin.zerar(req);

    // Atualiza último login (tenta salvar a data, se a coluna não existir, o sheet service ignora)
    try {
      await db.updateRowById('USER', 'ID', user.ID, { ...user, Ultimo_Login: new Date().toISOString() });
    } catch(e) {} // ignora erro em legacy

    const token = jwt.sign(
      { 
        id: user.ID || user.Usuario, 
        nome: user.Nome || user.Usuario, 
        email: user.Email || user.Usuario, 
        perfil: perfilEfetivo(user), 
        perfilCadastro: user.Perfil || 'Visualizador', // o efetivo pode ser Admin por acesso total; so o cadastrado diz quem e Diretoria
        empresa: user.Empresa || 'Jota Barros Projetos' 
      },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
    );

    res.json({
      token,
      user: { 
        id: user.ID || user.Usuario, 
        nome: user.Nome || user.Usuario, 
        email: user.Email || user.Usuario, 
        perfil: perfilEfetivo(user), 
        perfilCadastro: user.Perfil || 'Visualizador',
        empresa: user.Empresa || 'Jota Barros Projetos',
        deveTrocarSenha: String(user.Deve_Trocar_Senha).toLowerCase() === 'true',
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/setup — cria o primeiro usuário admin (só funciona se não houver nenhum)
router.post('/setup', async (req, res, next) => {
  try {
    // Desligado por padrao (auditoria 24/11/2026). Ligar so em banco novo: ALLOW_SETUP=true.
    if (process.env.ALLOW_SETUP !== 'true') {
      return res.status(404).json({ error: 'Não encontrado.' });
    }
    const { nome, email, senha, empresa } = req.body;

    if (!nome || !email || !senha) {
      return res.status(400).json({ error: 'Nome, e-mail e senha são obrigatórios.' });
    }

    const users = await db.readSheet('USER');
    if (users.length > 0) {
      return res.status(403).json({ error: 'Sistema já configurado. Contate o administrador.' });
    }

    const senhaHash = await bcrypt.hash(senha, 12);
    const user = {
      ID: uuidv4(),
      Nome: nome,
      Email: email.toLowerCase().trim(),
      Senha_Hash: senhaHash,
      Perfil: 'Admin',
      Empresa: empresa || 'Jota Barros Projetos',
      Ativo: 'true',
      Criado_Em: new Date().toISOString(),
      Ultimo_Login: '',
    };

    await db.insertRow('USER', user);

    res.status(201).json({ message: 'Usuário administrador criado com sucesso.' });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/me — retorna dados do usuário atual
router.get('/me', require('../middleware/auth').authMiddleware, (req, res) => {
  res.json({ user: req.user });
});

// PUT /api/auth/me/senha — usuário troca a própria senha
router.put('/me/senha', require('../middleware/auth').authMiddleware, async (req, res, next) => {
  try {
    const { senhaAtual, novaSenha } = req.body;
    if (!senhaAtual || !novaSenha) return res.status(400).json({ error: 'Senha atual e nova senha são obrigatórias.' });
    if (novaSenha.length < SENHA_MINIMA) return res.status(400).json({ error: `A nova senha deve ter no mínimo ${SENHA_MINIMA} caracteres.` });

    const user = await db.findOne('USER', u => u.ID === req.user.id);
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });

    let senhaValida = false;
    if (user.Senha_Hash) senhaValida = await bcrypt.compare(senhaAtual, user.Senha_Hash);
    else if (user.Senha) senhaValida = senhaAtual === user.Senha;
    // 400, não 401: usuário já está autenticado, isso é validação de formulário —
    // 401 aciona o interceptor global do axios (api.js) que força logout na hora,
    // escondendo a mensagem "senha atual incorreta" do usuário.
    if (!senhaValida) return res.status(400).json({ error: 'Senha atual incorreta.' });

    const novoHash = await bcrypt.hash(novaSenha, 12);
    // Deve_Trocar_Senha: 'false' — qualquer troca de senha bem-sucedida (voluntária
    // ou a obrigatória de primeiro acesso) encerra a obrigação de trocar.
    await db.updateRowById('USER', 'ID', user.ID, { ...user, Senha_Hash: novoHash, Deve_Trocar_Senha: 'false' });
    res.json({ message: 'Senha alterada com sucesso.' });
  } catch (err) { next(err); }
});

// GET /api/auth/usuarios — lista todos os usuários (só Admin)
router.get('/usuarios', require('../middleware/auth').authMiddleware, async (req, res, next) => {
  try {
    if (!GESTAO_USUARIOS.includes(req.user.perfil)) return res.status(403).json({ error: 'Sem permissão.' });
    const users = await db.readSheet('USER');
    res.json(users.map(u => ({ id: u.ID, nome: u.Nome, email: u.Email, perfil: u.Perfil, ativo: u.Ativo, criado_em: u.Criado_Em, ultimo_login: u.Ultimo_Login })));
  } catch (err) { next(err); }
});

// POST /api/auth/usuarios — Admin cria novo usuário
router.post('/usuarios', require('../middleware/auth').authMiddleware, async (req, res, next) => {
  try {
    if (!GESTAO_USUARIOS.includes(req.user.perfil)) return res.status(403).json({ error: 'Sem permissão.' });
    const { nome, email, senha, perfil } = req.body;
    if (!nome || !email || !senha || !perfil) return res.status(400).json({ error: 'Nome, e-mail, senha e perfil são obrigatórios.' });
    if (String(senha).length < SENHA_MINIMA) return res.status(400).json({ error: `A senha deve ter no mínimo ${SENHA_MINIMA} caracteres.` });

    const existe = await db.findOne('USER', u => (u.Email || '').toLowerCase() === email.toLowerCase().trim());
    if (existe) return res.status(400).json({ error: 'E-mail já cadastrado.' });

    const PERFIS = ['Admin', 'PO', 'Coordenador', 'Comercial', 'Financeiro', 'Diretoria', 'Visualizador', 'Leitura-Financeiro', 'Leitura-Comercial'];
    if (!PERFIS.includes(perfil)) return res.status(400).json({ error: 'Perfil inválido.' });
    // OS 3, condicao (e): Admin so e criado por Admin.
    if (perfil === 'Admin' && req.user.perfil !== 'Admin') return res.status(403).json({ error: 'Só um Admin pode criar outro Admin.' });

    const senhaHash = await bcrypt.hash(senha, 12);
    // Deve_Trocar_Senha: 'true' — a senha foi escolhida pelo admin, não pela pessoa,
    // então ela é obrigada a trocar no primeiro login (ver PUT /me/senha abaixo).
    const user = { ID: uuidv4(), Nome: nome, Email: email.toLowerCase().trim(), Senha_Hash: senhaHash, Perfil: perfil, Empresa: 'Jota Barros Projetos', Ativo: 'true', Criado_Em: new Date().toISOString(), Ultimo_Login: '', Deve_Trocar_Senha: 'true' };
    await db.insertRow('USER', user);
    res.status(201).json({ message: 'Usuário criado com sucesso.', id: user.ID });
  } catch (err) { next(err); }
});

// POST /api/auth/usuarios/importar — cadastro em lote com primeiro acesso (pedido do Beto, 01/12/2026)
// A planilha traz nome, e-mail, perfil e setor, NUNCA senha. O servidor gera uma senha provisória aleatória por pessoa,
// grava só o hash e exige a troca no primeiro login. A senha provisória só existe na resposta desta chamada (uma vez);
// não vai para log nem para a auditoria. Por padrão só SIMULA: grava apenas com `simular: false`.
router.post('/usuarios/importar', require('../middleware/auth').authMiddleware, async (req, res, next) => {
  try {
    // Perfil CADASTRADO (Financeiro entra como Admin no token e não gere usuários): só Diretoria e Admin de TI.
    // Sem `perfilCadastro` no token (sessão aberta antes da fase 1 de perfis) o perfil do token é "Admin" até para o Financeiro: não vale.
    if (!req.user.perfilCadastro) return res.status(403).json({ error: 'Sessão antiga: saia do Par e entre de novo para usar o cadastro em lote.', codigo: 'SESSAO_SEM_PERFIL_CADASTRADO' });
    if (!['Diretoria', 'Admin'].includes(perfilCadastroDe(req.user))) return res.status(403).json({ error: 'Só a Diretoria e o Admin de TI cadastram usuários em lote.' });
    const linhas = req.body && req.body.linhas;
    if (!Array.isArray(linhas) || linhas.length === 0) return res.status(400).json({ error: 'Envie as linhas da planilha (nome, e-mail, perfil e setor).' });
    if (linhas.length > MAX_LINHAS) return res.status(400).json({ error: `No máximo ${MAX_LINHAS} usuários por importação.` });
    const simular = !(req.body && req.body.simular === false);
    const existentes = await db.readSheet('USER');
    const plano = planejarImportacao(linhas, existentes, req.user, { redefinirExistentes: req.body && req.body.redefinirExistentes === true });
    const contar = (itens) => ({ criar: itens.filter((i) => i.acao === 'criar').length, redefinir: itens.filter((i) => i.acao === 'redefinir').length, pular: itens.filter((i) => i.acao === 'pular').length, erro: itens.filter((i) => i.acao === 'erro').length });
    res.set('Cache-Control', 'no-store');
    if (simular) return res.json({ simulacao: true, resumo: contar(plano), itens: plano });

    const itens = [];
    for (const item of plano) {
      if (item.acao !== 'criar' && item.acao !== 'redefinir') { itens.push(item); continue; }
      try {
        const senhaProvisoria = gerarSenhaProvisoria();
        const senhaHash = await bcrypt.hash(senhaProvisoria, 12);
        if (item.acao === 'criar') {
          await db.insertRow('USER', { ID: uuidv4(), Nome: item.nome, Email: item.email, Senha_Hash: senhaHash, Perfil: item.perfil, Empresa: 'Jota Barros Projetos', Ativo: 'true', Criado_Em: new Date().toISOString(), Ultimo_Login: '', Deve_Trocar_Senha: 'true' });
        } else {
          const atual = existentes.find((u) => String(u.ID) === String(item.idExistente));
          await db.updateRowById('USER', 'ID', item.idExistente, { ...atual, Nome: item.nome, Perfil: item.perfil, Senha_Hash: senhaHash, Ativo: 'true', Deve_Trocar_Senha: 'true' });
        }
        itens.push({ ...item, senhaProvisoria });
      } catch (e) {
        itens.push({ ...item, acao: 'erro', motivo: 'Falha ao gravar este usuário; nada foi alterado para ele.' });
      }
    }
    const resumo = contar(itens);
    // Auditoria SEM senha: só quem, qual perfil e o que aconteceu.
    registrarAuditoria({
      tabela: 'USER', acao: 'IMPORTACAO_USUARIOS', idRegistro: null,
      nomeRegistro: `${resumo.criar} criado(s), ${resumo.redefinir} redefinido(s), ${resumo.pular} pulado(s), ${resumo.erro} com erro`,
      dadosDepois: itens.map((i) => ({ email: i.email, perfil: i.perfil, acao: i.acao })), usuario: req.user,
    });
    res.status(201).json({ simulacao: false, resumo, itens });
  } catch (err) { next(err); }
});

// PUT /api/auth/usuarios/:id — Admin atualiza usuário
router.put('/usuarios/:id', require('../middleware/auth').authMiddleware, async (req, res, next) => {
  try {
    if (!GESTAO_USUARIOS.includes(req.user.perfil)) return res.status(403).json({ error: 'Sem permissão.' });
    const user = await db.findOne('USER', u => u.ID === req.params.id);
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
    const { nome, perfil, ativo, senha } = req.body;
    // OS 3, condicao (e): so Admin promove alguem a Admin ou mexe na conta de um Admin.
    if (req.user.perfil !== 'Admin' && (user.Perfil === 'Admin' || perfil === 'Admin')) {
      return res.status(403).json({ error: 'Só um Admin pode alterar contas de Admin ou dar perfil Admin.' });
    }
    const updated = { ...user, Nome: nome || user.Nome, Perfil: perfil || user.Perfil, Ativo: ativo !== undefined ? String(ativo) : user.Ativo };
    if (senha) updated.Senha_Hash = await bcrypt.hash(senha, 12);
    await db.updateRowById('USER', 'ID', req.params.id, updated);
    res.json({ message: 'Usuário atualizado.' });
  } catch (err) { next(err); }
});

// DELETE /api/auth/usuarios/:id — Admin exclui usuário permanentemente
router.delete('/usuarios/:id', require('../middleware/auth').authMiddleware, async (req, res, next) => {
  try {
    if (!GESTAO_USUARIOS.includes(req.user.perfil)) return res.status(403).json({ error: 'Sem permissão.' });
    if (req.user.id === req.params.id) return res.status(400).json({ error: 'Não é possível excluir o próprio usuário.' });
    const user = await db.findOne('USER', u => u.ID === req.params.id);
    if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
    if (user.Perfil === 'Admin' && req.user.perfil !== 'Admin') return res.status(403).json({ error: 'Só um Admin pode excluir um Admin.' });
    await db.deleteRowById('USER', 'ID', req.params.id);
    res.json({ message: 'Usuário excluído com sucesso.' });
  } catch (err) { next(err); }
});

module.exports = router;
