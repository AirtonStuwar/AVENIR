import { createClient } from '@supabase/supabase-js'

export const config = { runtime: 'edge' }

// SONDA TEMPORAL (borrar después de verificar los contactos de noviembre).
// Solo ADMIN. Devuelve, por cada contacto con tipo y origen cuya fecha cae cerca del mes pedido,
// SOLO: fecha/hora (UTC y Lima), proyecto, medio, tipo, origen y un número de prospecto para detectar repetidos.
// Nunca devuelve nombres, teléfonos ni correos. No persiste nada.
// Uso: GET /api/mobysuite-leads-sonda?page=0&mes=2026-11

const TAMANO = 500
const PROYECTOS_EXCLUIDOS = ['MARCHA BLANCA']

type Raw = Record<string, unknown>

function limpio(v: unknown, vacio: string): string {
  const t = (typeof v === 'string' ? v : '').trim()
  if (!t) return vacio
  return t.length > 100 || t.includes('@') || /\d{7,}/.test(t) ? 'OTROS' : t
}

// Devuelve la fecha en UTC (ISO) y si venía con zona horaria. Sin zona se toma tal cual (hora local ya).
function fechaInfo(v: unknown): { utc: string | null; conZona: boolean; lima: string | null } {
  if (v === null || v === undefined || v === '') return { utc: null, conZona: false, lima: null }
  let d: Date | null = null
  let conZona = false
  if (typeof v === 'number') { d = new Date(v); conZona = true }
  else if (typeof v === 'string') {
    if (/^\d{4}-\d{2}/.test(v)) {
      conZona = /(Z|[+-]\d{2}:?\d{2})$/.test(v)
      d = new Date(conZona ? v : `${v}Z`)
    } else {
      const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(.*)$/.exec(v)
      if (m) d = new Date(`${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}T00:00:00Z`)
    }
  }
  if (!d || Number.isNaN(d.getTime())) return { utc: null, conZona: false, lima: null }
  const lima = new Date(d.getTime() - 5 * 3600 * 1000).toISOString()
  return { utc: d.toISOString(), conZona, lima }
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
  const page = Number(params.get('page') ?? '0')
  const mes = params.get('mes') ?? ''
  if (!Number.isInteger(page) || page < 0 || !/^\d{4}-\d{2}$/.test(mes)) return Response.json({ error: 'Parámetros inválidos' }, { status: 400 })

  const { MOBY_HOST, MOBY_CLIENT_ID, MOBY_CLIENT_SECRET } = process.env
  if (!MOBY_HOST || !MOBY_CLIENT_ID || !MOBY_CLIENT_SECRET) {
    return Response.json({ error: 'Integración Mobysuite no configurada en el servidor' }, { status: 500 })
  }

  // Ventana amplia (mes anterior, mes y siguiente) para ver los contactos del borde por zona horaria
  const [a, m] = mes.split('-').map(Number)
  const ini = new Date(Date.UTC(a, m - 1, 1) - 2 * 86400000).toISOString()
  const fin = new Date(Date.UTC(a, m, 1) + 2 * 86400000).toISOString()

  try {
    const token = await getToken(MOBY_HOST, MOBY_CLIENT_ID, MOBY_CLIENT_SECRET)
    const res = await fetch(`${MOBY_HOST}/v1/api/integrations/prospects/search?sort=fechaCreacion,desc&page=${page}&size=${TAMANO}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(22000),
    })
    if (!res.ok) return Response.json({ error: `Mobysuite respondió ${res.status}` }, { status: 502 })
    const json = await res.json() as { content?: Raw[]; totalElements?: number; totalPages?: number }
    const prospectos = json.content ?? []

    const filas: Array<Record<string, unknown>> = []
    const camposContacto = new Set<string>()
    let excluidosMarcha = 0
    let sinFecha = 0

    prospectos.forEach((p, i) => {
      if (PROYECTOS_EXCLUIDOS.includes(String(p.projectName ?? '').trim().toUpperCase())) { excluidosMarcha++; return }
      const eventos = Array.isArray(p.contactEvents) ? p.contactEvents as Raw[] : []
      const idP = typeof p.id === 'number' || typeof p.id === 'string' ? String(p.id) : `${page}-${i}`
      const regP = fechaInfo(p.registrationDate)
      for (const c of eventos) {
        Object.keys(c).forEach(k => camposContacto.add(k))
        const tipo = typeof c.contactType === 'string' ? c.contactType.trim() : ''
        const origen = typeof c.origin === 'string' ? c.origin.trim() : ''
        if (!tipo || !origen) continue
        const f = fechaInfo(c.registrationDate)
        if (!f.utc) { sinFecha++; continue }
        if (f.utc < ini || f.utc > fin) continue
        filas.push({
          p: idP,
          utc: f.utc,
          lima: f.lima,
          conZona: f.conZona,
          proyectoProspecto: limpio(p.projectName, 'Sin proyecto'),
          proyectoContacto: limpio(c.contactProjectName ?? c.projectName, ''),
          medio: limpio(c.media, 'Sin medio').toUpperCase(),
          tipo: limpio(tipo, ''),
          origen: limpio(origen, ''),
          prospectoRegistroLima: regP.lima,
        })
      }
    })

    const total = json.totalElements ?? prospectos.length
    return Response.json({
      total,
      paginas: json.totalPages ?? Math.ceil(total / TAMANO),
      revisados: prospectos.length,
      excluidosMarcha,
      sinFecha,
      camposContacto: [...camposContacto].sort(),
      filas,
    })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Error desconocido' }, { status: 500 })
  }
}
