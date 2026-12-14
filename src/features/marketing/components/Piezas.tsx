import type { ReactNode } from 'react'

export function Panel({ titulo, nota, children }: { titulo: string; nota?: string; children: ReactNode }) {
  return (
    <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 min-w-0">
      <h2 className="text-sm font-semibold text-gray-800">{titulo}</h2>
      {nota && <p className="text-xs text-gray-400">{nota}</p>}
      <div className="mt-3 overflow-x-auto">{children}</div>
    </section>
  )
}

export function Tarjeta({ titulo, valor, detalle, clase, avance }: { titulo: string; valor: string; detalle?: ReactNode; clase?: string; avance?: number }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 min-w-0">
      <p className="text-xs font-medium text-gray-500">{titulo}</p>
      <p className={`text-2xl font-bold break-words ${clase ?? 'text-gray-800'}`}>{valor}</p>
      {detalle && <div className="text-xs text-gray-500">{detalle}</div>}
      {avance !== undefined && (
        <div className="mt-2 h-1.5 bg-gray-100 rounded-full overflow-hidden">
          <div className="h-full bg-[#003D7D]" style={{ width: `${Math.min(100, avance * 100)}%` }} />
        </div>
      )}
    </div>
  )
}

export function Barra({ nombre, valor, max, texto, color = '#003D7D' }: { nombre: string; valor: number; max: number; texto: string; color?: string }) {
  return (
    <div className="flex items-center gap-2 text-xs py-1">
      <span className="w-32 shrink-0 text-gray-600 break-words">{nombre}</span>
      <div className="flex-1 min-w-8 h-3 bg-gray-100 rounded">
        <div className="h-full rounded" style={{ width: `${max > 0 ? Math.min(100, valor / max * 100) : 0}%`, background: color }} />
      </div>
      <span className="w-28 shrink-0 text-right font-medium text-gray-800">{texto}</span>
    </div>
  )
}
