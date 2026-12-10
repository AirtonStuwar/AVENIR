import { createClient } from '@supabase/supabase-js'

export const config = { runtime: 'edge' }

// PRUEBA TEMPORAL (borrar al terminar): cómo vienen clasificados los contactos de un mes, SOLO CANTIDADES.
// Uso: GET /api/mobysuite-contactos-prueba?mes=2026-12&page=0

type Contacto = Record<string, unknown> & { media?: string | null; registrationDate?: string | number | null }
interface Prospecto { registrationDate?: string | number | null; contactEvents?: Contacto[] | null }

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

    // Cuenta por tipo de contacto y por medio con distintas reglas para descartar repetidos
    const v: Record<string, number> = {}
    for (const [i, p] of (json.content ?? []).entries()) {
      const delMes = (p.contactEvents ?? []).filter(c => fechaIso(c.registrationDate)?.startsWith(mes))
      const vistos = new Set<string>()
      for (const c of delMes) {
        const tipo = limpio(c.contactType as string | undefined, '')
        if (!tipo) continue
        const medio = limpio(c.media, 'Sin medio').toUpperCase()
        const fecha = fechaIso(c.registrationDate) ?? ''
        const origen = limpio(c.origin as string | undefined, '')
        const reglas: Record<string, string | null> = {
          todos: null,
          porContactEventId: `${c.contactEventId}`,
          porEventId: `${i}|${c.eventId}`,
          porFechaHora: `${i}|${fecha}|${tipo}`,
          porDia: `${i}|${fecha.slice(0, 10)}|${tipo}|${medio}`,
        }
        for (const [regla, clave] of Object.entries(reglas)) {
          for (const filtro of origen ? ['conTipo', 'conOrigen'] : ['conTipo']) {
            const r = `${filtro}.${regla}`
            if (clave !== null) {
              if (vistos.has(`${r}#${clave}`)) continue
              vistos.add(`${r}#${clave}`)
            }
            sumar(v, `${r}|tipo|${tipo}`)
            sumar(v, `${r}|medio|${medio}`)
            sumar(v, `${r}|total`)
          }
        }
      }
    }
    return Response.json({ paginas: json.totalPages ?? 0, v })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Error desconocido' }, { status: 500 })
  }
}
