import { createClient } from '@supabase/supabase-js'

export const config = { runtime: 'edge' }

// SONDA TEMPORAL (borrar al terminar de armar el dashboard de marketing).
// Averigua qué datos entrega Mobysuite para proformas, visitas, separaciones, ventas, caídas y medios de la minuta.
// Solo ADMIN, solo lectura. Devuelve NOMBRES de campos y CANTIDADES; los únicos valores que muestra son
// categorías cortas (tipo, estado, origen, medio, campaña, proyecto). Nunca nombres, documentos, teléfonos ni correos.
// Uso: GET /api/mobysuite-dashboard-sonda?fuente=cotizaciones|contratos|prospectos&page=0&mes=2026-11

const TAM_COTIZACIONES = 200
const TAM_PROSPECTOS = 500
const DESDE = '2026-06'
// ids de proyecto en Mobysuite
const PROYECTOS: Record<number, string> = { 4: 'MIXXO', 5: 'COSTAZUL', 6: 'PARKVIEW', 7: 'PARQUE FATIMA', 9: 'TINTO' }

const CAMPO_FECHA = /date|fecha/i
const CAMPO_CATEGORIA = /type|tipo|status|estado|state|stage|etapa|origin|media|medio|utm|campaign|campa|source|channel|canal|action|result|categor|reason|motivo|eliminad|anulad|revers|visit|proyect|project/i
const CAMPO_SENSIBLE = /(first|last|full|user|client|customer|contact)_?name|nombre(?!proyecto)|apellido|mail|phone|telefono|fono|celular|rut|dni|document|address|direcci|comment|comentario|observa|password|token|hash|url|owner|seller|vendedor|executive|ejecutivo/i
const PROYECTO_PERMITIDO = /projectname|nombreproyecto/i

type Raw = unknown
interface Resumen {
  registros: number
  llenos: Record<string, number>
  meses: Record<string, Record<string, number>>
  valores: Record<string, Record<string, number>>
}

const nuevoResumen = (): Resumen => ({ registros: 0, llenos: {}, meses: {}, valores: {} })

// Mes 'YYYY-MM' en hora de Lima
function mesLima(v: Raw): string | null {
  let d: Date | null = null
  if (typeof v === 'number') { if (v > 1e11) d = new Date(v) }
  else if (typeof v === 'string') {
    if (/^\d{4}-\d{2}-\d{2}T/.test(v)) d = new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(v) ? v : `${v}Z`)
    else if (/^\d{4}-\d{2}/.test(v)) return v.slice(0, 7)
    else {
      const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(v)
      return m ? `${m[3]}-${m[2].padStart(2, '0')}` : null
    }
  }
  if (!d || Number.isNaN(d.getTime())) return null
  return new Date(d.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 7)
}

function valorSeguro(v: Raw): string | null {
  if (typeof v === 'boolean') return v ? 'sí' : 'no'
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) < 1000 ? String(v) : null
  if (typeof v !== 'string') return null
  const t = v.trim()
  if (!t || t.length > 80 || t.includes('@') || /\d{7,}/.test(t)) return null
  return t
}

// Recorre un registro y devuelve sus hojas como [ruta, clave, valor]
function hojas(v: Raw, ruta: string, clave: string, out: [string, string, Raw][], nivel = 0) {
  if (nivel > 5) return
  if (Array.isArray(v)) { for (const x of v) hojas(x, `${ruta}[]`, clave, out, nivel + 1) }
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v as Record<string, Raw>)) hojas(x, ruta ? `${ruta}.${k}` : k, k, out, nivel + 1)
  } else out.push([ruta, clave, v])
}

// saltar: listas que se resumen aparte
function sumar(r: Resumen, registro: Raw, mes: string | null, saltar?: string) {
  const lista: [string, string, Raw][] = []
  hojas(registro, '', '', lista)
  r.registros++
  const llenos = new Set<string>()
  const meses = new Set<string>()
  const valores = new Set<string>()
  const mesesRegistro = new Set<string>()
  for (const [ruta, clave, v] of lista) {
    if (saltar && ruta.startsWith(saltar)) continue
    if (v === null || v === undefined || v === '') continue
    llenos.add(ruta)
    if (CAMPO_FECHA.test(clave)) {
      const m = mesLima(v)
      if (m && m >= DESDE && m <= '2026-12') { meses.add(`${ruta}\n${m}`); mesesRegistro.add(m) }
    }
  }
  if (!mes || mesesRegistro.has(mes)) {
    for (const [ruta, clave, v] of lista) {
      if (saltar && ruta.startsWith(saltar)) continue
      if (!CAMPO_CATEGORIA.test(clave) && !PROYECTO_PERMITIDO.test(clave)) continue
      if (CAMPO_FECHA.test(clave) || (CAMPO_SENSIBLE.test(ruta) && !PROYECTO_PERMITIDO.test(clave))) continue
      const s = valorSeguro(v)
      if (s !== null) valores.add(`${ruta}\n${s}`)
    }
  }
  for (const ruta of llenos) r.llenos[ruta] = (r.llenos[ruta] ?? 0) + 1
  for (const [destino, conjunto] of [[r.meses, meses], [r.valores, valores]] as const) {
    for (const par of conjunto) {
      const [ruta, x] = par.split('\n')
      const d = (destino[ruta] ??= {})
      d[x] = (d[x] ?? 0) + 1
    }
  }
}

