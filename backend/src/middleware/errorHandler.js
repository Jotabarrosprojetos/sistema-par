/**
 * Middleware global de tratamento de erros.
 */
function errorHandler(err, req, res, next) {
  console.error('[ERROR]', err.message, err.stack);

  const status = err.status || err.statusCode || 500;
  // Em producao, erro 5xx nao devolve o texto interno ao cliente.
  const message = (status >= 500 && process.env.NODE_ENV === 'production')
    ? 'Erro interno do servidor.'
    : (err.message || 'Erro interno do servidor.');

  res.status(status).json({
    error: message,
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack }),
  });
}

module.exports = errorHandler;
