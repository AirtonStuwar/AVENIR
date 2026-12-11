import { supabase } from '../../../api/supabase'
import type {
  SolicitudARendir, SolicitudARendirInsert, ARendirDetalle,
  ARendirDetalleInsert, ARendirFiltros, ARendirPaginado,
} from '../types/arendir'
import { ROLES } from '../../solicitud/types/solicitud'
import type { GastoEncontrado } from '../../solicitud/components/BuscadorGastos'

const BUCKET = 'arendir-documentos'
const SEL = '*, proyecto:proyecto_id(id,nombre), proyecto_partida:proyecto_partida_id(id,nombre), plan_contable:plan_contable_id(id,tipo_gasto_costo,codigo_starsoft,nombre_cuenta_contable,partida_presupuestal), cuenta_devolucion:cuenta_devolucion_id(id,banco,numero_cuenta,moneda)'

// ── Enrich helper ──────────────────────────────────────────────
async function enrichARendir(items: SolicitudARendir[]): Promise<SolicitudARendir[]> {
  const uids = [...new Set([
    ...items.map(i => i.beneficiario_id).filter(Boolean),
    ...items.map(i => i.usuario_aprobador).filter(Boolean),
    ...items.map(i => i.usuario_evaluador).filter(Boolean),
    ...items.map(i => i.usuario_pago).filter(Boolean),
  ])] as string[]
  if (uids.length === 0) return items
  const { data: users } = await supabase
    .from('usuario')
    .select('id,nombre_completo,correo,dni,cargo')
    .in('id', uids)
  const map = Object.fromEntries((users ?? []).map(u => [u.id, u]))
  return items.map(i => ({
    ...i,
    // el nombre/dni guardado manualmente en la solicitud tiene prioridad (permite crearla
    // a nombre de otra persona); si no se llenó, cae al perfil de beneficiario_id
    beneficiario_nombre: i.beneficiario_nombre ?? map[i.beneficiario_id ?? '']?.nombre_completo ?? null,
    beneficiario_dni:    i.beneficiario_dni ?? map[i.beneficiario_id ?? '']?.dni ?? null,
    beneficiario_email:  map[i.beneficiario_id ?? '']?.correo ?? null,
    beneficiario_cargo:  map[i.beneficiario_id ?? '']?.cargo ?? null,
    aprobador_nombre:    map[i.usuario_aprobador ?? '']?.nombre_completo ?? null,
    evaluador_nombre:    map[i.usuario_evaluador ?? '']?.nombre_completo ?? null,
    pago_usuario_nombre: map[i.usuario_pago ?? '']?.nombre_completo ?? null,
  }))
}

// ── CRUD Principal ─────────────────────────────────────────────
export async function getARendir(filtros: ARendirFiltros = {}): Promise<ARendirPaginado> {
  const { page = 1, pageSize = 10, role, userId, estado, proyectoId, monedaFilter } = filtros
  let q = supabase.from('solicitud_arendir').select(SEL, { count: 'exact' })
  if (role === ROLES.USUARIO && userId) q = q.eq('beneficiario_id', userId)
  if (role === ROLES.APROBADOR) {
    if (estado) q = q.eq('estado', estado)
    else q = q.in('estado', ['Evaluado', 'Aprobado'])
  } else if (role === ROLES.VISUALIZADOR) {
    if (estado) q = q.eq('estado', estado)
    else q = q.in('estado', ['Aprobado', 'Pagado', 'En Revision', 'Cerrado'])
  } else if (estado) {
    q = q.eq('estado', estado)
  }
  if (proyectoId) q = q.eq('proyecto_id', proyectoId)
  if (monedaFilter) q = q.eq('moneda', monedaFilter)
  q = q.order('fecha_creacion', { ascending: false })
       .range((page - 1) * pageSize, page * pageSize - 1)
  const { data, count, error } = await q
  if (error) throw error
  const enriched = await enrichARendir((data ?? []) as SolicitudARendir[])
  const total = count ?? 0
  return { data: enriched, total, page, pageSize, totalPages: Math.ceil(total / pageSize) || 1 }
}

export async function getARendirById(id: number): Promise<SolicitudARendir> {
  const { data, error } = await supabase
    .from('solicitud_arendir')
    .select(`${SEL}, detalles:solicitud_arendir_detalle(*)`)
    .eq('id', id)
    // Orden de registro: sin esto, un gasto editado se va al final de la lista
    .order('id', { ascending: true, referencedTable: 'detalles' })
    .single()
  if (error) throw error
  const [enriched] = await enrichARendir([data as SolicitudARendir])
  return enriched
}

