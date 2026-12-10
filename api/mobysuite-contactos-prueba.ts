import { createClient } from '@supabase/supabase-js'

export const config = { runtime: 'edge' }

// PRUEBA TEMPORAL (borrar al terminar): cómo vienen clasificados los contactos de un mes, SOLO CANTIDADES.
// Uso: GET /api/mobysuite-contactos-prueba?mes=2026-12&page=0

type Contacto = Record<string, unknown> & { media?: string | null; registrationDate?: string | number | null }
interface Prospecto { registrationDate?: string | number | null; contactEvents?: Contacto[] | null }

// Solo campos de clasificación; nunca los que puedan identificar a una persona
const CLASIFICA = /type|tipo|origin|origen|source|fuente|status|estado|categ|action|accion|channel|canal|media|event|direction|automatic|manual/i
const PERSONAL = /user|usuario|name|nombre|seller|vendedor|execut|ejecutiv|customer|client|prospect|comment|coment|note|nota|observ|message|mensaje|phone|telef|mail|correo|rut|dni|document|address|direcc|campaign|description|descrip/i

// Nunca devolver texto que pueda ser un dato personal
function limpio(texto: string | null | undefined, vacio: string): string {
  const t = (texto ?? '').trim()
  if (!t) return vacio
  return t.length > 100 || t.includes('@') || /\d{7,}/.test(t) ? 'OTROS' : t
}

// 'YYYY-MM-DD…' ordenable, o null. Acepta ISO, dd-mm-aaaa, dd/mm/aaaa y milisegundos
function fechaIso(fecha?: string | number | null): string | null {
  if (fecha === null || fecha === undefined || fecha === '') return null
  if (typeof fecha === 'number') {
    const d = new Date(fecha)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  if (/^\d{4}-\d{2}/.test(fecha)) return fecha
  const lat = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(.*)$/.exec(fecha)
  return lat ? `${lat[3]}-${lat[2].padStart(2, '0')}-${lat[1].padStart(2, '0')}${lat[4]}` : null
}

async function getToken(host: string, clientId: string, clientSecret: string): Promise<string> {
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret })
  const res = await fetch(`${host}/oauth/token`, { method: 'POST', body })
  if (!res.ok) throw new Error(`Login Mobysuite falló: ${res.status}`)
  return ((await res.json()) as { accessToken: string }).accessToken
}

// Solo ADMIN (1)
async function requireRol(req: Request): Promise<boolean> {
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  const auth = req.headers.get('Authorization')
  if (!url || !key || !auth?.startsWith('Bearer ')) return false
  const admin = createClient(url, key)
  const { data: { user }, error } = await admin.auth.getUser(auth.slice(7))
  if (error || !user) return false
  const { data: rolRow } = await admin.from('usuario_rol').select('rol').eq('usuario', user.id).maybeSingle()
  return [1].includes(rolRow?.rol as number)
}

const sumar = (m: Record<string, number>, k: string) => { m[k] = (m[k] ?? 0) + 1 }

export default async function handler(req: Request): Promise<Response> {
  if (!(await requireRol(req))) return Response.json({ error: 'No autorizado' }, { status: 401 })
  const q = new URL(req.url).searchParams
  const page = Number(q.get('page') ?? '0')
  const mes = q.get('mes') ?? ''
  if (!Number.isInteger(page) || page < 0 || !/^\d{4}-\d{2}$/.test(mes)) return Response.json({ error: 'Parámetros inválidos' }, { status: 400 })
  const { MOBY_HOST, MOBY_CLIENT_ID, MOBY_CLIENT_SECRET } = process.env
  if (!MOBY_HOST || !MOBY_CLIENT_ID || !MOBY_CLIENT_SECRET) return Response.json({ error: 'Sin configurar' }, { status: 500 })

  try {
    const token = await getToken(MOBY_HOST, MOBY_CLIENT_ID, MOBY_CLIENT_SECRET)
    const res = await fetch(`${MOBY_HOST}/v1/api/integrations/prospects/search?sort=fechaCreacion,desc&page=${page}&size=500`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(22000),
    })
    if (!res.ok) return Response.json({ error: `Mobysuite respondió ${res.status}` }, { status: 502 })
    const json = await res.json() as { content?: Prospecto[]; totalPages?: number }

    const campos = new Set<string>()
    const valores: Record<string, number> = {}
    const combos: Record<string, number> = {}
    const unicos: Record<string, number> = {}
    const unicosMedio: Record<string, number> = {}
    for (const p of json.content ?? []) {
      const todos = [...(p.contactEvents ?? [])].sort((a, b) => (fechaIso(a.registrationDate) ?? '9').localeCompare(fechaIso(b.registrationDate) ?? '9'))
      const delMes = todos.filter(c => fechaIso(c.registrationDate)?.startsWith(mes))
      if (!delMes.length) continue
      sumar(unicos, 'prospectos')
      sumar(unicos, fechaIso(p.registrationDate)?.startsWith(mes) ? 'registradosEnElMes' : 'registradosAntes')
      const medioDe = (c: Contacto) => limpio(c.media, 'Sin medio').toUpperCase()
      sumar(unicosMedio, 'primeroDelMes|' + medioDe(delMes[0]))
      sumar(unicosMedio, 'ultimoDelMes|' + medioDe(delMes[delMes.length - 1]))
      for (const m of new Set(delMes.map(medioDe))) sumar(unicosMedio, 'parMedio|' + m)
      for (const c of delMes) {
        const partes: string[] = []
        for (const [k, v] of Object.entries(c)) {
          campos.add(k)
          if (!CLASIFICA.test(k) || PERSONAL.test(k) || /date|fecha|media|^id$|Id$/.test(k)) continue
          const o = v as { name?: string; nombre?: string } | null
          const texto = typeof v === 'string' ? v : typeof v === 'boolean' ? String(v) : typeof v === 'object' && o ? o.name ?? o.nombre : undefined
          const t = limpio(texto, '-')
          partes.push(`${k}=${t}`)
          sumar(valores, `${k}=${t}`)
        }
        sumar(combos, partes.sort().join(' ; '))
      }
    }
    return Response.json({ paginas: json.totalPages ?? 0, campos: [...campos], valores, combos, unicos, unicosMedio })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Error desconocido' }, { status: 500 })
  }
}
