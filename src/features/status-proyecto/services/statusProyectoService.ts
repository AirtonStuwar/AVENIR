import { authFetch } from '../../../api/authFetch'

/** Unidades o montos por etapa: minuta (promesado), escriturado y entregado son vendidos; reservado es separación. */
export interface Conteo { promesado: number; escriturado: number; entregado: number; reservado: number }
export const vendidosDe = (c: Conteo) => c.promesado + c.escriturado + c.entregado

/** Resumen comercial de un proyecto, ya agregado en el servidor (sin datos de clientes). */
export interface StockTipo extends Conteo { total: number; disponible: number; otros: Record<string, number> }

/** Inventario real del proyecto (assets de Mobysuite). */
export interface StockMobysuite {
  deptos: StockTipo
  estacionamientos: StockTipo
  depositos: StockTipo
  disponiblesPorPiso: Record<string, number>
  precioM2Ponderado: number | null
}

export interface StatusMobysuite {
  stock: StockMobysuite | null
  totalContratos: number
  contratosPorEstado: Record<string, number>
  deptos: Conteo
  estacionamientos: Conteo
  depositos: Conteo
  venta: Conteo          // suma de precioTotal de los contratos (incluye estacionamientos y depósitos)
  ventaDeptos: Conteo
  precioM2: { vendidos: number | null; todos: number | null }
  porDormitorios: Record<string, Conteo>
  porPiso: Record<string, Conteo>
  cobrado: number
  valorContratos: number
}

export async function getStatusMobysuite(mobyProjectId: number): Promise<StatusMobysuite> {
  const res = await authFetch(`/api/mobysuite-status?mobyProjectId=${mobyProjectId}`)
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as { error?: string }
    throw new Error(err.error ?? `Error ${res.status}`)
  }
  return res.json() as Promise<StatusMobysuite>
}