export async function createARendir(payload: SolicitudARendirInsert): Promise<SolicitudARendir> {
  const { data, error } = await supabase
    .from('solicitud_arendir').insert(payload).select(SEL).single()
  if (error) throw error
  return data as SolicitudARendir
}

export async function updateARendir(id: number, payload: Partial<SolicitudARendir>): Promise<void> {
  const { error } = await supabase.from('solicitud_arendir').update(payload).eq('id', id)
  if (error) throw error
}

/**
 * Guarda el documento sustento cuando la solicitud ya está Evaluada. La policy UPDATE no deja al dueño
 * tocar la cabecera en ese estado, así que pasa por una función que solo modifica `documento_sustento_path`.
 */
export async function registrarSustentoARendir(id: number, path: string): Promise<void> {
  const { error } = await supabase.rpc('registrar_sustento_arendir', { p_id: id, p_path: path })
  if (error) throw error
}

// ── Estado helpers ─────────────────────────────────────────────

/** USUARIO (dueño)/ADMIN: cancela el adelanto creado por error → Cancelado (solo desde Pendiente) */
export async function cancelarARendir(id: number): Promise<void> {
  const { error } = await supabase.from('solicitud_arendir')
    .update({ estado: 'Cancelado' })
    .eq('id', id)
  if (error) throw error
}

/** USUARIO/ADMIN: envía el adelanto a evaluación → En Evaluación */
export async function enviarARevisionARendir(id: number): Promise<void> {
  const { error } = await supabase.from('solicitud_arendir')
    .update({ estado: 'En Evaluación' })
    .eq('id', id)
  if (error) throw error
}

/** EVALUADOR/ADMIN: revisó el adelanto y lo pasa al aprobador → Evaluado */
export async function marcarEvaluadoARendir(id: number, usuarioId: string): Promise<void> {
  const { data, error } = await supabase.from('solicitud_arendir')
    .update({ estado: 'Evaluado', usuario_evaluador: usuarioId, fecha_evaluacion: new Date().toISOString() })
    .eq('id', id)
    .eq('estado', 'En Evaluación')
    .select()
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Este adelanto ya fue evaluado por otro evaluador — recarga la página para ver el estado actual.')
}

/** EVALUADOR/ADMIN: encontró un error antes de pasarlo al aprobador → Devuelto */
export async function devolverDesdeEvaluacionARendir(id: number, comentario: string): Promise<void> {
  const { error } = await supabase.from('solicitud_arendir')
    .update({ estado: 'Devuelto', comentario, usuario_evaluador: null, fecha_devolucion_evaluador: new Date().toISOString() })
    .eq('id', id)
  if (error) throw error
}

/** USUARIO/ADMIN: tras corregir lo devuelto por el evaluador → reenvía directo a evaluación */
export async function reenviarDesdeDevueltoARendir(id: number): Promise<void> {
  const { error } = await supabase.from('solicitud_arendir')
    .update({ estado: 'En Evaluación' })
    .eq('id', id)
  if (error) throw error
}

/** APROBADOR/ADMIN: aprueba el adelanto → estado Aprobado */
export async function aprobarARendir(
  id: number,
  usuarioId: string,
  comentario?: string,
): Promise<void> {
  const { error } = await supabase.from('solicitud_arendir')
    .update({ estado: 'Aprobado', usuario_aprobador: usuarioId, fecha_aprobacion: new Date().toISOString(), ...(comentario ? { comentario } : {}) })
    .eq('id', id)
  if (error) throw error
}

/** APROBADOR/ADMIN: rechaza el adelanto → estado Rechazado */
export async function rechazarARendir(id: number, usuarioId: string, comentario: string): Promise<void> {
  const { error } = await supabase.from('solicitud_arendir')
    .update({ estado: 'Rechazado', usuario_aprobador: usuarioId, fecha_aprobacion: new Date().toISOString(), comentario })
    .eq('id', id)
  if (error) throw error
}

/** VISUALIZADOR/ADMIN: encontró un error antes de pagar → estado Observado */
export async function devolverARendir(id: number, comentario: string): Promise<void> {
  const { error } = await supabase.from('solicitud_arendir')
    .update({ estado: 'Observado', comentario })
    .eq('id', id)
  if (error) throw error
}

