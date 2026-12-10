/**
 * Autorização de pagamento avulsa (excepcional), Beto, 02/12/2026. Regras PURAS, testadas em test/autorizacoes-rotas.test.js.
 * Mesmo caminho da lista, para UM pagamento, e só quando não há lista aberta:
 *   Roberta ou Paulo solicita -> Paulo dá a ciência -> Beto OU Cláudio aprova ou reprova (um basta) -> volta ao Paulo, que
 *   encaminha ao Financeiro, devolve com justificativa (pedido de reavaliação) ou encerra (se reprovada).
 */
const { createHash, createHmac } = require('crypto');

const STATUS = {
  CIENCIA: 'Aguardando ciência', DECISAO: 'Aguardando aprovação', VALIDACAO: 'Aguardando validação',
  ENCAMINHADA: 'Encaminhada ao Financeiro', ENCERRADA: 'Encerrada (reprovada)', CANCELADA: 'Cancelada',
};

function statusAutorizacao(a) {
  if (a.Cancelada_Em) return STATUS.CANCELADA;
  if (a.Encaminhada_Em) return STATUS.ENCAMINHADA;
  if (a.Encerrada_Em) return STATUS.ENCERRADA;
  if (!a.Ciente_Por) return STATUS.CIENCIA;
  if (!a.Decisao) return STATUS.DECISAO;
  return STATUS.VALIDACAO;
}

/** Ainda andando: nem encaminhada, nem encerrada, nem cancelada. */
const emAndamento = (a) => !a.Cancelada_Em && !a.Encaminhada_Em && !a.Encerrada_Em;

/**
 * Quem vê: Diretoria vê tudo; quem solicitou vê a sua; quem encaminha (marca) vê as suas e as encaminhadas;
 * Financeiro vê só as encaminhadas. Os demais perfis não veem.
 */
function visivelPara(a, { perfil, encaminhador, idUsuario }) {
  if (perfil === 'Diretoria') return true;
  if (String(a.Solicitada_Por_ID) === String(idUsuario)) return true;
  if (['Financeiro', 'Comercial'].includes(perfil) && (encaminhador || perfil === 'Financeiro')) return statusAutorizacao(a) === STATUS.ENCAMINHADA;
  return false;
}

/**
 * Conteúdo canônico que o PDF e o código de autenticidade cobrem. A ordem dos campos é fixa: mudou o registro, muda o código.
 * Não inclui o próprio código nem o número do documento (derivado do ID).
 */
function conteudoCanonico(a) {
  const campos = ['ID', 'ID_Titulo', 'Fornecedor', 'Descricao', 'Vencimento', 'Valor_Centavos', 'Motivo_Pedido', 'Solicitada_Por_Nome', 'Solicitada_Em',
    'Ciente_Por', 'Ciente_Em', 'Decisao', 'Decidida_Por', 'Decidida_Em', 'Decisao_Motivo', 'Encaminhada_Por', 'Encaminhada_Em', 'Opp_Lido_Em', 'Devolucoes', 'Aviso', 'Aviso_Tipo'];
  return campos.map((k) => `${k}=${String(a[k] == null ? '' : a[k]).replace(/\r?\n/g, ' ')}`).join('\n');
}

/** Código de autenticidade: HMAC-SHA256 do conteúdo canônico com o segredo do servidor, em hexadecimal maiúsculo, de 12 em 12 caracteres. */
function codigoDeAutenticidade(a, segredo) {
  const chave = String(segredo || '');
  if (chave.length < 16) throw new Error('Segredo de autenticidade ausente ou curto demais.');
  const hex = createHmac('sha256', chave).update(conteudoCanonico(a)).digest('hex').toUpperCase().slice(0, 32);
  return hex.match(/.{1,8}/g).join('-');
}

/** Compara em tempo constante o código informado com o calculado a partir do registro. */
function codigoConfere(a, segredo, informado) {
  const esperado = Buffer.from(codigoDeAutenticidade(a, segredo)); const dado = Buffer.from(String(informado || ''));
  return esperado.length === dado.length && require('crypto').timingSafeEqual(esperado, dado);
}

const numeroDoDocumento = (a) => 'AUT-' + createHash('sha256').update(String(a.ID)).digest('hex').slice(0, 8).toUpperCase();

/** Categorias do motivo da solicitação excepcional (Beto, 10/12/2026): a lista suspensa que alimenta a análise de fevereiro. */
const MOTIVOS = [
  'Vencimento hoje ou vencido (risco de multa ou juros)',
  'Serviço essencial com risco de suspensão',
  'Negociação fechada depois da lista',
  'Compra urgente para obra ou contrato',
  'Fornecedor exige pagamento antecipado',
  'Título lançado no OPP depois da lista',
  'Esquecido na lista da semana',
  'Outro (explicar no texto)',
];

module.exports = { MOTIVOS, STATUS, statusAutorizacao, emAndamento, visivelPara, conteudoCanonico, codigoDeAutenticidade, codigoConfere, numeroDoDocumento };
