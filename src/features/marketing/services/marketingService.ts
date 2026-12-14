import { authFetch } from '../../../api/authFetch'

export interface RegistroMes {
  p: string; y: number; m: number
  real: Partial<Record<Indicador, number>>
  goal: Partial<Record<Indicador, number>>
  channels: Record<string, number>
}

export interface Minuta { p: string; date: string; media: string; campaign: string; source: string; platform?: string }

export const PROYECTOS = ['MIXXO', 'COSTAZUL', 'PARKVIEW', 'PARQUE FÁTIMA', 'TINTO']
export const INDICADORES = ['Captaciones', 'Proformas', 'Visitas', 'Separaciones', 'Caídas', 'Ventas'] as const
export type Indicador = typeof INDICADORES[number]

export async function getHojaMarketing(): Promise<{ filas: RegistroMes[]; avisos: string[] }> {
  const res = await authFetch('/api/marketing-hoja')
  if (!res.ok) {
    const err = await res.json().catch(() => ({})) as { error?: string }
    throw new Error(err.error ?? `Error ${res.status}`)
  }
  return res.json() as Promise<{ filas: RegistroMes[]; avisos: string[] }>
}
