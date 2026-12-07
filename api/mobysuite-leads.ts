import { createClient } from '@supabase/supabase-js'

export const config = { runtime: 'edge' }

// Leads de Mobysuite (lista de clientes), SOLO CIFRAS: por mes de ingreso, origen y si llegó a cotizar.
// No devuelve ningún dato personal y no persiste nada. Se consulta una página por llamada.
// Uso: GET /api/mobysuite-leads?page=0

const TAMANO = 1000

interface MobyCliente {
  estado?: string | null          // Mobysuite guarda aquí el medio de llegada (a veces trae una ciudad)
  fechaIngreso?: string | number | null
  fechaUltimaCotizacion?: string | number | null
}

const DEPARTAMENTOS = new Set([
  'AMAZONAS', 'ANCASH', 'APURIMAC', 'AREQUIPA', 'AYACUCHO', 'CAJAMARCA', 'CALLAO', 'CUSCO', 'HUANCAVELICA',
  'HUANUCO', 'ICA', 'JUNIN', 'LA LIBERTAD', 'LAMBAYEQUE', 'LIMA', 'LORETO', 'MADRE DE DIOS', 'MOQUEGUA',
  'PASCO', 'PIURA', 'PUNO', 'SAN MARTIN', 'TACNA', 'TUMBES', 'UCAYALI',
])

function origenDe(estado?: string | null): string {
  const t = (estado ?? '').trim().toUpperCase()
  if (!t) return 'SIN ORIGEN'
  const sinTildes = t.normalize('NFD').replace(/[̀-ͯ]/g, '')
  if (DEPARTAMENTOS.has(sinTildes) || sinTildes.startsWith('REGION')) return 'SIN ORIGEN'
  // Nunca devolver texto que pueda ser un dato personal
  if (t.length > 40 || t.includes('@') || /\d{6,}/.test(t)) return 'OTROS'
  return t
}

// 'YYYY-MM' o null. Acepta ISO, dd-mm-aaaa, dd/mm/aaaa y milisegundos
function mesDe(fecha?: string | number | null): string | null {
  if (fecha === null || fecha === undefined || fecha === '') return null
  if (typeof fecha === 'number') {
    const d = new Date(fecha)
    return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 7)
  }
  const iso = /^(\d{4})-(\d{2})/.exec(fecha)
  if (iso) return `${iso[1]}-${iso[2]}`
  const lat = /^\d{1,2}[-/](\d{1,2})[-/](\d{4})/.exec(fecha)
  return lat ? `${lat[2]}-${lat[1].padStart(2, '0')}` : null
}

async function getToken(host: string, clientId: string, clientSecret: string): Promise<string> {
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret })
  const res = await fetch(`${host}/oauth/token`, { method: 'POST', body })
  if (!res.ok) throw new Error(`Login Mobysuite falló: ${res.status}`)
  return ((await res.json()) as { accessToken: string }).accessToken
}

// Solo ADMIN (1) y APROBADOR (9)
async function requireRol(req: Request): Promise<boolean> {
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  const auth = req.headers.get('Authorization')
  if (!url || !key || !auth?.startsWith('Bearer ')) return false
  const admin = createClient(url, key)
  const { data: { user }, error } = await admin.auth.getUser(auth.slice(7))
  if (error || !user) return false
  const { data: rolRow } = await admin.from('usuario_rol').select('rol').eq('usuario', user.id).maybeSingle()
  return [1, 9].includes(rolRow?.rol as number)
}

export default async function handler(req: Request): Promise<Response> {
  if (!(await requireRol(req))) return Response.json({ error: 'No autorizado' }, { status: 401 })

  const page = Number(new URL(req.url).searchParams.get('page') ?? '0')
  if (!Number.isInteger(page) || page < 0) return Response.json({ error: 'Página inválida' }, { status: 400 })

  const { MOBY_HOST, MOBY_CLIENT_ID, MOBY_CLIENT_SECRET } = process.env
  if (!MOBY_HOST || !MOBY_CLIENT_ID || !MOBY_CLIENT_SECRET) {
    return Response.json({ error: 'Integración Mobysuite no configurada en el servidor' }, { status: 500 })
  }

  try {
    const token = await getToken(MOBY_HOST, MOBY_CLIENT_ID, MOBY_CLIENT_SECRET)
    const res = await fetch(`${MOBY_HOST}/v1/api/integrations/customers/list-customers-pageable?page=${page}&size=${TAMANO}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(22000),
    })
    if (!res.ok) return Response.json({ error: `Mobysuite respondió ${res.status}` }, { status: 502 })
    const json = await res.json() as { content?: MobyCliente[]; totalElements?: number; totalPages?: number }
    const clientes = json.content ?? []

    const grupos = new Map<string, { mes: string | null; origen: string; leads: number; cotizaron: number }>()
    for (const c of clientes) {
      const mes = mesDe(c.fechaIngreso)
      const origen = origenDe(c.estado)
      const clave = `${mes}|${origen}`
      const g = grupos.get(clave) ?? { mes, origen, leads: 0, cotizaron: 0 }
      g.leads++
      if (c.fechaUltimaCotizacion) g.cotizaron++
      grupos.set(clave, g)
    }

    const total = json.totalElements ?? clientes.length
    return Response.json({
      total,
      paginas: json.totalPages ?? Math.ceil(total / TAMANO),
      revisados: clientes.length,
      grupos: [...grupos.values()],
    })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Error desconocido' }, { status: 500 })
  }
}
