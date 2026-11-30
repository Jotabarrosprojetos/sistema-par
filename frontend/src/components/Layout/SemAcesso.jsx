import { Link } from 'react-router-dom'

// Mostrada no lugar de uma tela que o perfil não pode abrir (ver utils/acessoTelas.js).
export default function SemAcesso() {
  return (
    <div style={{ maxWidth: 520, margin: '64px auto', textAlign: 'center' }} role="alert">
      <h2 style={{ margin: '0 0 8px', fontSize: 20 }}>Sem acesso a esta tela</h2>
      <p style={{ margin: '0 0 20px', color: '#64748B', fontSize: 14 }}>
        O seu perfil não tem permissão para abrir esta página. Se você precisa dela, peça ao administrador do Par.
      </p>
      <Link to="/dashboard" style={{ color: '#00879A', fontWeight: 600 }}>Voltar ao Dashboard</Link>
    </div>
  )
}