function lista(json: Raw): Raw[] {
  if (Array.isArray(json)) return json
  const o = (json ?? {}) as Record<string, Raw>
  for (const k of ['content', 'data', 'items', 'results', 'quotes', 'contracts']) if (Array.isArray(o[k])) return o[k] as Raw[]
  return []
}

async function getToken(host: string, clientId: string, clientSecret: string): Promise<string> {
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret })
  const res = await fetch(`${host}/oauth/token`, { method: 'POST', body })
  if (!res.ok) throw new Error(`Login Mobysuite falló: ${res.status}`)
  return ((await res.json()) as { accessToken: string }).accessToken
}

// Solo ADMIN (1)
async function requireAdmin(req: Request): Promise<boolean> {
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  const auth = req.headers.get('Authorization')
  if (!url || !key || !auth?.startsWith('Bearer ')) return false
  const admin = createClient(url, key)
  const { data: { user }, error } = await admin.auth.getUser(auth.slice(7))
  if (error || !user) return false
  const { data: rolRow } = await admin.from('usuario_rol').select('rol').eq('usuario', user.id).maybeSingle()
  return rolRow?.rol === 1
}

export default async function handler(req: Request): Promise<Response> {
  if (!(await requireAdmin(req))) return Response.json({ error: 'No autorizado' }, { status: 401 })

  const params = new URL(req.url).searchParams
  const fuente = params.get('fuente')
  const page = Number(params.get('page') ?? '0')
  const mes = params.get('mes') ?? ''
  if (!Number.isInteger(page) || page < 0 || !/^\d{4}-\d{2}$/.test(mes)) return Response.json({ error: 'Parámetros inválidos' }, { status: 400 })

  const { MOBY_HOST, MOBY_CLIENT_ID, MOBY_CLIENT_SECRET } = process.env
  if (!MOBY_HOST || !MOBY_CLIENT_ID || !MOBY_CLIENT_SECRET) {
    return Response.json({ error: 'Integración Mobysuite no configurada en el servidor' }, { status: 500 })
  }

  try {
    const token = await getToken(MOBY_HOST, MOBY_CLIENT_ID, MOBY_CLIENT_SECRET)
    const base = `${MOBY_HOST}/v1/api/integrations`
    const pedir = async (url: string, init?: RequestInit): Promise<Raw> => {
      const res = await fetch(url, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(22000),
      })
      if (!res.ok) throw new Error(`Mobysuite respondió ${res.status}`)
      return res.json()
    }
    const paginacion = (json: Raw) => {
      const o = (Array.isArray(json) ? {} : json ?? {}) as { totalPages?: number; totalElements?: number }
      return { paginas: o.totalPages ?? 1, total: o.totalElements ?? lista(json).length }
    }

    if (fuente === 'cotizaciones') {
      const json = await pedir(`${base}/quotes?page=${page}&size=${TAM_COTIZACIONES}`)
      const r = nuevoResumen()
      for (const x of lista(json)) sumar(r, x, mes)
      return Response.json({ ...paginacion(json), secciones: { cotizaciones: r } })
    }

    if (fuente === 'contratos') {
      const secciones: Record<string, Resumen> = {}
      for (const [id, nombre] of Object.entries(PROYECTOS)) {
        const r = nuevoResumen()
        for (const x of lista(await pedir(`${base}/contracts?project=${id}`))) sumar(r, x, null, 'pagos')
        secciones[`contratos ${nombre}`] = r
      }
      return Response.json({ paginas: 1, total: 0, secciones })
    }

    if (fuente === 'prospectos') {
      const json = await pedir(`${base}/prospects/search?sort=fechaCreacion,desc&page=${page}&size=${TAM_PROSPECTOS}`, { method: 'POST', body: '{}' })
      const prospectos = nuevoResumen()
      const contactos = nuevoResumen()
      for (const x of lista(json)) {
        const p = (x ?? {}) as { contactEvents?: Raw[] }
        sumar(prospectos, x, mes, 'contactEvents')
        for (const c of p.contactEvents ?? []) sumar(contactos, c, mes)
      }
      return Response.json({ ...paginacion(json), secciones: { prospectos, contactos } })
    }

    return Response.json({ error: 'Fuente inválida' }, { status: 400 })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Error desconocido' }, { status: 500 })
  }
}
