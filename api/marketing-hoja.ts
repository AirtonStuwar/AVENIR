import { createClient } from '@supabase/supabase-js'

export const config = { runtime: 'edge' }

// Lee la hoja de Drive "METAS COMERCIALES" (visible con el enlace) y devuelve metas, resultados y medios
// por proyecto y mes. Solo lectura, no guarda nada. Una pestaña "REPORTE-<MES><AA>" por mes.
// Uso: GET /api/marketing-hoja

const HOJA = 'https://docs.google.com/spreadsheets/d/1RBVsqgaau46MRoUfoovQ3GuKgOPHtvmn/htmlview'
const MESES: Record<string, number> = { ENE: 1, FEB: 2, MAR: 3, ABR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, SET: 9, SEP: 9, OCT: 10, NOV: 11, DIC: 12 }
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

// Valor de la fila: la columna TOTAL; si está vacía, la suma de las semanas
function valor(fila: string[], desde: number, total: number): number | null {
  const t = numero(fila[total])
  if (t !== null) return t
  const semanas = fila.slice(desde + 1, total).map(numero).filter((v): v is number => v !== null)
  return semanas.length ? semanas.reduce((a, b) => a + b, 0) : null
}

export function leerMes(html: string, y: number, m: number): Registro[] {
  const registros = new Map<string, Registro>()
  let modo: 'kpi' | 'medios' | null = null
  let actual: Registro | null = null
  let col = 0
  let total = 0
  let kpi = ''

  for (const fila of cuadricula(html)) {
    const cabecera = fila.findIndex(v => /^KPIS?$/.test(norm(v)) || norm(v).startsWith('MEDIO DE'))
    if (cabecera > 0) {
      modo = norm(fila[cabecera]).startsWith('MEDIO') ? 'medios' : 'kpi'
      col = cabecera
      total = fila.findIndex((v, i) => i > cabecera && norm(v) === 'TOTAL')
      const p = proyecto(fila[cabecera - 1])
      actual = null
      kpi = ''
      if (p && total > 0) {
        actual = registros.get(p) ?? { p, y, m, real: {}, goal: {}, channels: {} }
        registros.set(p, actual)
      }
      continue
    }
    if (!actual || !modo) continue
    if (modo === 'medios') {
      const nombre = norm(fila[col] ?? '')
      if (nombre === 'TOTAL' || norm(fila[col - 1] ?? '') === 'TOTAL') { modo = null; continue }
      const medio = MEDIOS[nombre]
      const v = medio ? valor(fila, col, total) : null
      if (medio && v !== null) actual.channels[medio] = (actual.channels[medio] ?? 0) + v
    } else {
      kpi = KPIS[norm(fila[col - 1] ?? '')] ?? kpi
      const tipo = norm(fila[col] ?? '')
      if (!kpi || (tipo !== 'REAL' && tipo !== 'OBJETIVO')) continue
      const v = valor(fila, col, total)
      if (v !== null) (tipo === 'REAL' ? actual.real : actual.goal)[kpi] = v
    }
  }
  return [...registros.values()].filter(r => Object.keys(r.real).length || Object.keys(r.goal).length)
}

export function pestanas(indice: string): { nombre: string; gid: string; y: number; m: number }[] {
  return [...indice.matchAll(/items\.push\(\{name: "([^"]+)"[^}]*?gid: "(\d+)"/g)].flatMap(([, nombre, gid]) => {
    const f = /^REPORTE[ -]*(ENE|FEB|MAR|ABR|MAY|JUN|JUL|AGO|SET|SEP|OCT|NOV|DIC) ?(\d{2})$/.exec(norm(nombre))
    return f ? [{ nombre: nombre.trim(), gid, y: 2000 + Number(f[2]), m: MESES[f[1]] }] : []
  })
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
    const meses = pestanas(await leerUrl(HOJA))
    if (!meses.length) throw new Error('La hoja no tiene pestañas "REPORTE-…" o dejó de estar compartida con el enlace.')
    const avisos: string[] = []
    const resultados = await Promise.all(meses.map(async t => {
      try {
        const filas = leerMes(await leerUrl(`${HOJA}/sheet?headers=true&gid=${t.gid}`), t.y, t.m)
        if (!filas.length) avisos.push(t.nombre)
        return filas
      } catch {
        avisos.push(t.nombre)
        return []
      }
    }))
    return Response.json({ filas: resultados.flat(), avisos })
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : 'Error desconocido' }, { status: 500 })
  }
}
