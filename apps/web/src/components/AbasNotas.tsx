// Abas da seção Notas (B4 do plano Mesa): Todas / Autorizados / Lixeira num
// cabeçalho só — antes eram 2 itens de menu + 1 link escondido, e o Guilherme
// se perdia procurando. As três telas continuam sendo páginas próprias; isto
// aqui é só a navegação unificada no topo de cada uma.
import { NavLink } from 'react-router-dom'

const ABAS = [
  { to: '/notas', label: 'Todas as notas' },
  { to: '/autorizados', label: 'Autorizados' },
  { to: '/lixeira', label: '♻️ Lixeira' },
]

export default function AbasNotas() {
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-full border border-[var(--separador)] bg-[var(--fundo-sutil)] p-1 sm:w-fit">
      {ABAS.map((a) => (
        <NavLink
          key={a.to}
          to={a.to}
          className={({ isActive }) =>
            `whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
              isActive
                ? 'bg-[var(--fundo-elevado)] text-[var(--texto)] shadow-sm'
                : 'text-[var(--texto-2)] hover:text-[var(--texto)]'
            }`
          }
        >
          {a.label}
        </NavLink>
      ))}
    </div>
  )
}
