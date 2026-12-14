import { useEffect, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { puedeVerMarketing } from '../features/marketing/utils/acceso'
import { getHojaMarketing, type RegistroMes } from '../features/marketing/services/marketingService'
import { getDatosReales, guardar, leerGuardado, unirConHoja, type Guardado } from '../features/marketing/services/mobysuiteService'
import EmbudoTab from '../features/marketing/components/EmbudoTab'
import MinutasTab from '../features/marketing/components/MinutasTab'
import LeadsTab from '../features/leads/components/LeadsTab'

type Tab = 'embudo' | 'minutas' | 'leads'

export default function MarketingPage() {
  const userRole = useAuthStore(s => s.userRole)
  const areaMarketing = useAuthStore(s => s.areaMarketing)
  const permitido = puedeVerMarketing(userRole, areaMarketing)
  const [params, setParams] = useSearchParams()
  const pedida = params.get('tab')
  const tab: Tab = pedida === 'minutas' || pedida === 'leads' ? pedida : 'embudo'
  // Una vez abierta, Leads queda montada para no volver a consultar al cambiar de pestaña
  const [leadsAbierto, setLeadsAbierto] = useState(tab === 'leads')
  const irA = (id: Tab) => { if (id === 'leads') setLeadsAbierto(true); setParams(id === 'embudo' ? {} : { tab: id }, { replace: true }) }
  const [datos, setDatos] = useState<{ filas: RegistroMes[]; avisos: string[] } | null>(null)
  const [error, setError] = useState('')
  const [consulta, setConsulta] = useState<Guardado | null>(leerGuardado)
  const [actualizando, setActualizando] = useState(true)
  const [errorReales, setErrorReales] = useState('')
  const [paso, setPaso] = useState('')

  useEffect(() => {
    if (!permitido) return
    let vigente = true
    getHojaMarketing()
      .then(d => { if (vigente) setDatos(d) })
      .catch(e => { if (vigente) setError(e instanceof Error ? e.message : 'No se pudo leer la hoja') })
    getDatosReales(t => { if (vigente) setPaso(t) })
      .then(d => { const g = guardar(d); if (vigente) { setConsulta(g); setActualizando(false) } })
      .catch(e => { if (vigente) { setErrorReales(e instanceof Error ? e.message : 'No se pudo consultar Mobysuite'); setActualizando(false) } })
    return () => { vigente = false }
  }, [permitido])

  if (userRole && !permitido) return <Navigate to="/dashboard" replace />

  const reales = consulta?.datos
  const fechaConsulta = consulta ? new Date(consulta.fecha).toLocaleString('es-PE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

  const boton = (id: Tab, texto: string) => (
    <button onClick={() => irA(id)} aria-selected={tab === id} role="tab"
      className={`px-4 py-2 rounded-xl text-sm font-medium ${tab === id ? 'bg-[#003D7D] text-white' : 'bg-white border border-gray-200 text-gray-600'}`}>{texto}</button>
  )

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-gray-800">Dashboard de Marketing</h1>
        <p className="text-sm text-gray-500">Captación y desempeño comercial</p>
      </div>
      <div className="flex gap-2" role="tablist">{boton('embudo', 'Embudos')}{boton('minutas', 'Ventas en minuta')}{boton('leads', 'Leads')}</div>

      {(leadsAbierto || tab === 'leads') && <div className={tab === 'leads' ? '' : 'hidden'}><LeadsTab /></div>}

      {tab !== 'leads' && actualizando && (
        <p className="flex items-center gap-2 text-sm text-gray-500">
          <Loader2 className="w-4 h-4 animate-spin" />Consultando Mobysuite ({paso || 'inicio'})…
          {consulta ? ` Mientras tanto ves los datos del ${fechaConsulta}.` : ' Mientras tanto, diciembre muestra lo anotado en la hoja.'}
        </p>
      )}
      {tab !== 'leads' && !actualizando && !errorReales && <p className="text-sm text-gray-400">Mobysuite actualizado el {fechaConsulta}.</p>}
      {tab !== 'leads' && errorReales && (
        <p className="bg-amber-50 text-amber-800 rounded-xl p-3 text-sm">
          No se pudo consultar Mobysuite ({errorReales}). {consulta ? `Ves los datos del ${fechaConsulta}.` : 'Diciembre muestra lo anotado a mano en la hoja, no los datos reales.'}
        </p>
      )}

      {tab === 'minutas' && <MinutasTab nuevas={reales?.minutas ?? []} />}
      {tab === 'embudo' && (
        <>
          {error && <p className="bg-red-50 text-red-700 rounded-xl p-3 text-sm">{error}</p>}
          {!datos && !error && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="w-4 h-4 animate-spin" />Leyendo la hoja de metas…</p>}
          {datos && !!datos.avisos.length && <p className="bg-amber-50 text-amber-800 rounded-xl p-3 text-sm">Avisos de la hoja: {datos.avisos.join(', ')}.</p>}
          {datos && !!datos.filas.length && <EmbudoTab filas={reales ? unirConHoja(datos.filas, reales) : datos.filas} />}
          <p className="text-xs text-gray-400">
            Hasta noviembre 2026: matriz «RESUMEN 2» de la hoja de Drive «METAS COMERCIALES», llenada a mano. Desde diciembre 2026: captaciones, medios, proformas (clientes cotizados),
            visitas (clientes con contacto «Visita»), separaciones y ventas (departamentos con reserva o promesa) salen de Mobysuite; las metas y las caídas, de la hoja.
            Se muestran MIXXO, Costazul, Parkview, Parque Fátima y Tinto, desde enero de 2024. El mes en curso está incompleto y su meta es la del mes entero.
          </p>
        </>
      )}
    </div>
  )
}
