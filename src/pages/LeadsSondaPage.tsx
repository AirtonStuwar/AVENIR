import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { ROLES } from '../features/solicitud/types/solicitud'
import { authFetch } from '../api/authFetch'

// PÁGINA TEMPORAL (solo ADMIN) para encontrar por qué los contactos de AVENIR no cuadran con el reporte de Mobysuite.
// Se borra junto con api/mobysuite-leads-sonda.ts al terminar la verificación.

interface Fila {
  p: string; utc: string; lima: string; conZona: boolean
  proyectoProspecto: string; proyectoContacto: string; medio: string; tipo: string; origen: string
  prospectoRegistroLima: string | null
}
interface Pagina { total: number; paginas: number; revisados: number; excluidosMarcha: number; sinFecha: number; camposContacto: string[]; filas: Fila[] }

async function pedir(page: number, mes: string): Promise<Pagina> {
  const res = await authFetch(`/api/mobysuite-leads-sonda?page=${page}&mes=${mes}`)
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as { error?: string }
    throw new Error(err.error ?? `Error ${res.status}`)
  }
  return res.json() as Promise<Pagina>
}

const fmtN = (n: number) => n.toLocaleString('es-PE')
const th = 'px-3 py-2 text-left text-xs font-semibold text-gray-500 bg-gray-50'
const td = 'px-3 py-1.5 text-sm text-gray-800 border-t border-gray-100'

