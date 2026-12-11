import { supabase } from '../../../api/supabase'

export interface CuentaUsuario {
  id: number
  usuario_id: string
  banco: string
  numero_cuenta: string
  moneda: 'PEN' | 'USD'
  principal: boolean
}

export async function getCuentasUsuario(usuarioId: string): Promise<CuentaUsuario[]> {
  const { data, error } = await supabase
    .from('usuario_cuenta_bancaria')
    .select('id, usuario_id, banco, numero_cuenta, moneda, principal')
    .eq('usuario_id', usuarioId)
    .order('moneda')
    .order('principal', { ascending: false })
    .order('id')
  if (error) throw error
  return (data ?? []) as CuentaUsuario[]
}

export async function addCuentaUsuario(cuenta: Omit<CuentaUsuario, 'id'>): Promise<void> {
  const { error } = await supabase.from('usuario_cuenta_bancaria').insert(cuenta)
  if (error) {
    if (error.code === '23505') throw new Error('Esa cuenta ya está registrada')
    throw error
  }
}

export async function marcarCuentaPrincipal(id: number): Promise<void> {
  const { error } = await supabase.from('usuario_cuenta_bancaria').update({ principal: true }).eq('id', id)
  if (error) throw error
}

export async function deleteCuentaUsuario(id: number): Promise<void> {
  const { error } = await supabase.from('usuario_cuenta_bancaria').delete().eq('id', id)
  if (error) throw error
}