/** USUARIO/ADMIN: tras corregir → regresa directo a Aprobado (sin re-aprobación) */
export async function reenviarContabilidadARendir(id: number): Promise<void> {
  const { error } = await supabase.from('solicitud_arendir')
    .update({ estado: 'Aprobado' })
    .eq('id', id)
  if (error) throw error
}

/** VISUALIZADOR/ADMIN: entregó el dinero → estado Pagado */
export async function marcarPagadoARendir(
  id: number,
  cuentaPagoId: number,
  fechaPago: string,
  usuarioPagoId: string,
): Promise<void> {
  const { error } = await supabase.from('solicitud_arendir')
    .update({ estado: 'Pagado', cuenta_pago_id: cuentaPagoId, fecha_pago: fechaPago, usuario_pago: usuarioPagoId })
    .eq('id', id)
  if (error) throw error
}

/**
 * USUARIO/ADMIN: sube firma y envía la rendición → En Revision.
 * Si hay sobrante (importe > total_reembolso), el usuario ya eligió la cuenta de la empresa
 * donde depositó la diferencia — se guarda aquí mismo, antes de que evaluador/visualizador cierre.
 */
export async function enviarRendicion(
  id: number,
  cuentaDevolucionId?: number,
  fechaDevolucion?: string,
  montoDevuelto?: number,
): Promise<void> {
  const { error } = await supabase.from('solicitud_arendir')
    .update({
      estado: 'En Revision',
      // Si la rendición había sido devuelta, el motivo ya cumplió su función
      comentario_rendicion: null,
      // Con sobrante se guardan los datos de la devolución; sin sobrante se limpian, porque una
      // rendición devuelta y corregida puede haber dejado de tener sobrante y no debe arrastrar
      // la cuenta/monto de la vez anterior.
      ...(cuentaDevolucionId !== undefined ? {
        cuenta_devolucion_id: cuentaDevolucionId,
        fecha_devolucion: fechaDevolucion ?? null,
        monto_devuelto: montoDevuelto ?? null,
      } : {
        cuenta_devolucion_id: null,
        fecha_devolucion: null,
        monto_devuelto: null,
      }),
    })
    .eq('id', id)
  if (error) throw error
}

/**
 * VISUALIZADOR/EVALUADOR/ADMIN: la rendición enviada está incompleta (ej. falta el sustento) →
 * vuelve a Pagado, con motivo, para que el usuario la complete y la reenvíe con "Enviar rendición".
 * Solo aplica si sigue En Revision: si otra persona la cerró mientras tanto, no se pisa.
 */
export async function devolverRendicion(id: number, comentario: string): Promise<void> {
  const { data, error } = await supabase.from('solicitud_arendir')
    .update({ estado: 'Pagado', comentario_rendicion: comentario })
    .eq('id', id)
    .eq('estado', 'En Revision')
    .select()
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Esta rendición ya no está En Rendición — recarga la página para ver el estado actual.')
}

/** VISUALIZADOR/EVALUADOR/ADMIN: cierra la rendición → Cerrado (con devolución de sobrante si aplica) */
export async function cerrarRendicion(
  id: number,
  usuarioId: string,
  montoDevuelto?: number,
  fechaDevolucion?: string,
  cuentaDevolucionId?: number,
): Promise<void> {
  const { error } = await supabase.from('solicitud_arendir')
    .update({
      estado: 'Cerrado',
      usuario_aprobador: usuarioId,
      fecha_aprobacion: new Date().toISOString(),
      ...(montoDevuelto !== undefined ? {
        monto_devuelto: montoDevuelto,
        fecha_devolucion: fechaDevolucion ?? null,
        cuenta_devolucion_id: cuentaDevolucionId ?? null,
      } : {}),
    })
    .eq('id', id)
  if (error) throw error
}

// ── Detalle ────────────────────────────────────────────────────
export async function addDetalle(payload: ARendirDetalleInsert): Promise<ARendirDetalle> {
  const { data, error } = await supabase
    .from('solicitud_arendir_detalle').insert(payload).select().single()
  if (error) throw error
  return data as ARendirDetalle
}

