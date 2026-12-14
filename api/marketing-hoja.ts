import { createClient } from '@supabase/supabase-js'

export const config = { runtime: 'edge' }

// Lee la hoja de Drive "METAS COMERCIALES" (visible con el enlace) y devuelve metas, resultados y medios
// por proyecto y mes. Solo lectura, no guarda nada. La fuente oficial es la matriz de la pestaña "RESUMEN 2"
// (confirmado por Marketing); las pestañas mensuales no se leen.
// Uso: GET /api/marketing-hoja

const HOJA = 'https://docs.google.com/spreadsheets/d/1RBVsqgaau46MRoUfoovQ3GuKgOPHtvmn/htmlview'
const PESTANA = 'RESUMEN 2'
const MESES: Record<string, number> = {
  ENERO: 1, FEBRERO: 2, MARZO: 3, ABRIL: 4, MAYO: 5, JUNIO: 6, JULIO: 7, AGOSTO: 8,
  SETIEMBRE: 9, SEPTIEMBRE: 9, OCTUBRE: 10, NOVIEMBRE: 11, DICIEMBRE: 12,
}
const KPIS: Record<string, string> = { CAPTACIONES: 'Captaciones', PROFORMAS: 'Proformas', VISITAS: 'Visitas', SEPARACIONES: 'Separaciones', CAIDAS: 'Caídas', VENTAS: 'Ventas' }
const MEDIOS: Record<string, string> = {
  META: 'META', GOOGLE: 'GOOGLE', NEXO: 'NEXO', WEB: 'WEB', 'WEB AVENIR': 'WEB', CERCO: 'CERCO', PANELES: 'PANELES',
  ACTIVACIONES: 'ACTIVACIONES', FERIA: 'FERIA', CORREDORES: 'CORREDORES', REFERIDOS: 'REFERIDOS', OTROS: 'OTROS',
}

interface Registro {
  p: string; y: number; m: number
  real: Record<string, number>
  goal: Record<string, number>
  channels: Record<string, number>
}

const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase()

// Solo los 5 proyectos del dashboard
function proyecto(t: string): string | null {
  const n = norm(t)
  if (n === 'MIXXO') return 'MIXXO'
  if (n === 'COSTAZUL') return 'COSTAZUL'
  if (n === 'PARKVIEW' || n === 'PARK VIEW') return 'PARKVIEW'
  if (n === 'PARQUE FATIMA') return 'PARQUE FÁTIMA'
  if (n === 'TINTO') return 'TINTO'
  return null
}

const texto = (html: string) => html
  .replace(/<br\s*\/?>/g, ' ').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (_, c) => String.fromCharCode(Number(c)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
  .trim()

// Tabla HTML → cuadrícula, respetando celdas combinadas
function cuadricula(html: string): string[][] {
  const grid: string[][] = []
  let r = 0
  for (const fila of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)) {
    const actual = (grid[r] ??= [])
    let c = 0
    for (const celda of fila[1].matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/g)) {
      while (actual[c] !== undefined) c++
      const rs = Number(/rowspan="(\d+)"/.exec(celda[1])?.[1] ?? 1)
      const cs = Number(/colspan="(\d+)"/.exec(celda[1])?.[1] ?? 1)
      for (let i = 0; i < rs; i++) for (let j = 0; j < cs; j++) (grid[r + i] ??= [])[c + j] = i || j ? '' : texto(celda[2])
      c += cs
    }
    r++
  }
  return grid.map(f => Array.from(f ?? [], v => v ?? ''))
}

function numero(t: string | undefined): number | null {
  const s = (t ?? '').replace(/,/g, '').trim()
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null
}

interface Columna { i: number; y: number; m: number }

// La matriz tiene un bloque por proyecto (indicadores y medios), con una columna por mes.
// La fila de cabecera trae los años y la siguiente los meses; las columnas "TOTAL" se ignoran.
export function leerMatriz(html: string): Registro[] {
  const registros = new Map<string, Registro>()
  let modo: 'kpi' | 'medios' | null = null
  let p: string | null = null
  let col = 0
  let kpi = ''
  let anios = new Map<number, number>()
  let columnas: Columna[] = []

  const registro = (y: number, m: number) => {
    const clave = `${p}|${y}|${m}`
    let r = registros.get(clave)
    if (!r) registros.set(clave, r = { p: p!, y, m, real: {}, goal: {}, channels: {} })
    return r
  }

  for (const fila of cuadricula(html)) {
    const cabecera = fila.findIndex(v => /^KPIS?$/.test(norm(v)) || norm(v).startsWith('MEDIO DE'))
    if (cabecera > 0) {
      modo = norm(fila[cabecera]).startsWith('MEDIO') ? 'medios' : 'kpi'
      col = cabecera
      p = proyecto(fila[cabecera - 1])
      kpi = ''
      columnas = []
      anios = new Map(fila.flatMap((v, i) => i > col && /^20\d\d$/.test(v) ? [[i, Number(v)] as [number, number]] : []))
      continue
    }
    if (!p || !modo) continue
    if (!columnas.length) {
      let y = 0
      fila.forEach((v, i) => {
        y = anios.get(i) ?? y
        const m = MESES[norm(v)]
        if (y && m && i > col) columnas.push({ i, y, m })
      })
      continue
    }
    if (modo === 'medios') {
      const nombre = norm(fila[col] ?? '')
      if (nombre === 'TOTAL' || norm(fila[col - 1] ?? '') === 'TOTAL') { modo = null; continue }
      const medio = MEDIOS[nombre]
      if (!medio) continue
      for (const c of columnas) {
        const v = numero(fila[c.i])
        if (v !== null) { const r = registro(c.y, c.m); r.channels[medio] = (r.channels[medio] ?? 0) + v }
      }
    } else {
      kpi = KPIS[norm(fila[col - 1] ?? '')] ?? kpi
      const tipo = norm(fila[col] ?? '')
      if (!kpi || (tipo !== 'REAL' && tipo !== 'OBJETIVO')) continue
      for (const c of columnas) {
        const v = numero(fila[c.i])
        if (v !== null) { const r = registro(c.y, c.m); (tipo === 'REAL' ? r.real : r.goal)[kpi] = v }
      }
    }
  }
  // Los meses sin ningún dato (todo en cero o vacío) no se muestran
  return [...registros.values()].filter(r => [r.real, r.goal, r.channels].some(o => Object.values(o).some(v => v !== 0)))
}

export function buscarPestana(indice: string): string | null {
  for (const [, nombre, gid] of indice.matchAll(/items\.push\(\{name: "([^"]+)"[^}]*?gid: "(\d+)"/g)) {
    if (norm(nombre) === PESTANA) return gid
  }
  return null
}

async function leerUrl(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) })
  if (!res.ok) throw new Error(`No se pudo leer la hoja (${res.status}). Revisa que siga compartida con el enlace.`)
  return res.text()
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
  try {
    const gid = buscarPestana(await leerUrl(HOJA))
    if (!gid) throw new Error(`La hoja no tiene la pestaña "${PESTANA}" o dejó de estar compartida con el enlace.`)
    const filas = leerMatriz(await leerUrl(`${HOJA}/sheet?headers=true&gid=${gid}`))
    if (!filas.length) throw new Error(`No se pudo leer la matriz de "${PESTANA}". Revisa que no haya cambiado su diseño.`)
    return Response.json({ filas, avisos: [] })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Error desconocido' }, { status: 500 })
  }
}
