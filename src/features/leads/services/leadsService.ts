import { authFetch } from '../../../api/authFetch'

/** Cifras (sin datos personales) por mes, proyecto, medio y campaña. `leads`/`cotizaron` van por mes de registro; `contactos` (llegadas, sin seguimientos) por la fecha de cada una. */
export interface GrupoLeads { mes: string | null; proyecto: string; medio: string; campana: string; leads: number; cotizaron: number; contactos: number }
interface PaginaLeads { total: number; paginas: number; revisados: number; grupos: GrupoLeads[] }

async function pedirPagina(page: number): Promise<PaginaLeads> {
  const res = await authFetch(`/api/mobysuite-leads?page=${page}`)
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as { error?: string }
    throw new Error(err.error ?? `Error ${res.status}`)
  }
  return res.json() as Promise<PaginaLeads>
}

// Un reintento: son muchas páginas y alguna puede demorar de más
const getPagina = (page: number) => pedirPagina(page).catch(() => pedirPagina(page))

/** Recorre todas las páginas de Mobysuite, de 4 en 4, avisando el avance. */
export async function getLeads(onAvance: (hechas: number, total: number) => void) {
  const primera = await getPagina(0)
  const paginas = [primera]
  let fallidas = 0
  onAvance(1, primera.paginas)
  for (let i = 1; i < primera.paginas; i += 4) {
    const lote = Array.from({ length: Math.min(4, primera.paginas - i) }, (_, j) => getPagina(i + j))
    for (const r of await Promise.allSettled(lote)) {
      if (r.status === 'fulfilled') paginas.push(r.value)
      else fallidas++
    }
    onAvance(paginas.length + fallidas, primera.paginas)
  }
  return {
    grupos: paginas.flatMap(p => p.grupos),
    total: primera.total,
    revisados: paginas.reduce((a, p) => a + p.revisados, 0),
    fallidas,
  }
}