export async function updateDetalle(id: number, payload: Partial<ARendirDetalle>): Promise<ARendirDetalle> {
  const { data, error } = await supabase
    .from('solicitud_arendir_detalle').update(payload).eq('id', id).select().single()
  if (error) throw error
  return data as ARendirDetalle
}

export async function deleteDetalle(id: number, archivoPath?: string | null): Promise<void> {
  if (archivoPath) {
    await supabase.storage.from(BUCKET).remove([archivoPath])
  }
  const { error } = await supabase.from('solicitud_arendir_detalle').delete().eq('id', id)
  if (error) throw error
}

export async function recalcTotal(solicitudId: number): Promise<void> {
  const { data } = await supabase
    .from('solicitud_arendir_detalle')
    .select('importe')
    .eq('solicitud_arendir_id', solicitudId)
  const total = (data ?? []).reduce((s, r) => s + (r.importe ?? 0), 0)
  await supabase.from('solicitud_arendir').update({ total_reembolso: total }).eq('id', solicitudId)
}

// ── Storage ────────────────────────────────────────────────────
export async function uploadSustento(file: File, solicitudId: number): Promise<string> {
  const ext  = file.name.split('.').pop()
  const path = `${solicitudId}/sustento/${Date.now()}.${ext}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { upsert: true })
  if (error) throw error
  return path
}

export async function uploadDetalleArchivo(file: File, solicitudId: number, detalleId: number): Promise<string> {
  const ext  = file.name.split('.').pop()
  const path = `${solicitudId}/detalle/${detalleId}/${Date.now()}.${ext}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { upsert: true })
  if (error) throw error
  return path
}

export async function getArchivoUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600)
  if (error) throw error
  return data.signedUrl
}

export async function uploadFirmaARendir(
  blob: Blob,
  solicitudId: number,
  tipo: 'firma_usuario' | 'firma_aprobador',
): Promise<string> {
  const path = `${solicitudId}/${tipo}/${Date.now()}.png`
  const { error } = await supabase.storage.from(BUCKET)
    .upload(path, blob, { contentType: 'image/png', upsert: true })
  if (error) throw error
  return path
}

// ── Dashboard helpers ──────────────────────────────────────────
export interface ARendirRow {
  id: number
  importe: number
  moneda: string
  total_reembolso: number
  estado: string
  proyecto_id: number | null
  fecha_pago: string | null
  fecha_aprobacion: string | null
}

/** Devuelve A Rendir pagados/en revisión/cerrados para KPIs del dashboard */
export async function getARendirAutorizados(): Promise<ARendirRow[]> {
  const { data, error } = await supabase
    .from('solicitud_arendir')
    .select('id, importe, moneda, total_reembolso, estado, proyecto_id, fecha_pago, fecha_aprobacion')
    .in('estado', ['Aprobado', 'Pagado', 'En Revision', 'Cerrado'])
  if (error) throw error
  return (data ?? []) as ARendirRow[]
}

/** Busca gastos (líneas de solicitud_arendir_detalle) por proveedor o N° de documento, entre todas las rendiciones visibles para el rol actual (la RLS limita al USUARIO a las suyas). */
export async function buscarGastosARendir(query: string): Promise<GastoEncontrado[]> {
  // Se quitan los caracteres que rompen la sintaxis del filtro .or()
  const q = query.trim().replace(/[,()%*]/g, ' ').trim()
  if (!q) return []
  const { data, error } = await supabase
    .from('solicitud_arendir_detalle')
    .select('id, fecha_documento, proveedor, tipo_documento, numero_documento, concepto, importe, solicitud:solicitud_arendir_id(id, codigo, estado, moneda, proyecto:proyecto_id(nombre))')
    .or(`proveedor.ilike.%${q}%,numero_documento.ilike.%${q}%`)
    .order('fecha_documento', { ascending: false })
    .limit(100)
  if (error) throw error
  type Fila = Omit<GastoEncontrado, 'registroId' | 'codigo' | 'estado' | 'moneda' | 'empresa'> & {
    solicitud: { id: number; codigo: string | null; estado: string; moneda: string | null; proyecto: { nombre: string } | null } | null
  }
  return ((data ?? []) as unknown as Fila[])
    .filter(f => f.solicitud)
    .map(({ solicitud: s, ...g }) => ({
      ...g, registroId: s!.id, codigo: s!.codigo, estado: s!.estado, moneda: s!.moneda, empresa: s!.proyecto?.nombre ?? null,
    }))
}
