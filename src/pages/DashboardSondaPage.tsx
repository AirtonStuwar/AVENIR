import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuthStore } from '../store/authStore'
import { ROLES } from '../features/solicitud/types/solicitud'
import { authFetch } from '../api/authFetch'

// PÁGINA TEMPORAL (solo ADMIN) para ver qué datos entrega Mobysuite para el dashboard de marketing.
// Se borra junto con api/mobysuite-dashboard-sonda.ts al terminar.

type Cuentas = Record<string, Record<string, number>>
interface Resumen { registros: number; llenos: Record<string, number>; meses: Cuentas; valores: Cuentas }
interface Pagina { paginas: number; total: number; secciones: Record<string, Resumen> }

const FUENTES = ['cotizaciones', 'contratos', 'prospectos'] as const
const MAX_PAGINAS = 150
const MAX_VALORES = 40

async function pedir(fuente: string, page: number, mes: string): Promise<Pagina> {
  let ultimo = ''
  for (let intento = 0; intento < 2; intento++) {
    const res = await authFetch(`/api/mobysuite-dashboard-sonda?fuente=${fuente}&page=${page}&mes=${mes}`)
    if (res.ok) return res.json() as Promise<Pagina>
    const err = await res.json().catch(() => ({})) as { error?: string }
    ultimo = err.error ?? `Error ${res.status}`
  }
  throw new Error(ultimo)
}

function sumarCuentas(a: Record<string, number>, b: Record<string, number>) {
  for (const [k, v] of Object.entries(b)) a[k] = (a[k] ?? 0) + v
}

function unir(destino: Record<string, Resumen>, pagina: Pagina) {
  for (const [nombre, r] of Object.entries(pagina.secciones)) {
    const d = (destino[nombre] ??= { registros: 0, llenos: {}, meses: {}, valores: {} })
    d.registros += r.registros
    sumarCuentas(d.llenos, r.llenos)
    for (const [k, v] of Object.entries(r.meses)) sumarCuentas((d.meses[k] ??= {}), v)
    for (const [k, v] of Object.entries(r.valores)) sumarCuentas((d.valores[k] ??= {}), v)
  }
}

function texto(secciones: Record<string, Resumen>): string {
  const out: string[] = []
  for (const [nombre, r] of Object.entries(secciones)) {
    out.push('', `### ${nombre.toUpperCase()} (${r.registros} registros)`)
    out.push(`CAMPOS: ${Object.entries(r.llenos).map(([k, v]) => `${k}=${v}`).join('; ')}`)
    for (const [campo, meses] of Object.entries(r.meses)) {
      out.push(`POR MES ${campo}: ${Object.entries(meses).sort().map(([m, v]) => `${m}=${v}`).join(' ')}`)
    }
    for (const [campo, valores] of Object.entries(r.valores)) {
      const orden = Object.entries(valores).sort((a, b) => b[1] - a[1])
      // Muchos valores distintos = texto libre: no se muestra
      if (orden.length > MAX_VALORES) out.push(`VALORES ${campo}: ${orden.length} distintos (no se muestran)`)
      else out.push(`VALORES ${campo}: ${orden.map(([k, v]) => `${k}=${v}`).join(' | ')}`)
    }
  }
  return out.join('\n')
}

export default function DashboardSondaPage() {
  const userRole = useAuthStore(s => s.userRole)
  const [mes, setMes] = useState('2026-11')
  const [cargando, setCargando] = useState('')
  const [informe, setInforme] = useState('')

  if (userRole && userRole !== ROLES.ADMIN) return <Navigate to="/dashboard" replace />

  async function consultar() {
    setInforme('')
    const partes: string[] = [`MES DE REFERENCIA: ${mes}`]
    for (const fuente of FUENTES) {
      try {
        setCargando(`Consultando ${fuente}…`)
        const secciones: Record<string, Resumen> = {}
        const primera = await pedir(fuente, 0, mes)
        unir(secciones, primera)
        // Si hay demasiadas páginas, se revisan las últimas
        const desde = Math.max(1, primera.paginas - MAX_PAGINAS)
        for (let p = desde; p < primera.paginas; p += 4) {
          setCargando(`Consultando ${fuente}: ${p - desde + 1} de ${primera.paginas - desde}`)
          const lote = await Promise.all(
            Array.from({ length: Math.min(4, primera.paginas - p) }, (_, i) => pedir(fuente, p + i, mes)),
          )
          lote.forEach(x => unir(secciones, x))
        }
        partes.push('', `===== ${fuente.toUpperCase()}: total ${primera.total}, páginas ${primera.paginas} =====`, texto(secciones))
      } catch (e) {
        partes.push('', `===== ${fuente.toUpperCase()}: ERROR ${e instanceof Error ? e.message : ''} =====`)
      }
      setInforme(partes.join('\n'))
    }
    setCargando('')
  }

  function copiar() {
    navigator.clipboard.writeText(informe).then(() => toast.success('Copiado'), () => toast.error('No se pudo copiar'))
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-gray-800">Prueba temporal: datos para el dashboard de marketing</h1>
        <p className="text-sm text-gray-500">Solo cantidades y nombres de campos, sin datos de clientes. Puede tardar unos minutos.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input type="month" value={mes} onChange={e => setMes(e.target.value)} className="border border-gray-200 rounded-xl px-3 py-2 text-sm" />
        <button onClick={consultar} disabled={!!cargando || !mes} className="px-4 py-2 rounded-xl bg-[#003D7D] text-white text-sm font-medium disabled:opacity-50">Consultar</button>
        {!!informe && !cargando && <button onClick={copiar} className="px-4 py-2 rounded-xl border border-gray-200 text-sm font-medium">Copiar resultado</button>}
        {!!cargando && <span className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="w-4 h-4 animate-spin" />{cargando}</span>}
      </div>
      {!!informe && <textarea readOnly value={informe} className="w-full h-[60vh] border border-gray-200 rounded-xl p-3 text-xs font-mono bg-white" />}
    </div>
  )
}
