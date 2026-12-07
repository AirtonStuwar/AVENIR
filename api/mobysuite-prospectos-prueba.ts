import { createClient } from '@supabase/supabase-js'

export const config = { runtime: 'edge' }

// CONSULTA DE PRUEBA (temporal): ¿la búsqueda de prospectos de Mobysuite trae el medio de llegada?
// Solo ADMIN. Es una búsqueda (la API la pide por POST) y devuelve nombres de campos y conteos, sin datos personales.
// Uso: GET /api/mobysuite-prospectos-prueba

const RUTA = '/v1/api/integrations/prospects/search?sort=fechaCreacion,desc&page=0&size=500'

// Solo se cuentan valores de campos de clasificación
const CLASIFICACION = /origin|media$|contactType|origen|medio|fuente|source|canal|channel|medium|campa|utm|portal|estado|status|etapa|proyecto|project/i
const PERSONAS = /user|usuario|owner|vendedor|ejecutivo|asesor/i
const DATO_PERSONAL = /rut|dni|mail|correo|phone|fono|celular|direcc|address|apellido|razon|calle/i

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
  const hoja = ruta.slice(ruta.lastIndexOf('.') + 1)
  if (!CLASIFICACION.test(ruta) || PERSONAS.test(ruta) || DATO_PERSONAL.test(hoja)) return
  if (typeof valor !== 'string' && typeof valor !== 'boolean') return
  const texto = String(valor).trim()
  if (!texto || texto.length > 60 || texto.includes('@') || /\d{6,}/.test(texto)) return
  const c = (conteos[ruta] ??= {})
  c[texto] = (c[texto] ?? 0) + 1
}

export default async function handler(req: Request): Promise<Response> {
  if (!(await esAdmin(req))) return Response.json({ error: 'No autorizado' }, { status: 401 })

  const { MOBY_HOST, MOBY_CLIENT_ID, MOBY_CLIENT_SECRET } = process.env
  if (!MOBY_HOST || !MOBY_CLIENT_ID || !MOBY_CLIENT_SECRET) {
    return Response.json({ error: 'Integración Mobysuite no configurada en el servidor' }, { status: 500 })
  }

  try {
    const token = await getToken(MOBY_HOST, MOBY_CLIENT_ID, MOBY_CLIENT_SECRET)
    const res = await fetch(`${MOBY_HOST}${RUTA}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(22000),
    })
    if (!res.ok) return Response.json({ respuesta: res.status, detalle: (await res.text()).slice(0, 300) })
    const json = await res.json() as unknown
    const pagina = (Array.isArray(json) ? {} : json) as { content?: unknown[]; totalElements?: number }
    const filas = Array.isArray(json) ? json : pagina.content ?? []
    const campos = new Set<string>()
    const conteos: Record<string, Record<string, number>> = {}
    recorrer(filas, '', campos, conteos)
    for (const k of Object.keys(conteos)) if (Object.keys(conteos[k]).length > 40) delete conteos[k]
    return Response.json({
      respuesta: res.status,
      total: pagina.totalElements ?? filas.length,
      revisados: filas.length,
      campos: [...campos].sort(),
      conteos,
    })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Error desconocido' }, { status: 500 })
  }
}
