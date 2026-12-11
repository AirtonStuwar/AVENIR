import { useEffect, useRef, useState } from 'react'
import { getCuentasUsuario, type CuentaUsuario } from '../services/usuarioCuentaService'

export type OrigenCuenta = 'guardada' | 'ultima' | null

interface Opciones {
  userId: string | undefined
  moneda: 'PEN' | 'USD'
  /** Caja chica: empresa y centro elegidos; si hay una cuenta asignada a ellos, tiene prioridad */
  fondo?: { proyectoId: number | null; partidaId: number | null }
  /** false cuando la solicitud no es a nombre propio: no se ofrecen ni se rellenan cuentas */
  activo: boolean
  banco: string
  numero: string
  setBanco: (v: string) => void
  setNumero: (v: string) => void
  /** Respaldo para quien aún no registró ninguna cuenta */
  getUltima: (userId: string) => Promise<{ banco: string; numero: string } | null>
}

/**
 * Cuentas guardadas del usuario para los formularios "Nueva": deja elegida la principal
 * de la moneda, sin pisar lo que se haya escrito a mano.
 */
export function useCuentaGuardada({ userId, moneda, fondo, activo, banco, numero, setBanco, setNumero, getUltima }: Opciones) {
  const [datos, setDatos] = useState<{ cuentas: CuentaUsuario[]; ultima: { banco: string; numero: string } | null } | null>(null)
  const [origen, setOrigen] = useState<OrigenCuenta>(null)
  const actual = useRef({ numero, origen })
  // Debe ir antes del efecto que rellena la cuenta, para que éste lea el valor al día
  useEffect(() => { actual.current = { numero, origen } }, [numero, origen])

  useEffect(() => {
    if (!userId) return
    let cancelado = false
    Promise.all([
      getCuentasUsuario(userId).catch(() => [] as CuentaUsuario[]),
      getUltima(userId).catch(() => null),
    ]).then(([cuentas, ultima]) => { if (!cancelado) setDatos({ cuentas, ultima }) })
    return () => { cancelado = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId])

  const asignada = fondo?.proyectoId
    ? datos?.cuentas.find(c => c.moneda === moneda && c.proyecto_id === fondo.proyectoId && c.proyecto_partida_id === fondo.partidaId)
    : undefined

  useEffect(() => {
    if (!datos || !activo) return
    const { numero: num, origen: org } = actual.current
    if (!asignada && !org && num) return // escrito a mano
    const principal = asignada ?? datos.cuentas.find(c => c.moneda === moneda && c.principal)
    if (principal) {
      setBanco(principal.banco); setNumero(principal.numero_cuenta); setOrigen('guardada')
    } else if (datos.cuentas.length === 0 && datos.ultima) {
      setBanco(datos.ultima.banco); setNumero(datos.ultima.numero); setOrigen('ultima')
    } else if (org) {
      setBanco(''); setNumero(''); setOrigen(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datos, moneda, activo, fondo?.proyectoId, fondo?.partidaId])

  return {
    cuentas: activo ? (datos?.cuentas ?? []).filter(c => c.moneda === moneda) : [],
    origen,
    /** La empresa elegida no tiene ninguna cuenta asignada, aunque el usuario sí asigna cuentas a otras */
    sinAsignar: !!fondo?.proyectoId && !asignada && !!datos?.cuentas.some(c => c.proyecto_id),
    elegir: (c: CuentaUsuario) => { setBanco(c.banco); setNumero(c.numero_cuenta); setOrigen('guardada') },
    /** Llamar cuando el usuario edita banco o número a mano */
    manual: () => setOrigen(null),
    /** Quita la cuenta propia rellenada (la solicitud pasa a ser de otra persona) */
    soltar: () => { if (actual.current.origen) { setBanco(''); setNumero(''); setOrigen(null) } },
    seleccionada: (c: CuentaUsuario) => c.banco === banco && c.numero_cuenta === numero,
  }
}