// Cuenta un contacto por prospecto y mes (como el reporte de Mobysuite), con el medio de su primera llegada
function contar(filas: Fila[], mes: string, campoFecha: 'utc' | 'lima', soloProyecto: 'prospecto' | 'contacto') {
  const porClave = new Map<string, Fila>()
  for (const f of [...filas].sort((a, b) => a.utc.localeCompare(b.utc))) {
    if (f[campoFecha].slice(0, 7) !== mes) continue
    const k = `${f.p}|${mes}`
    if (!porClave.has(k)) porClave.set(k, f)
  }
  const lista = [...porClave.values()]
  const por = (fn: (f: Fila) => string) => {
    const m = new Map<string, number>()
    for (const f of lista) m.set(fn(f), (m.get(fn(f)) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }
  return {
    total: lista.length,
    porProyecto: por(f => (soloProyecto === 'contacto' && f.proyectoContacto ? f.proyectoContacto : f.proyectoProspecto)),
    porMedio: por(f => f.medio),
    porTipo: por(f => `${f.tipo} / ${f.origen}`),
    lista,
  }
}

function Tabla({ titulo, filas }: { titulo: string; filas: [string, number][] }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
      <p className="px-4 py-2 text-sm font-semibold text-gray-700">{titulo}</p>
      <table className="w-full">
        <tbody>{filas.map(([k, v]) => <tr key={k}><td className={td}>{k}</td><td className={`${td} text-right`}>{fmtN(v)}</td></tr>)}</tbody>
      </table>
    </div>
  )
}

export default function LeadsSondaPage() {
  const { userRole } = useAuthStore()
  const [mes, setMes] = useState('2026-11')
  const [filas, setFilas] = useState<Fila[] | null>(null)
  const [campos, setCampos] = useState<string[]>([])
  const [info, setInfo] = useState({ total: 0, revisados: 0, excluidosMarcha: 0, sinFecha: 0, sinZona: 0 })
  const [avance, setAvance] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (userRole !== ROLES.ADMIN) return <Navigate to="/dashboard" replace />

  const consultar = async () => {
    setLoading(true); setError(null); setFilas(null); setAvance('')
    try {
      const reintento = (n: number) => pedir(n, mes).catch(() => pedir(n, mes))
      const primera = await reintento(0)
      const todas = [primera]
      setAvance(`1 de ${primera.paginas}`)
      for (let i = 1; i < primera.paginas; i += 4) {
        const lote = Array.from({ length: Math.min(4, primera.paginas - i) }, (_, j) => reintento(i + j))
        for (const r of await Promise.allSettled(lote)) if (r.status === 'fulfilled') todas.push(r.value)
        setAvance(`${todas.length} de ${primera.paginas}`)
      }
      const f = todas.flatMap(t => t.filas)
      setFilas(f)
      setCampos([...new Set(todas.flatMap(t => t.camposContacto))].sort())
      setInfo({
        total: primera.total,
        revisados: todas.reduce((a, t) => a + t.revisados, 0),
        excluidosMarcha: todas.reduce((a, t) => a + t.excluidosMarcha, 0),
        sinFecha: todas.reduce((a, t) => a + t.sinFecha, 0),
        sinZona: f.filter(x => !x.conZona).length,
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo consultar')
    } finally { setLoading(false) }
  }

  const utc = filas ? contar(filas, mes, 'utc', 'prospecto') : null
  const lima = filas ? contar(filas, mes, 'lima', 'prospecto') : null
  const limaContacto = filas ? contar(filas, mes, 'lima', 'contacto') : null
  // Contactos que cuentan en un criterio y no en el otro (borde del mes por zona horaria)
  const soloUtc = utc && lima ? utc.lista.filter(f => !lima.lista.some(g => g.p === f.p)) : []
  const soloLima = utc && lima ? lima.lista.filter(f => !utc.lista.some(g => g.p === f.p)) : []
  const repetidos = filas
    ? (() => {
        const m = new Map<string, number>()
        for (const f of filas) if (f.lima.slice(0, 7) === mes) m.set(f.p, (m.get(f.p) ?? 0) + 1)
        return [...m.values()].filter(n => n > 1).length
      })()
    : 0
  const prospectoAnterior = lima ? lima.lista.filter(f => f.prospectoRegistroLima && f.prospectoRegistroLima.slice(0, 7) < mes).length : 0

  return (
    <div className="space-y-4 p-4">
      <div>
        <h1 className="text-lg font-semibold text-gray-900">Sonda de contactos (temporal)</h1>
        <p className="text-xs text-gray-500">Solo cifras y fecha/hora. Sin nombres, teléfonos ni correos. Se borra al terminar.</p>
      </div>
      <div className="flex items-end gap-3">
        <label className="text-xs text-gray-500">Mes
          <input type="month" value={mes} onChange={e => setMes(e.target.value)} className="block mt-1 h-9 px-2 border border-gray-200 rounded-lg text-sm" />
        </label>
        <button onClick={consultar} disabled={loading} className="h-9 px-4 rounded-lg bg-[#003D7D] text-white text-sm disabled:opacity-50">Consultar</button>
        {loading && <span className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="w-4 h-4 animate-spin" />{avance}</span>}
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}

      {filas && utc && lima && limaContacto && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-white border border-gray-100 rounded-2xl p-4"><p className="text-xs text-gray-500">Contando por fecha UTC</p><p className="text-2xl font-semibold">{fmtN(utc.total)}</p></div>
            <div className="bg-white border border-gray-100 rounded-2xl p-4"><p className="text-xs text-gray-500">Contando por hora de Lima</p><p className="text-2xl font-semibold">{fmtN(lima.total)}</p></div>
            <div className="bg-white border border-gray-100 rounded-2xl p-4"><p className="text-xs text-gray-500">Con proyecto del contacto (Lima)</p><p className="text-2xl font-semibold">{fmtN(limaContacto.total)}</p></div>
            <div className="bg-white border border-gray-100 rounded-2xl p-4"><p className="text-xs text-gray-500">Prospectos de meses anteriores</p><p className="text-2xl font-semibold">{fmtN(prospectoAnterior)}</p></div>
          </div>

          <div className="bg-white border border-gray-100 rounded-2xl p-4 text-sm text-gray-700 space-y-1">
            <p>Prospectos revisados: <b>{fmtN(info.revisados)}</b> de {fmtN(info.total)} · excluidos "Marcha Blanca": <b>{fmtN(info.excluidosMarcha)}</b> · contactos sin fecha: <b>{fmtN(info.sinFecha)}</b></p>
            <p>Fechas sin zona horaria (se tomaron como UTC): <b>{fmtN(info.sinZona)}</b> · prospectos con más de un contacto en el mes: <b>{fmtN(repetidos)}</b></p>
            <p>Solo cuentan con UTC: <b>{soloUtc.length}</b> · solo cuentan con Lima: <b>{soloLima.length}</b></p>
            <p className="text-xs text-gray-500">Campos que trae cada contacto: {campos.join(', ') || '—'}</p>
          </div>

          <div className="grid md:grid-cols-3 gap-3">
            <Tabla titulo="Por proyecto (del prospecto)" filas={lima.porProyecto} />
            <Tabla titulo="Por medio" filas={lima.porMedio} />
            <Tabla titulo="Por tipo / origen" filas={lima.porTipo} />
          </div>

          {limaContacto.total !== lima.total || JSON.stringify(limaContacto.porProyecto) !== JSON.stringify(lima.porProyecto) ? (
            <Tabla titulo="Por proyecto (del contacto)" filas={limaContacto.porProyecto} />
          ) : null}

          {(soloUtc.length > 0 || soloLima.length > 0) && (
            <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
              <p className="px-4 py-2 text-sm font-semibold text-gray-700">Contactos que cambian según la zona horaria</p>
              <table className="w-full">
                <thead><tr><th className={th}>Cuenta con</th><th className={th}>Fecha UTC</th><th className={th}>Hora Lima</th><th className={th}>Proyecto</th><th className={th}>Medio</th></tr></thead>
                <tbody>
                  {[...soloUtc.map(f => ['UTC', f] as const), ...soloLima.map(f => ['Lima', f] as const)].map(([c, f]) => (
                    <tr key={`${c}-${f.p}`}><td className={td}>{c}</td><td className={td}>{f.utc.replace('T', ' ').slice(0, 19)}</td><td className={td}>{f.lima.replace('T', ' ').slice(0, 19)}</td><td className={td}>{f.proyectoProspecto}</td><td className={td}>{f.medio}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}
