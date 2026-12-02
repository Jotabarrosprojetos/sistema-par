// Escapa texto vindo de cadastro (nome de projeto, fornecedor, serviço) antes de entrar em HTML de PDF/impressão.
export function esc(valor) {
  return String(valor ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}
