import { authFetch } from '../../../api/authFetch'
import type { Indicador, Minuta, RegistroMes } from './marketingService'

// Desde este mes los resultados salen de Mobysuite; las metas y las caídas siguen saliendo de la hoja
export const DESDE_REAL = 202612
const REALES: Indicador[] = ['Captaciones', 'Proformas', 'Visitas', 'Separaciones', 'Ventas']

interface Contratos {
  cifras: { mes: string; p: string; indicador: 'Separaciones' | 'Ventas'; n: number }[]
  minutas: { p: string; date: string; claves: string[] }[]
}
interface Cotizaciones { paginas: number; clientes: { mes: string; p: string; cliente: number }[] }
interface Atribucion { claves: string[]; p: string | null; fecha: string; medio: string; campana: string; source: string }
interface Prospectos {
  paginas: number
  grupos: { mes: string; p: string; canal: string; captaciones: number; visitas: number }[]
  atribucion: Atribucion[]
}

export interface DatosReales {
  filas: { mes: number; p: string; real: Partial<Record<Indicador, number>>; channels: Record<string, number> }[]
  minutas: Minuta[]
}

async function pedir<T>(query: string, cuerpo?: string): Promise<T> {
  let ultimo = ''
  for (let intento = 0; intento < 2; intento++) {
    const res = await authFetch(`/api/marketing-mobysuite?${query}`, cuerpo ? { method: 'POST', body: cuerpo } : undefined)
    if (res.ok) return res.json() as Promise<T>
    const err = await res.json().catch(() => ({})) as { error?: string }
    ultimo = err.error ?? `Error ${res.status}`
  }
  throw new Error(ultimo)
}

async function todasLasPaginas<T extends { paginas: number }>(query: string, avance?: (hechas: number, total: number) => void, cuerpo?: string, aLaVez = 4): Promise<T[]> {
  const primera = await pedir<T>(`${query}&page=0`, cuerpo)
  const out = [primera]
  for (let p = 1; p < primera.paginas; p += aLaVez) {
    avance?.(p, primera.paginas)
    out.push(...await Promise.all(Array.from({ length: Math.min(aLaVez, primera.paginas - p) }, (_, i) => pedir<T>(`${query}&page=${p + i}`, cuerpo))))
  }
  return out
}

const numMes = (mes: string) => Number(mes.replace('-', ''))

// Medio y campaña de cada minuta: los del prospecto del mismo cliente, de preferencia en el mismo proyecto
function atribuir(minuta: Contratos['minutas'][number], todas: Atribucion[]): Minuta {
  const suyas = todas.filter(a => a.claves.some(k => minuta.claves.includes(k))).sort((a, b) => a.fecha.localeCompare(b.fecha))
  const propias = [...suyas.filter(a => a.p === minuta.p), ...suyas.filter(a => a.p !== minuta.p)]
  const medio = propias.find(a => a.medio)?.medio ?? ''
  const conCampana = propias.find(a => a.campana)
  const plataforma = medio.toUpperCase()
  const esMeta = plataforma === 'FACEBOOK' || plataforma === 'INSTAGRAM'
  return {
    p: minuta.p,
    date: minuta.date,
    media: esMeta ? 'META' : medio || 'Sin medio identificado',
    platform: esMeta ? plataforma : undefined,
    campaign: conCampana?.campana ?? '',
    source: conCampana?.source ?? '',
  }
}

// Última consulta, solo cifras y minutas sin datos personales: permite mostrar algo al instante mientras se actualiza
const GUARDADO = 'avenir-marketing-mobysuite-v1'
export interface Guardado { fecha: string; datos: DatosReales }

export function leerGuardado(): Guardado | null {
  try {
    return JSON.parse(localStorage.getItem(GUARDADO) ?? 'null') as Guardado | null
  } catch {
    return null
  }
}

export function guardar(datos: DatosReales): Guardado {
  const g = { fecha: new Date().toISOString(), datos }
  try {
    localStorage.setItem(GUARDADO, JSON.stringify(g))
  } catch {
    // sin espacio o sin permiso: solo se pierde la vista rápida
  }
  return g
}

export async function getDatosReales(avance: (texto: string) => void): Promise<DatosReales> {
  avance('contratos y cotizaciones')
  const [contratos, cotizaciones] = await Promise.all([
    pedir<Contratos>('fuente=contratos'),
    todasLasPaginas<Cotizaciones>('fuente=cotizaciones'),
  ])
  avance('prospectos')
  const claves = [...new Set(contratos.minutas.filter(m => m.p !== 'MIXXO').flatMap(m => m.claves))]
  const prospectos = await todasLasPaginas<Prospectos>('fuente=prospectos',
    (hechas, total) => avance(`prospectos, ${Math.round(hechas / total * 100)}%`), claves.join(','), 8)

  const filas = new Map<string, DatosReales['filas'][number]>()
  const fila = (mes: number, p: string) => {
    const k = `${mes}|${p}`
    let f = filas.get(k)
    if (!f) filas.set(k, (f = { mes, p, real: Object.fromEntries(REALES.map(i => [i, 0])), channels: {} }))
    return f
  }
  const sumar = (mes: string, p: string, i: Indicador, n: number) => {
    const f = fila(numMes(mes), p)
    f.real[i] = (f.real[i] ?? 0) + n
  }

  for (const c of contratos.cifras) sumar(c.mes, c.p, c.indicador, c.n)
  // Proformas: clientes distintos cotizados en el mes, por proyecto
  const unicos = new Set(cotizaciones.flatMap(x => x.clientes).map(c => `${c.mes}|${c.p}|${c.cliente}`))
  for (const u of unicos) {
    const [mes, p] = u.split('|')
    sumar(mes, p, 'Proformas', 1)
  }
  for (const g of prospectos.flatMap(x => x.grupos)) {
    sumar(g.mes, g.p, 'Captaciones', g.captaciones)
    sumar(g.mes, g.p, 'Visitas', g.visitas)
    if (g.captaciones) {
      const f = fila(numMes(g.mes), g.p)
      f.channels[g.canal] = (f.channels[g.canal] ?? 0) + g.captaciones
    }
  }

  const atribucion = prospectos.flatMap(x => x.atribucion)
  return {
    filas: [...filas.values()],
    minutas: contratos.minutas.filter(m => m.p !== 'MIXXO').map(m => atribuir(m, atribucion)),
  }
}

// Reemplaza en la hoja los resultados desde diciembre 2026 por los de Mobysuite (conserva metas y caídas)
export function unirConHoja(hoja: RegistroMes[], reales: DatosReales): RegistroMes[] {
  const hoy = new Date()
  const mesActual = hoy.getFullYear() * 100 + hoy.getMonth() + 1
  const porClave = new Map(hoja.map(r => [`${r.y * 100 + r.m}|${r.p}`, r]))
  for (const f of reales.filas) {
    const k = `${f.mes}|${f.p}`
    if (!porClave.has(k) && f.mes <= mesActual) porClave.set(k, { p: f.p, y: Math.floor(f.mes / 100), m: f.mes % 100, real: {}, goal: {}, channels: {} })
  }
  return [...porClave.entries()].map(([k, r]) => {
    const mes = r.y * 100 + r.m
    if (mes < DESDE_REAL || mes > mesActual) return r
    const f = reales.filas.find(x => `${x.mes}|${x.p}` === k)
    return {
      ...r,
      real: { ...Object.fromEntries(REALES.map(i => [i, f?.real[i] ?? 0])), 'Caídas': r.real['Caídas'] },
      channels: f?.channels ?? {},
    }
  })
}
