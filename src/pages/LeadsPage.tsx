import { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { Loader2, Megaphone, RefreshCw } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useAuthStore } from '../store/authStore'
import { ROLES } from '../features/solicitud/types/solicitud'
import { getLeads, type GrupoLeads } from '../features/leads/services/leadsService'

const AZUL = '#003D7D'
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'set', 'oct', 'nov', 'dic']

const fmtN = (n: number) => n.toLocaleString('es-PE')
const pct = (parte: number, todo: number) => todo ? `${((parte / todo) * 100).toLocaleString('es-PE', { maximumFractionDigits: 1 })}%` : '—'
const etiquetaMes = (m: string) => `${MESES[Number(m.slice(5)) - 1]} ${m.slice(2, 4)}`
const titulo = (s: string) => s.charAt(0) + s.slice(1).toLowerCase()

function Tile({ label, value, nota }: { label: string; value: string; nota?: string }) {
  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <p className="mt-1.5 text-2xl font-semibold text-gray-900">{value}</p>
      {nota && <p className="mt-1.5 text-xs text-gray-500">{nota}</p>}
    </div>
  )
}

type Datos = Awaited<ReturnType<typeof getLeads>>

export default function LeadsPage() {
  const { userRole } = useAuthStore()
  const permitido = userRole === ROLES.ADMIN || userRole === ROLES.APROBADOR

  const [datos, setDatos] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [avance, setAvance] = useState('')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [medio, setMedio] = useState('')
  const [proyecto, setProyecto] = useState('')
  const pedido = useRef(0)

  const cargar = useCallback(async () => {
    const id = ++pedido.current
    setLoading(true); setError(null); setAvance('')
    try {
      const d = await getLeads((h, t) => { if (id === pedido.current) setAvance(`${h} de ${t}`) })
      if (id === pedido.current) setDatos(d)
    } catch (e) {
      if (id === pedido.current) setError(e instanceof Error ? e.message : 'No se pudieron consultar los leads')
    } finally { if (id === pedido.current) setLoading(false) }
  }, [])

  useEffect(() => { if (permitido) cargar() }, [permitido, cargar])

  if (!permitido) return <Navigate to="/dashboard" replace />

  // Con un rango de meses elegido, los leads sin fecha quedan fuera
  const enRango = (g: GrupoLeads) => (!desde && !hasta) || (!!g.mes && (!desde || g.mes >= desde) && (!hasta || g.mes <= hasta))
  const delRango = (datos?.grupos ?? []).filter(g => enRango(g) && (!proyecto || g.proyecto === proyecto))
  const filtrados = medio ? delRango.filter(g => g.medio === medio) : delRango

  const total = filtrados.reduce((a, g) => a + g.leads, 0)
  const cotizaron = filtrados.reduce((a, g) => a + g.cotizaron, 0)
  const totalRango = delRango.reduce((a, g) => a + g.leads, 0)

  const agrupar = (grupos: GrupoLeads[], clave: (g: GrupoLeads) => string) => {
    const m = new Map<string, { leads: number; cotizaron: number }>()
    for (const g of grupos) {
      const k = clave(g)
      if (!k) continue
      const v = m.get(k) ?? { leads: 0, cotizaron: 0 }
      v.leads += g.leads; v.cotizaron += g.cotizaron
      m.set(k, v)
    }
    return [...m.entries()].sort((a, b) => b[1].leads - a[1].leads)
  }
  const medios = agrupar(delRango, g => g.medio)
  const campanas = agrupar(filtrados, g => g.campana)
  const maxMedio = medios[0]?.[1].leads ?? 0
  const principal = (medio ? medios.find(([k]) => k === medio) : undefined) ?? medios.find(([k]) => k !== 'SIN MEDIO')
  const opciones = (campo: 'medio' | 'proyecto') => [...new Set((datos?.grupos ?? []).map(g => g[campo]))].sort()
  const hayFiltros = !!(desde || hasta || medio || proyecto)

  const porMes = new Map<string, number>()
  for (const g of filtrados) if (g.mes) porMes.set(g.mes, (porMes.get(g.mes) ?? 0) + g.leads)
  const todosLosMeses = [...porMes.keys()].sort()
  // Sin rango elegido el gráfico muestra los últimos 12 meses con datos
  const meses = (desde || hasta ? todosLosMeses : todosLosMeses.slice(-12))
    .map(m => ({ mes: etiquetaMes(m), Leads: porMes.get(m)! }))
  const sinFecha = filtrados.filter(g => !g.mes).reduce((a, g) => a + g.leads, 0)

  const campo = 'h-9 rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-[#003D7D]/20'

  return (
    <div className="min-h-screen bg-gray-50 p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#003D7D]/10 text-[#003D7D] flex items-center justify-center"><Megaphone size={20} /></div>
          <div>
            <h1 className="text-xl font-bold text-[#003D7D]">Leads</h1>
            <p className="text-sm text-gray-400">Prospectos registrados en Mobysuite</p>
          </div>
        </div>
        <button onClick={cargar} disabled={loading} title="Actualizar"
          className="h-9 w-9 flex items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-500 hover:bg-gray-50">
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {loading ? (
        <div className="py-24 flex flex-col items-center gap-2 text-gray-400">
          <Loader2 size={28} className="animate-spin text-[#003D7D]/40" />
          <p className="text-sm">Consultando Mobysuite… {avance}</p>
        </div>
      ) : error || !datos ? (
        <div className="py-16 text-center text-sm text-red-500">{error ?? 'Sin datos'}</div>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs text-gray-500">Desde<input type="month" value={desde} onChange={e => setDesde(e.target.value)} className={`block mt-1 ${campo}`} /></label>
            <label className="text-xs text-gray-500">Hasta<input type="month" value={hasta} onChange={e => setHasta(e.target.value)} className={`block mt-1 ${campo}`} /></label>
            <label className="text-xs text-gray-500">Proyecto
              <select value={proyecto} onChange={e => setProyecto(e.target.value)} className={`block mt-1 ${campo}`}>
                <option value="">Todos</option>
                {opciones('proyecto').map(o => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>
            <label className="text-xs text-gray-500">Medio
              <select value={medio} onChange={e => setMedio(e.target.value)} className={`block mt-1 ${campo}`}>
                <option value="">Todos</option>
                {opciones('medio').map(o => <option key={o} value={o}>{titulo(o)}</option>)}
              </select>
            </label>
            {hayFiltros && (
              <button onClick={() => { setDesde(''); setHasta(''); setMedio(''); setProyecto('') }} className="h-9 px-3 text-sm text-[#003D7D] hover:underline">Limpiar</button>
            )}
          </div>

          {datos.fallidas > 0 && (
            <p className="rounded-xl bg-amber-50 border border-amber-100 px-4 py-3 text-xs text-amber-800">
              No se pudo leer una parte: se revisaron {fmtN(datos.revisados)} de {fmtN(datos.total)} leads. Pulsa actualizar.
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Tile label="Leads" value={fmtN(total)} nota={hayFiltros ? 'Según los filtros' : 'Todos los registrados'} />
            <Tile label="Llegaron a cotizar" value={fmtN(cotizaron)} nota={`${pct(cotizaron, total)} de los leads`} />
            <Tile label={medio ? 'Medio elegido' : 'Principal medio'} value={principal ? titulo(principal[0]) : '—'}
              nota={principal ? `${fmtN(principal[1].leads)} leads · ${pct(principal[1].leads, totalRango)}` : undefined} />
          </div>

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <p className="text-sm font-semibold text-gray-800 mb-3">Leads por mes de registro{!desde && !hasta ? ' (últimos 12 meses)' : ''}</p>
            {meses.length === 0 ? (
              <p className="py-12 text-center text-sm text-gray-400">No hay leads con fecha en este filtro</p>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={meses} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="#EEF0F3" />
                    <XAxis dataKey="mes" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(v) => fmtN(Number(v))} cursor={{ fill: '#F3F4F6' }} />
                    <Bar dataKey="Leads" fill={AZUL} maxBarSize={24} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            {sinFecha > 0 && <p className="mt-2 text-xs text-gray-400">{fmtN(sinFecha)} leads no tienen fecha de registro y no aparecen en el gráfico.</p>}
          </div>

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[#003D7D]/[0.03] border-b border-gray-100">
                  {['Medio', 'Leads', '', '% del total', 'Cotizaron', '% que cotiza'].map((h, i) => (
                    <th key={i} className="px-4 py-3 text-left text-xs font-semibold text-[#003D7D]/60 uppercase tracking-wide whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {medios.map(([k, v]) => (
                  <tr key={k} onClick={() => setMedio(medio === k ? '' : k)}
                    className={`border-b border-gray-50 cursor-pointer hover:bg-[#003D7D]/[0.03] ${medio === k ? 'bg-[#003D7D]/[0.06]' : ''}`}>
                    <td className="px-4 py-2.5 font-medium text-gray-900 whitespace-nowrap">{titulo(k)}</td>
                    <td className="px-4 py-2.5 text-gray-800">{fmtN(v.leads)}</td>
                    <td className="px-4 py-2.5 w-2/5 min-w-32">
                      <div className="h-2 rounded-r" style={{ width: `${maxMedio ? (v.leads / maxMedio) * 100 : 0}%`, background: AZUL }} />
                    </td>
                    <td className="px-4 py-2.5 text-gray-600">{pct(v.leads, totalRango)}</td>
                    <td className="px-4 py-2.5 text-gray-800">{fmtN(v.cotizaron)}</td>
                    <td className="px-4 py-2.5 text-gray-600">{pct(v.cotizaron, v.leads)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-x-auto">
            <p className="px-4 pt-4 pb-2 text-sm font-semibold text-gray-800">Leads por campaña</p>
            {campanas.length === 0 ? (
              <p className="px-4 pb-4 text-sm text-gray-400">No hay leads con campaña en este filtro</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[#003D7D]/[0.03] border-b border-gray-100">
                    {['Campaña', 'Leads', 'Cotizaron', '% que cotiza'].map(h => (
                      <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-[#003D7D]/60 uppercase tracking-wide whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {campanas.map(([k, v]) => (
                    <tr key={k} className="border-b border-gray-50">
                      <td className="px-4 py-2.5 font-medium text-gray-900">{k}</td>
                      <td className="px-4 py-2.5 text-gray-800">{fmtN(v.leads)}</td>
                      <td className="px-4 py-2.5 text-gray-800">{fmtN(v.cotizaron)}</td>
                      <td className="px-4 py-2.5 text-gray-600">{pct(v.cotizaron, v.leads)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <p className="text-xs text-gray-400">
            El medio y la campaña de cada lead son los de su primer contacto que los tenga. "Cotizaron" cuenta a quienes tienen al menos una cotización.
            Muchos leads no traen campaña, así que esa tabla no suma el total.
          </p>
        </>
      )}
    </div>
  )
}
