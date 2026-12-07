import { createClient } from '@supabase/supabase-js'

export const config = { runtime: 'edge' }

// CONSULTA DE PRUEBA (temporal): ¿qué entrega Mobysuite sobre leads?
// Solo lee, solo ADMIN, y devuelve nombres de campos y conteos: ningún dato personal.
// Uso: GET /api/mobysuite-leads-prueba

const CONSULTAS = {
  prospectos: '/v1/api/integrations/prospects/search?sort=fechaCreacion,desc&page=0&size=500',
  cotizaciones: '/v1/api/integrations/quotes?page=0&size=1000',
  clientes: '/v1/api/integrations/customers/list-customers-pageable?page=0&size=1000',
}

// Solo se cuentan valores de campos de clasificación, nunca de campos de personas
const CLASIFICACION = /origen|medio|fuente|source|canal|channel|medium|campa|utm|portal|estado|status|etapa|proyecto|project/i
const PERSONAL = /client|customer|cliente|user|usuario|owner|vendedor|ejecutivo|contact|rut|dni|mail|correo|phone|fono|celular|direcc|address|apellido|persona/i

async function getToken(host: string, clientId: string, clientSecret: string): Promise<string> {
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret })
  const res = await fetch(`${host}/oauth/token`, { method: 'POST', body })
  if (!res.ok) throw new Error(`Login Mobysuite falló: ${res.status}`)
  return ((await res.json()) as { accessToken: string }).accessToken
}

async function esAdmin(req: Request): Promise<boolean> {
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

function recorrer(valor: unknown, ruta: string, campos: Set<string>, conteos: Record<string, Record<string, number>>) {
  if (Array.isArray(valor)) {
    for (const v of valor) recorrer(v, ruta, campos, conteos)
    return
  }
  if (valor && typeof valor === 'object') {
    for (const [k, v] of Object.entries(valor)) recorrer(v, ruta ? `${ruta}.${k}` : k, campos, conteos)
    return
  }
  campos.add(ruta)
  if (!CLASIFICACION.test(ruta) || PERSONAL.test(ruta)) return
  if (typeof valor !== 'string' && typeof valor !== 'boolean') return
  const texto = String(valor).trim()
  // Se descarta todo lo que parezca un dato personal o texto libre
  if (!texto || texto.length > 60 || texto.includes('@') || /\d{6,}/.test(texto)) return
  const c = (conteos[ruta] ??= {})
  c[texto] = (c[texto] ?? 0) + 1
}

async function revisar(host: string, token: string, ruta: string) {
  try {
    const res = await fetch(`${host}${ruta}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) })
    if (!res.ok) return { respuesta: res.status, metodosPermitidos: res.headers.get('allow') }
    const json = await res.json() as unknown
    const pagina = (Array.isArray(json) ? {} : json) as { content?: unknown[]; totalElements?: number }
    const filas = Array.isArray(json) ? json : pagina.content ?? []
    const campos = new Set<string>()
    const conteos: Record<string, Record<string, number>> = {}
    recorrer(filas, '', campos, conteos)
    // Un campo con demasiados valores distintos no es una clasificación
    for (const k of Object.keys(conteos)) if (Object.keys(conteos[k]).length > 40) delete conteos[k]
    return {
      respuesta: res.status,
      total: pagina.totalElements ?? filas.length,
      revisados: filas.length,
      campos: [...campos].sort(),
      conteos,
    }
  } catch (err) {
    return { error: err instanceof Error ? err.name : 'Error desconocido' }
  }
}

export default async function handler(req: Request): Promise<Response> {
  if (!(await esAdmin(req))) return Response.json({ error: 'No autorizado' }, { status: 401 })

  const { MOBY_HOST, MOBY_CLIENT_ID, MOBY_CLIENT_SECRET } = process.env
  if (!MOBY_HOST || !MOBY_CLIENT_ID || !MOBY_CLIENT_SECRET) {
    return Response.json({ error: 'Integración Mobysuite no configurada en el servidor' }, { status: 500 })
  }

  try {
    const token = await getToken(MOBY_HOST, MOBY_CLIENT_ID, MOBY_CLIENT_SECRET)
    const [prospectos, cotizaciones, clientes] = await Promise.all([
      revisar(MOBY_HOST, token, CONSULTAS.prospectos),
      revisar(MOBY_HOST, token, CONSULTAS.cotizaciones),
      revisar(MOBY_HOST, token, CONSULTAS.clientes),
    ])
    return Response.json({ prospectos, cotizaciones, clientes })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Error desconocido' }, { status: 500 })
  }
}
