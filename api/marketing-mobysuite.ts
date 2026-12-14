import { createClient } from '@supabase/supabase-js'

export const config = { runtime: 'edge' }

// Datos reales de Mobysuite para el dashboard de marketing, desde diciembre 2026. Solo lectura, no guarda nada.
// No devuelve nombres, documentos, teléfonos ni correos: solo cifras e identificadores para no contar dos veces al mismo cliente
// (del documento solo sale una huella con clave secreta del servidor, que no se puede revertir).
//   ?fuente=contratos                      separaciones y ventas (departamentos) y lista de minutas
//   ?fuente=cotizaciones&page=N            clientes cotizados por mes y proyecto
//   ?fuente=prospectos&page=N              captaciones, medios y visitas; con POST y las claves de clientes en el cuerpo, su medio y campaña

const DESDE = '2026-12'
const TAM_COTIZACIONES = 200
const TAM_PROSPECTOS = 500
// ids de proyecto en Mobysuite
const PROYECTOS: Record<number, string> = { 4: 'MIXXO', 5: 'COSTAZUL', 6: 'PARKVIEW', 7: 'PARQUE FÁTIMA', 9: 'TINTO' }

interface Contacto {
  contactProjectName?: string | null
  contactType?: string | null
  origin?: string | null
  media?: string | null
  campaign?: string | null
  source?: string | null
  registrationDate?: string | number | null
}
interface Prospecto {
  customerId?: number | null
  customerRut?: string | null
  projectName?: string | null
  contactEvents?: Contacto[] | null
}
interface Cotizacion { idProyecto?: number; fechaCotizacion?: string | number; cliente?: { id?: number } }
interface Contrato {
  fechaReserva?: string | number | null
  fechaPromesa?: string | number | null
  cliente?: { id?: number; rut?: string | null }
  bienes?: { tipoBien?: string; eliminadoContrato?: boolean }[]
}

const norm = (t?: string | null) => (t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase()

const proyectoDe = (nombre?: string | null): string | null => {
  const n = norm(nombre)
  return Object.values(PROYECTOS).find(p => norm(p) === n || norm(p).replace(' ', '') === n.replace(' ', '')) ?? null
}

// Fecha 'YYYY-MM-DD' en hora de Lima (UTC-5)
function diaLima(v?: string | number | null): string | null {
  if (v === null || v === undefined || v === '') return null
  let d: Date
  if (typeof v === 'number') d = new Date(v)
  else if (/^\d{4}-\d{2}-\d{2}T/.test(v)) d = new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(v) ? v : `${v}Z`)
  else if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10)
  else {
    const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(v)
    return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null
  }
  return Number.isNaN(d.getTime()) ? null : new Date(d.getTime() - 5 * 3600 * 1000).toISOString().slice(0, 10)
}

// Canales de la hoja de metas
function canal(media?: string | null): string {
  const m = norm(media)
  if (m === 'FACEBOOK' || m === 'INSTAGRAM') return 'META'
  if (m.startsWith('NEXO')) return 'NEXO'
  if (m.startsWith('WEB')) return 'WEB'
  if (m.startsWith('ASISTENTE IA')) return 'ASISTENTE IA'
  if (m.startsWith('ACTIVACION')) return 'ACTIVACIONES'
  if (m.startsWith('CORREDOR')) return 'CORREDORES'
  if (m.startsWith('REFERIDO')) return 'REFERIDOS'
  return ['GOOGLE', 'CERCO', 'PANELES', 'FERIA'].includes(m) ? m : 'OTROS'
}

// Texto de medio o campaña, nunca algo que parezca un dato personal
function limpio(t?: string | null): string {
  const s = (t ?? '').trim()
  return s.length > 100 || s.includes('@') || /\d{7,}/.test(s) ? '' : s
}

