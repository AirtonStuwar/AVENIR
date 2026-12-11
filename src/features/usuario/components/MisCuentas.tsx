import { nombreFondo, type CuentaUsuario } from '../services/usuarioCuentaService'

interface Props {
  cuentas: CuentaUsuario[]
  seleccionada: (c: CuentaUsuario) => boolean
  elegir: (c: CuentaUsuario) => void
}

/** Botones para elegir una de las cuentas guardadas del usuario. */
export default function MisCuentas({ cuentas, seleccionada, elegir }: Props) {
  if (cuentas.length === 0) return null
  return (
    <div className="space-y-1">
      <p className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Mis cuentas</p>
      <div className="flex flex-wrap gap-2">
        {cuentas.map(c => (
          <button
            key={c.id}
            type="button"
            onClick={() => elegir(c)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition-all ${
              seleccionada(c)
                ? 'bg-[#003D7D] text-white border-[#003D7D]'
                : 'bg-white text-gray-600 border-gray-200 hover:border-[#003D7D]/40 hover:text-[#003D7D]'
            }`}
          >
            <span>{c.banco}</span>
            <span className="opacity-70">···{c.numero_cuenta.slice(-4)}</span>
            {c.proyecto_id
              ? <span className="opacity-70">· {nombreFondo(c)}</span>
              : c.principal && <span className="opacity-70">· principal</span>}
          </button>
        ))}
      </div>
    </div>
  )
}
