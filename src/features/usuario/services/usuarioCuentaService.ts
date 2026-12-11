import { supabase } from '../../../api/supabase'

export interface CuentaUsuario {
  id: number
  usuario_id: string
  banco: string
  numero_cuenta: string
  moneda: 'PEN' | 'USD'
  principal: boolean
  /** Empresa (y centro de costo) cuya caja chica usa esta cuenta */
  proyecto_id: number | null
  proyecto_partida_id: number | null
  proyecto?: { nombre: string } | null
  proyecto_partida?: { nombre: string } | null
}

/** Fondos de caja chica a los que se puede asignar una cuenta. valor = "empresa" o "empresa:centro". */
export interface FondoCajaChica { valor: string; nombre: string }

export const valorFondo = (proyectoId: number | null, partidaId: number | null) =>
  proyectoId ? (partidaId ? `${proyectoId}:${partidaId}` : String(proyectoId)) : ''

export const idsDeFondo = (valor: string) => {
  const [p, pp] = valor.split(':').map(Number)
  return { proyecto_id: p || null, proyecto_partida_id: pp || null }
}

export const nombreFondo = (c: CuentaUsuario) =>
  [c.proyecto?.nombre, c.proyecto_partida?.nombre].filter(Boolean).join(' · ')

export async function getFondosCajaChica(): Promise<FondoCajaChica[]> {
  const [proyectos, partidas] = await Promise.all([
    supabase.from('proyecto').select('id, nombre, monto_caja_chica').eq('estado', 'Activo').order('nombre'),
    supabase.from('proyecto_partida').select('id, proyecto_id, nombre').gt('monto_caja_chica', 0).order('nombre'),
  ])
  if (proyectos.error) throw proyectos.error
  if (partidas.error) throw partidas.error
  return (proyectos.data ?? []).flatMap(p => [
    ...(p.monto_caja_chica > 0 ? [{ valor: String(p.id), nombre: p.nombre as string }] : []),
    ...(partidas.data ?? []).filter(pp => pp.proyecto_id === p.id)
      .map(pp => ({ valor: `${p.id}:${pp.id}`, nombre: `${p.nombre} · ${pp.nombre}` })),
  ])
}

const errorDeCuenta = (error: { code?: string; message: string }) => {
  if (error.code !== '23505') return error
  return new Error(error.message.includes('usuario_cuenta_empresa_uidx')
    ? 'Ya hay otra cuenta asignada a la caja chica de esa empresa'
    : 'Esa cuenta ya está registrada')
}

export async function getCuentasUsuario(usuarioId: string): Promise<CuentaUsuario[]> {
  const { data, error } = await supabase
    .from('usuario_cuenta_bancaria')
    .select('id, usuario_id, banco, numero_cuenta, moneda, principal, proyecto_id, proyecto_partida_id, proyecto:proyecto_id(nombre), proyecto_partida:proyecto_partida_id(nombre)')
    .eq('usuario_id', usuarioId)
    .order('moneda')
    .order('principal', { ascending: false })
    .order('id')
  if (error) throw error
  return (data ?? []) as unknown as CuentaUsuario[]
}

export async function addCuentaUsuario(cuenta: Omit<CuentaUsuario, 'id' | 'proyecto' | 'proyecto_partida'>): Promise<void> {
  const { error } = await supabase.from('usuario_cuenta_bancaria').insert(cuenta)
  if (error) throw errorDeCuenta(error)
}

export async function asignarCuentaAFondo(id: number, valor: string): Promise<void> {
  const { error } = await supabase.from('usuario_cuenta_bancaria').update(idsDeFondo(valor)).eq('id', id)
  if (error) throw errorDeCuenta(error)
}

export async function marcarCuentaPrincipal(id: number): Promise<void> {
  const { error } = await supabase.from('usuario_cuenta_bancaria').update({ principal: true }).eq('id', id)
  if (error) throw error
}

export async function deleteCuentaUsuario(id: number): Promise<void> {
  const { error } = await supabase.from('usuario_cuenta_bancaria').delete().eq('id', id)
  if (error) throw error
}
