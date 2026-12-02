/**
 * Trava de execução em memória: pedidos com a mesma chave rodam um de cada vez, na ordem de chegada.
 * Serve onde o banco não tem atualização condicional (linha regravada inteira): dois diretores decidindo juntos,
 * duas criações do mesmo título, lista e autorização abertas ao mesmo tempo.
 * LIMITE: vale para UMA instância do servidor (hoje o Railway roda uma). Com duas instâncias, ou num deploy no meio de um pedido,
 * a garantia se perde; a saída definitiva seria uma trava no banco.
 *
 * A vez só termina quando o handler RESPONDE (res.end), não quando o cliente desiste: o handler continua gravando mesmo sem ninguém
 * esperando, e liberar antes deixaria o pedido seguinte correr junto. Pedido que desistiu ainda na fila não roda.
 */
const filas = new Map();
const LIMITE_DA_VEZ_MS = 120000; // nenhuma vez passa de 2 minutos DEPOIS de começar a rodar

/** Middleware: `serializar((req) => chave)`. */
function serializar(chaveDe) {
  return (req, res, next) => {
    const chave = String(chaveDe(req));
    const anterior = filas.get(chave) || Promise.resolve();
    let liberar;
    const minha = new Promise((ok) => { liberar = ok; });
    const fim = anterior.then(() => minha);
    filas.set(chave, fim);
    fim.then(() => { if (filas.get(chave) === fim) filas.delete(chave); });
    let liberada = false;
    const solta = () => { if (!liberada) { liberada = true; liberar(); } };
    anterior.then(() => {
      // quem desistiu esperando na fila não roda: ninguém vai ver a resposta e o usuário já pode ter pedido de novo
      if (req.socket && req.socket.destroyed) return solta();
      const t = setTimeout(solta, LIMITE_DA_VEZ_MS); if (t.unref) t.unref();
      const fimOriginal = res.end;
      res.end = function (...args) { clearTimeout(t); solta(); return fimOriginal.apply(this, args); };
      next();
    });
  };
}

module.exports = { serializar };
