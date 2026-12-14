import { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate } from 'react-router-dom'
import { Loader2, Megaphone, RefreshCw } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useAuthStore } from '../store/authStore'
import { puedeVerMarketing } from '../features/marketing/utils/acceso'
import { getLeads, type GrupoLeads } from '../features/leads/services/leadsService'

const AZUL = '#003D7D'
const VERDE = '#34A853'
const VISTAS = [
  { id: 'contactos', nombre: 'Contactos' },
  { id: 'leads', nombre: 'Leads nuevos' },
  { id: 'todos', nombre: 'Todos' },
] as const
type Vista = typeof VISTAS[number]['id']
type Cifras = { leads: number; cotizaron: number; contactos: number }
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
  const { userRole, areaMarketing } = useAuthStore()
  const permitido = puedeVerMarketing(userRole, areaMarketing)

  const [datos, setDatos] = useState<Datos | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [avance, setAvance] = useState('')
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [medio, setMedio] = useState('')
  const [proyecto, setProyecto] = useState('')
  const [vista, setVista] = useState<Vista>('contactos')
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

  const verContactos = vista !== 'leads'
  const verLeads = vista !== 'contactos'
  // Medida principal: ordena las tablas y define el principal medio
  const medida = verContactos ? 'contactos' : 'leads'
  const nombreMedida = verContactos ? 'contactos' : 'leads'
  const sumar = (grupos: GrupoLeads[]): Cifras => grupos.reduce<Cifras>(
    (a, g) => ({ leads: a.leads + g.leads, cotizaron: a.cotizaron + g.cotizaron, contactos: a.contactos + g.contactos }),
    { leads: 0, cotizaron: 0, contactos: 0 })
  const suma = sumar(filtrados)
  const sumaRango = sumar(delRango)

  const agrupar = (grupos: GrupoLeads[], clave: (g: GrupoLeads) => string) => {
    const m = new Map<string, Cifras>()
    for (const g of grupos) {
      const k = clave(g)
      if (!k) continue
      const v = m.get(k) ?? { leads: 0, cotizaron: 0, contactos: 0 }
      v.leads += g.leads; v.cotizaron += g.cotizaron; v.contactos += g.contactos
      m.set(k, v)
    }
    return [...m.entries()]
      .filter(([, v]) => (verContactos && v.contactos > 0) || (verLeads && v.leads > 0))
      .sort((a, b) => b[1][medida] - a[1][medida])
  }
  const medios = agrupar(delRango, g => g.medio)
  const campanas = agrupar(filtrados, g => g.campana)
  const maxMedio = medios[0]?.[1][medida] ?? 0
  const principal = (medio ? medios.find(([k]) => k === medio) : undefined) ?? medios.find(([k]) => k !== 'SIN MEDIO')
  const opciones = (campo: 'medio' | 'proyecto') => [...new Set((datos?.grupos ?? []).map(g => g[campo]))].sort()
  const hayFiltros = !!(desde || hasta || medio || proyecto)

  const porMes = new Map(agrupar(filtrados, g => g.mes ?? ''))
  const todosLosMeses = [...porMes.keys()].sort()
  // Sin rango elegido el gráfico muestra los últimos 12 meses con datos
  const meses = (desde || hasta ? todosLosMeses : todosLosMeses.slice(-12))
    .map(m => ({ mes: etiquetaMes(m), Contactos: porMes.get(m)!.contactos, 'Leads nuevos': porMes.get(m)!.leads }))
  const sinFecha = sumar(filtrados.filter(g => !g.mes))[medida]

  // Columnas de las tablas por medio y por campaña, según la vista
  const columnas: { titulo: string; valor: (v: Cifras) => string }[] = [
    ...(verContactos ? [{ titulo: 'Contactos', valor: (v: Cifras) => fmtN(v.contactos) }] : []),
    ...(verLeads ? [{ titulo: 'Leads nuevos', valor: (v: Cifras) => fmtN(v.leads) }] : []),
    ...(vista === 'todos' ? [{ titulo: 'Diferencia', valor: (v: Cifras) => fmtN(v.contactos - v.leads) }] : []),
    ...(verLeads ? [
      { titulo: 'Cotizaron', valor: (v: Cifras) => fmtN(v.cotizaron) },
      { titulo: '% que cotiza', valor: (v: Cifras) => pct(v.cotizaron, v.leads) },
    ] : []),
  ]
  const th = 'px-4 py-3 text-left text-xs font-semibold text-[#003D7D]/60 uppercase tracking-wide whitespace-nowrap'

  const campo = 'h-9 rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-[#003D7D]/20'

  return (
    <div className="min-h-screen bg-gray-50 p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#003D7D]/10 text-[#003D7D] flex items-center justify-center"><Megaphone size={20} /></div>
          <div>
            <h1 className="text-xl font-bold text-[#003D7D]">Leads</h1>
            <p className="text-sm text-gray-400">Contactos y prospectos de Mobysuite</p>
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
            <div className="flex h-9 rounded-xl border border-gray-200 bg-white p-0.5">
              {VISTAS.map(v => (
                <button key={v.id} onClick={() => setVista(v.id)}
                  className={`px-3 rounded-[10px] text-sm ${vista === v.id ? 'bg-[#003D7D] text-white' : 'text-gray-600 hover:bg-gray-50'}`}>{v.nombre}</button>
              ))}
            </div>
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

          <div className={`grid grid-cols-1 gap-4 ${vista === 'todos' ? 'sm:grid-cols-2 lg:grid-cols-4' : vista === 'leads' ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
            {verContactos && <Tile label="Contactos" value={fmtN(suma.contactos)} nota="Clientes que llegaron, una vez por mes" />}
            {verLeads && <Tile label="Leads nuevos" value={fmtN(suma.leads)} nota="Prospectos, por fecha de registro" />}
            {verLeads && <Tile label="Llegaron a cotizar" value={fmtN(suma.cotizaron)} nota={`${pct(suma.cotizaron, suma.leads)} de los leads nuevos`} />}
            <Tile label={medio ? 'Medio elegido' : 'Principal medio'} value={principal ? titulo(principal[0]) : '—'}
              nota={principal ? `${fmtN(principal[1][medida])} ${nombreMedida} · ${pct(principal[1][medida], sumaRango[medida])}` : undefined} />
          </div>

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <p className="text-sm font-semibold text-gray-800 mb-3">{vista === 'contactos' ? 'Contactos por mes' : vista === 'leads' ? 'Leads nuevos por mes de registro' : 'Contactos y leads nuevos por mes'}{!desde && !hasta ? ' (últimos 12 meses)' : ''}</p>
            {meses.length === 0 ? (
              <p className="py-12 text-center text-sm text-gray-400">No hay datos con fecha en este filtro</p>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={meses} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke="#EEF0F3" />
                    <XAxis dataKey="mes" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(v) => fmtN(Number(v))} cursor={{ fill: '#F3F4F6' }} />
                    {vista === 'todos' && <Legend wrapperStyle={{ fontSize: 12 }} />}
                    {verContactos && <Bar dataKey="Contactos" fill={AZUL} maxBarSize={24} radius={[4, 4, 0, 0]} />}
                    {verLeads && <Bar dataKey="Leads nuevos" fill={vista === 'todos' ? VERDE : AZUL} maxBarSize={24} radius={[4, 4, 0, 0]} />}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            {sinFecha > 0 && <p className="mt-2 text-xs text-gray-400">{fmtN(sinFecha)} {nombreMedida} no tienen fecha y no aparecen en el gráfico.</p>}
          </div>

          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[#003D7D]/[0.03] border-b border-gray-100">
                  {['Medio', '', '% del total', ...columnas.map(c => c.titulo)].map((h, i) => <th key={i} className={th}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {medios.map(([k, v]) => (
                  <tr key={k} onClick={() => setMedio(medio === k ? '' : k)}
                    className={`border-b border-gray-50 cursor-pointer hover:bg-[#003D7D]/[0.03] ${medio === k ? 'bg-[#003D7D]/[0.06]' : ''}`}>
                    <td className="px-4 py-2.5 font-medium text-gray-900 whitespace-nowrap">{titulo(k)}</td>
                    <td className="px-4 py-2.5 w-1/3 min-w-32">
                      <div className="h-2 rounded-r" style={{ width: `${maxMedio ? (v[medida] / maxMedio) * 100 : 0}%`, background: AZUL }} />
                    </td>
                    <td className="px-4 py-2.5 text-gray-600">{pct(v[medida], sumaRango[medida])}</td>
                    {columnas.map(c => <td key={c.titulo} className="px-4 py-2.5 text-gray-800">{c.valor(v)}</td>)}
                  </tr>
                ))}
                <tr className="bg-gray-50 font-semibold text-gray-900">
                  <td className="px-4 py-2.5">Total</td>
                  <td /><td />
                  {columnas.map(c => <td key={c.titulo} className="px-4 py-2.5">{c.valor(sumaRango)}</td>)}
                </tr>
              </tbody>
            </table>
          </div>
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-x-auto">
            <p className="px-4 pt-4 pb-2 text-sm font-semibold text-gray-800">Por campaña</p>
            {campanas.length === 0 ? (
              <p className="px-4 pb-4 text-sm text-gray-400">No hay campañas en este filtro</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[#003D7D]/[0.03] border-b border-gray-100">
                    {['Campaña', ...columnas.map(c => c.titulo)].map(h => <th key={h} className={th}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {campanas.map(([k, v]) => (
                    <tr key={k} className="border-b border-gray-50">
                      <td className="px-4 py-2.5 font-medium text-gray-900">{k}</td>
                      {columnas.map(c => <td key={c.titulo} className="px-4 py-2.5 text-gray-800">{c.valor(v)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <p className="text-xs text-gray-400">
            "Contactos" cuenta cada cliente que llegó en el mes (formulario web, visita, sala de ventas, llamada) una sola vez, con el medio y la campaña de su primera llegada, aunque ya estuviera registrado; no cuenta los seguimientos. "Leads nuevos" cuenta cada prospecto una vez,
            en su mes de registro y con el medio y la campaña de su primer contacto que los tenga. "Cotizaron" son los leads nuevos con al menos una cotización.
            No todos traen campaña, así que esa tabla no suma el total.
          </p>
        </>
      )}
    </div>
  )
}
