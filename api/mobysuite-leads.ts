import { createClient } from '@supabase/supabase-js'

export const config = { runtime: 'edge' }

// Leads de Mobysuite (prospectos), SOLO CIFRAS por mes, proyecto, medio y campaña:
// leads nuevos (por fecha de registro del prospecto, y si llegó a cotizar) y contactos (clientes que llegaron, una vez por mes).
// No devuelve ningún dato personal y no persiste nada. Se consulta una página por llamada.
// La API de Mobysuite pide la búsqueda por POST; no crea ni modifica nada.
// Uso: GET /api/mobysuite-leads?page=0

const TAMANO = 500
// Proyectos de Mobysuite que la empresa no usa: sus prospectos no se cuentan
const PROYECTOS_EXCLUIDOS = ['MARCHA BLANCA']

interface MobyContacto {
  contactProjectName?: string | null
  contactType?: string | null
  origin?: string | null
  media?: string | null
  campaign?: string | null
  registrationDate?: string | number | null
}
interface MobyProspecto {
  projectName?: string | null
  registrationDate?: string | number | null
  numberOfQuotes?: number | null
  contactEvents?: MobyContacto[] | null
}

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

// Mes ('YYYY-MM') en hora de Lima (UTC-5). Mobysuite guarda las fechas en UTC: sin esta conversión, un contacto de la noche
// del último día del mes se cuenta en el mes siguiente. Las fechas sin hora (dd-mm-aaaa) se toman tal cual.
function mesLima(fecha?: string | number | null): string | null {
  if (fecha === null || fecha === undefined || fecha === '') return null
  let d: Date | null = null
  if (typeof fecha === 'number') d = new Date(fecha)
  else if (/^\d{4}-\d{2}/.test(fecha)) d = new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(fecha) ? fecha : `${fecha}Z`)
  else return fechaIso(fecha)?.slice(0, 7) ?? null
  if (Number.isNaN(d.getTime())) return null
  return new Date(d.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 7)
}

// Mayúsculas y sin tildes, para comparar textos
const norm = (t?: string | null) => (t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase()

async function getToken(host: string, clientId: string, clientSecret: string): Promise<string> {
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret })
  const res = await fetch(`${host}/oauth/token`, { method: 'POST', body })
  if (!res.ok) throw new Error(`Login Mobysuite falló: ${res.status}`)
  return ((await res.json()) as { accessToken: string }).accessToken
}

// ADMIN (1), APROBADOR (9) y usuarios de las áreas Marketing o Comercial (igual que features/marketing/utils/acceso.ts)
async function requireRol(req: Request): Promise<boolean> {
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  const auth = req.headers.get('Authorization')
  if (!url || !key || !auth?.startsWith('Bearer ')) return false
  const admin = createClient(url, key)
  const { data: { user }, error } = await admin.auth.getUser(auth.slice(7))
  if (error || !user) return false
  const { data: rolRow } = await admin.from('usuario_rol').select('rol').eq('usuario', user.id).maybeSingle()
  if ([1, 9].includes(rolRow?.rol as number)) return true
  const { data: suyas } = await admin.from('area_usuario').select('area_id').eq('usuario_id', user.id).eq('estado', 1)
  const ids = (suyas ?? []).map(a => a.area_id as number)
  if (!ids.length) return false
  const { data: areas } = await admin.from('area').select('nombre').in('id', ids)
  return (areas ?? []).some(a => ['Marketing', 'Comercial'].includes(a.nombre as string))
}

type Grupo = { mes: string | null; proyecto: string; medio: string; campana: string; leads: number; cotizaron: number; contactos: number }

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
    const res = await fetch(`${MOBY_HOST}/v1/api/integrations/prospects/search?sort=fechaCreacion,desc&page=${page}&size=${TAMANO}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(22000),
    })
    if (!res.ok) return Response.json({ error: `Mobysuite respondió ${res.status}` }, { status: 502 })
    const json = await res.json() as { content?: MobyProspecto[]; totalElements?: number; totalPages?: number }
    const prospectos = json.content ?? []

    const grupos = new Map<string, Grupo>()
    const grupoDe = (mes: string | null, proyecto: string, medio: string, campana: string): Grupo => {
      const clave = JSON.stringify([mes, proyecto, medio, campana])
      let g = grupos.get(clave)
      if (!g) {
        g = { mes, proyecto, medio, campana, leads: 0, cotizaron: 0, contactos: 0 }
        grupos.set(clave, g)
      }
      return g
    }
    const mesDe = mesLima
    const medioDe = (texto?: string | null) => limpio(texto, 'Sin medio').toUpperCase()

    for (const p of prospectos) {
      if (PROYECTOS_EXCLUIDOS.includes((p.projectName ?? '').trim().toUpperCase())) continue
      // El medio y la campaña de un lead son los de su primer contacto que los tenga
      const contactos = [...(p.contactEvents ?? [])].sort((a, b) => (fechaIso(a.registrationDate) ?? '9').localeCompare(fechaIso(b.registrationDate) ?? '9'))
      const proyecto = limpio(p.projectName, 'Sin proyecto')
      const medio = medioDe(contactos.find(c => c.media?.trim())?.media)
      const campana = limpio(contactos.find(c => c.campaign?.trim())?.campaign, '')
      const g = grupoDe(mesDe(p.registrationDate), proyecto, medio, campana)
      g.leads++
      if ((p.numberOfQuotes ?? 0) > 0) g.cotizaron++
      // Contactos como el reporte de Mobysuite: cada cliente una vez por mes, con el medio de su primera llegada
      // (con tipo y origen; los seguimientos no cuentan). La campaña puede venir solo en una repetición del mismo mes.
      const llegadas = new Map<string | null, { medio: string; campana: string }>()
      for (const c of contactos) {
        if (!c.contactType?.trim() || !c.origin?.trim()) continue
        // Como el reporte de Mobysuite: no cuentan los contactos cargados por importación ni los del proyecto sin uso
        if (norm(c.origin) === 'IMPORTACION' || PROYECTOS_EXCLUIDOS.includes(norm(c.contactProjectName))) continue
        const mes = mesDe(c.registrationDate)
        const previo = llegadas.get(mes)
        if (!previo) llegadas.set(mes, { medio: medioDe(c.media), campana: limpio(c.campaign, '') })
        else if (!previo.campana) previo.campana = limpio(c.campaign, '')
      }
      for (const [mes, l] of llegadas) grupoDe(mes, proyecto, l.medio, l.campana).contactos++
    }

    const total = json.totalElements ?? prospectos.length
    return Response.json({
      total,
      paginas: json.totalPages ?? Math.ceil(total / TAMANO),
      revisados: prospectos.length,
      grupos: [...grupos.values()],
    })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Error desconocido' }, { status: 500 })
  }
}