// Claves para reconocer al mismo cliente en contratos y prospectos: id interno y huella del documento
async function clavesCliente(secreto: string, id?: number | null, rut?: string | null): Promise<string[]> {
  const claves = id ? [`i${id}`] : []
  const doc = (rut ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase()
  if (doc.length >= 7) {
    const cod = new TextEncoder()
    const llave = await crypto.subtle.importKey('raw', cod.encode(secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const h = await crypto.subtle.sign('HMAC', llave, cod.encode(doc))
    claves.push(`h${[...new Uint8Array(h)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('')}`)
  }
  return claves
}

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

export default async function handler(req: Request): Promise<Response> {
  if (!(await requireRol(req))) return Response.json({ error: 'No autorizado' }, { status: 401 })

  const params = new URL(req.url).searchParams
  const fuente = params.get('fuente')
  const page = Number(params.get('page') ?? '0')
  if (!Number.isInteger(page) || page < 0) return Response.json({ error: 'Página inválida' }, { status: 400 })

  const { MOBY_HOST, MOBY_CLIENT_ID, MOBY_CLIENT_SECRET } = process.env
  if (!MOBY_HOST || !MOBY_CLIENT_ID || !MOBY_CLIENT_SECRET) {
    return Response.json({ error: 'Integración Mobysuite no configurada en el servidor' }, { status: 500 })
  }

  try {
    const token = await getToken(MOBY_HOST, MOBY_CLIENT_ID, MOBY_CLIENT_SECRET)
    const base = `${MOBY_HOST}/v1/api/integrations`
    const pedir = async <T>(url: string, init?: RequestInit): Promise<T> => {
      const res = await fetch(url, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(22000),
      })
      if (!res.ok) throw new Error(`Mobysuite respondió ${res.status}`)
      return res.json() as Promise<T>
    }
    type Pagina<T> = { content?: T[]; totalPages?: number } | T[]
    const contenido = <T>(j: Pagina<T>) => (Array.isArray(j) ? j : j.content ?? [])
    const paginas = <T>(j: Pagina<T>) => (Array.isArray(j) ? 1 : j.totalPages ?? 1)

    if (fuente === 'contratos') {
      const cifras: { mes: string; p: string; indicador: 'Separaciones' | 'Ventas'; n: number }[] = []
      const minutas: { p: string; date: string; claves: string[] }[] = []
      const porProyecto = await Promise.all(Object.entries(PROYECTOS).map(async ([id, p]) =>
        ({ p, contratos: contenido(await pedir<Pagina<Contrato>>(`${base}/contracts?project=${id}`)) })))
      for (const { p, contratos } of porProyecto) {
        for (const c of contratos) {
          const departamentos = (c.bienes ?? []).filter(b => norm(b.tipoBien) === 'DEPARTAMENTO' && !b.eliminadoContrato).length
          if (!departamentos) continue
          for (const [fecha, indicador] of [[c.fechaReserva, 'Separaciones'], [c.fechaPromesa, 'Ventas']] as const) {
            const dia = diaLima(fecha)
            if (!dia || dia.slice(0, 7) < DESDE) continue
            cifras.push({ mes: dia.slice(0, 7), p, indicador, n: departamentos })
            if (indicador === 'Ventas') {
              const claves = await clavesCliente(MOBY_CLIENT_SECRET, c.cliente?.id, c.cliente?.rut)
              for (let i = 0; i < departamentos; i++) minutas.push({ p, date: dia, claves })
            }
          }
        }
      }
      return Response.json({ cifras, minutas })
    }

    if (fuente === 'cotizaciones') {
      const json = await pedir<Pagina<Cotizacion>>(`${base}/quotes?page=${page}&size=${TAM_COTIZACIONES}`)
      const clientes: { mes: string; p: string; cliente: number }[] = []
      for (const q of contenido(json)) {
        const dia = diaLima(q.fechaCotizacion)
        const p = PROYECTOS[q.idProyecto ?? 0]
        if (dia && p && q.cliente?.id && dia.slice(0, 7) >= DESDE) clientes.push({ mes: dia.slice(0, 7), p, cliente: q.cliente.id })
      }
      return Response.json({ paginas: paginas(json), clientes })
    }

    if (fuente === 'prospectos') {
      const pedidas = new Set((req.method === 'POST' ? await req.text() : '').split(',').filter(Boolean))
      const json = await pedir<Pagina<Prospecto>>(`${base}/prospects/search?sort=fechaCreacion,desc&page=${page}&size=${TAM_PROSPECTOS}`, { method: 'POST', body: '{}' })
      const grupos = new Map<string, { mes: string; p: string; canal: string; captaciones: number; visitas: number }>()
      const grupo = (mes: string, p: string, c: string) => {
        const k = `${mes}|${p}|${c}`
        let g = grupos.get(k)
        if (!g) grupos.set(k, (g = { mes, p, canal: c, captaciones: 0, visitas: 0 }))
        return g
      }
      const atribucion: { claves: string[]; p: string | null; fecha: string; medio: string; campana: string; source: string }[] = []

      for (const x of contenido(json)) {
        if (norm(x.projectName) === 'MARCHA BLANCA') continue
        const contactos = [...(x.contactEvents ?? [])].sort((a, b) => String(diaLima(a.registrationDate) ?? '9').localeCompare(String(diaLima(b.registrationDate) ?? '9')))
        const p = proyectoDe(x.projectName)

        if (pedidas.size) {
          const claves = await clavesCliente(MOBY_CLIENT_SECRET, x.customerId, x.customerRut)
          if (claves.some(k => pedidas.has(k))) {
            const conMedio = contactos.find(c => c.media?.trim())
            const conCampana = contactos.find(c => c.campaign?.trim())
            atribucion.push({
              claves, p, fecha: diaLima(contactos[0]?.registrationDate) ?? '',
              medio: limpio(conMedio?.media), campana: limpio(conCampana?.campaign), source: limpio(conCampana?.source),
            })
          }
        }

        if (!p) continue
        // Igual que Leads: un cliente por mes, con el medio de su primera llegada; sin importaciones ni seguimientos
        const captados = new Set<string>()
        const visitaron = new Set<string>()
        for (const c of contactos) {
          const mes = diaLima(c.registrationDate)?.slice(0, 7)
          if (!mes || mes < DESDE || norm(c.origin) === 'IMPORTACION' || norm(c.contactProjectName) === 'MARCHA BLANCA') continue
          if (c.contactType?.trim() && c.origin?.trim() && !captados.has(mes)) {
            captados.add(mes)
            grupo(mes, p, canal(c.media)).captaciones++
          }
          if (norm(c.contactType) === 'VISITA' && !visitaron.has(mes)) {
            visitaron.add(mes)
            grupo(mes, p, canal(c.media)).visitas++
          }
        }
      }
      return Response.json({ paginas: paginas(json), grupos: [...grupos.values()], atribucion })
    }

    return Response.json({ error: 'Fuente inválida' }, { status: 400 })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Error desconocido' }, { status: 500 })
  }
}
