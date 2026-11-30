// CPF é dado pessoal: nas exportações aparece mascarado (***.123.456-**). CNPJ é público e fica inteiro.
export function mascararDocumento(valor) {
  const bruto = String(valor ?? '').trim()
  if (!bruto) return ''
  const d = bruto.replace(/\D/g, '')
  if (d.length === 11) return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
  // formato desconhecido: não arrisca mostrar um possível CPF
  return d.length > 6 ? `${'*'.repeat(d.length - 4)}${d.slice(-4)}` : '***'
}
