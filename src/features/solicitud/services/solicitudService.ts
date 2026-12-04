import { supabase } from '../../../api/supabase'
import type { Solicitud, SolicitudInsert, SolicitudUpdate, SolicitudFiltros, SolicitudPaginado, SolicitudDetalleInsert, SolicitudDetalle, SolicitudArchivo, SolicitudFormaPago, PlanContable, Detraccion, Usuario } from '../types/solicitud'
import { ROLES } from '../types/solicitud'
import { factorIgv } from '../utils/igv'

const TABLE   = 'solicitud'
const SOL_SEL = [
  'id, codigo, tipo_id, proyecto_id, razon_social, direccion, ruc',
  'contacto_nombre, contacto_telefono, contacto_correo',
  'banco, numero_cuenta, cuenta_detracciones',
  'forma_pago, forma_pago_id',
  'porcentaje_contrato, porcentaje_acumulado_contrato, porcentaje_pendiente_contrato',
  'condiciones, motivo_factura, fecha_emision_factura, fecha_vencimiento_factura',
  'fecha_pedido, fecha_requerida, estado_id, fecha_creacion',
  'usuario_creador, fecha_aprobacion, usuario_aprobador, comentario_gerencia',
  'numero_factura, monto_total, plan_contable_id, usuario_evaluador, fecha_evaluacion, fecha_devolucion_evaluador, moneda',
  'numero_rxh, periodo_servicio, porcentaje_retencion, monto_retencion, aplica_suspension',
  'detraccion_id, monto_detraccion, monto_fondo_garantia, monto_exonerado, proyecto_partida_id, fecha_pago, cuenta_pago_id, usuario_pago, monto_pagado, detraccion_pagada, fecha_pago_detraccion, cuenta_pago_detraccion_id, retencion_pagada, fecha_pago_retencion, cuenta_pago_retencion_id, usuario_pago_retencion, monto_retencion_pagado_pen, tipo_cambio_retencion, monto_retencion_pen, aplica_igv, igv_porcentaje, factura_datos_usuario, factura_datos_fecha, aprobar_desde, programacion_motivo, programacion_usuario, programacion_fecha',
  'proyecto:proyecto_id(id,nombre,ruc,direccion,presupuesto)',
  'proyecto_partida:proyecto_partida_id(id,nombre,presupuesto_pen,presupuesto_usd)',
  'detraccion:detraccion_id(id,codigo,concepto,porcentaje,monto_minimo)',
  'solicitud_tipo:tipo_id(id,nombre)',
  'estado_soli:estado_id(id,nombre,tipo)',
  'solicitud_forma_pago:forma_pago_id(id,nombre)',
  'plan_contable:plan_contable_brash!solicitud_plan_contable_id_fkey(id,tipo_gasto_costo,codigo_starsoft,cuenta_contable_2020_starsoft,nombre_cuenta_contable,partida_presupuestal,partida_presupuesta_n1,partida_presupuesta_n2)',
].join(', ')

// ── Estado ID cache ───────────────────────────────────────────────
let estadoCache: Record<string, number> = {}
let estadoCacheLoaded = false

async function resolveEstadoIds(nombres: string[]): Promise<number[]> {
  if (!estadoCacheLoaded) {
    const { data } = await supabase.from('estado_soli').select('id, nombre')
    estadoCache = {}
    for (const row of (data ?? []) as { id: number; nombre: string }[]) {
      if (row.nombre) estadoCache[row.nombre] = row.id
    }
    estadoCacheLoaded = true
  }
  return nombres.map(n => estadoCache[n]).filter((id): id is number => id !== undefined)
}

function getRoleEstadoTipos(role: number): string[] {
  const map: Record<number, string[]> = {
    // EVALUADOR se maneja aparte con lógica OR en getSolicitudes
    [ROLES.APROBADOR]:    ['Evaluado', 'Rechazado', 'Aprobado'],
    [ROLES.VISUALIZADOR]: ['Aprobado'],
  }
  return map[role] ?? []
}

async function enrichSolicitudes(solicitudes: Solicitud[]): Promise<Solicitud[]> {
  const userIds = [...new Set([
    ...solicitudes.map(s => s.usuario_creador),
    ...solicitudes.map(s => s.usuario_evaluador),
    ...solicitudes.map(s => s.usuario_aprobador),
    ...solicitudes.map(s => s.usuario_pago),
  ].filter(Boolean))] as string[]
  if (userIds.length === 0) return solicitudes

  const [areaRes, usuarioRes] = await Promise.all([
    supabase
      .from('area_usuario')
      .select('usuario_id, area:area_id(nombre)')
      .in('usuario_id', userIds)
      .eq('estado', 1),
    supabase
      .from('usuario')
      .select('id, nombre_completo, correo, cargo')
      .in('id', userIds),
  ])

  const areaMap: Record<string, string> = {}
  for (const row of (areaRes.data ?? []) as any[]) {
    if (row.usuario_id && row.area?.nombre) {
      areaMap[row.usuario_id] = row.area.nombre
    }
  }

  const usuarioMap: Record<string, Pick<Usuario, 'nombre_completo' | 'correo' | 'cargo'>> = {}
  for (const row of (usuarioRes.data ?? []) as any[]) {
    if (row.id) usuarioMap[row.id] = { nombre_completo: row.nombre_completo, correo: row.correo, cargo: row.cargo }
  }

  return solicitudes.map(s => {
    const u = s.usuario_creador ? (usuarioMap[s.usuario_creador] ?? null) : null
    const ev = s.usuario_evaluador ? (usuarioMap[s.usuario_evaluador] ?? null) : null
    const ap = s.usuario_aprobador ? (usuarioMap[s.usuario_aprobador] ?? null) : null
    const pg = s.usuario_pago ? (usuarioMap[s.usuario_pago] ?? null) : null
    return {
      ...s,
      area_nombre:      s.usuario_creador ? (areaMap[s.usuario_creador] ?? null) : null,
      creador_email:    u?.correo          ?? null,
      creador_nombre:   u?.nombre_completo ?? null,
      creador_cargo:    u?.cargo           ?? null,
      evaluador_nombre: ev?.nombre_completo ?? null,
      aprobador_nombre: ap?.nombre_completo ?? null,
      pago_usuario_nombre: pg?.nombre_completo ?? null,
    }
  })
}

// ── Helpers de usuario ────────────────────────────────────────────
export async function getUsuarioById(id: string): Promise<Usuario | null> {
  const { data, error } = await supabase
    .from('usuario')
    .select('*')
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  return data as Usuario | null
}

export async function updateUsuario(id: string, payload: Partial<Omit<Usuario, 'id' | 'nombre_completo' | 'fecha_creacion'>>): Promise<Usuario> {
  const { data, error } = await supabase
    .from('usuario')
    .update(payload)
    .eq('id', id)
    .select()
    .maybeSingle()
  if (error) throw error
  return data as Usuario
}

export async function getSolicitudes(filtros: SolicitudFiltros = {}): Promise<SolicitudPaginado> {
  const { search, proyecto_id, estado_id, estadoNombre, mes_aprobacion, pagoFilter, monedaFilter, areaId, ordenVencimiento, page = 1, pageSize = 10, role, userId } = filtros
  const from = (page - 1) * pageSize
  const to   = from + pageSize - 1

  let query: any = supabase
    .from(TABLE)
    .select(SOL_SEL, { count: 'exact' })
    .range(from, to)

  // Al aprobador las solicitudes con aprobación programada para otro mes le van al final de la lista
  // (aprobar_desde nulo primero), sin importar el orden elegido; dentro de las programadas, el mes más cercano primero.
  if (role === ROLES.APROBADOR) query = query.order('aprobar_desde', { ascending: true, nullsFirst: true })

  // "Más urgentes": por vencimiento de la factura (la más antigua primero, las sin fecha al final); la fecha de
  // creación desempata para que la paginación sea estable.
  query = ordenVencimiento
    ? query.order('fecha_vencimiento_factura', { ascending: true, nullsFirst: false }).order('fecha_creacion', { ascending: true })
    : query.order('fecha_creacion', { ascending: false })

  // Para el Aprobador y el Evaluador, "Más urgentes" además deja solo lo que está esperando SU acción
  // (Evaluado = por aprobar, En Revision = por evaluar), sin importar de qué mes sea la factura.
  const soloPendientesDeMiAccion = !!ordenVencimiento && (role === ROLES.APROBADOR || role === ROLES.EVALUADOR)

  // ── Filtro por rol ──────────────────────────────────────────────
  if (role === ROLES.USUARIO && userId) {
    // Ve las suyas + las de compañeros de su misma área (RLS ya lo permite a nivel de BD)
    const { data: miArea } = await supabase
      .from('area_usuario')
      .select('area_id')
      .eq('usuario_id', userId)
      .eq('estado', 1)
      .maybeSingle()
    if (miArea?.area_id) {
      const { data: companeros } = await supabase
        .from('area_usuario')
        .select('usuario_id')
        .eq('area_id', miArea.area_id)
        .eq('estado', 1)
      const ids = (companeros ?? []).map((r: any) => r.usuario_id).filter(Boolean)
      query = ids.length > 0 ? query.in('usuario_creador', ids) : query.eq('usuario_creador', userId)
    } else {
      query = query.eq('usuario_creador', userId)
    }
    if (estadoNombre && estadoNombre !== 'Todas') {
      const [id] = await resolveEstadoIds([estadoNombre])
      query = id ? query.eq('estado_id', id) : query.eq('id', -1)
    }
  } else if (role === ROLES.EVALUADOR && userId) {
    if (soloPendientesDeMiAccion) {
      // "Más urgentes": solo la cola por evaluar (prevalece sobre el filtro de estado)
      const [id] = await resolveEstadoIds(['En Revision'])
      query = id ? query.eq('estado_id', id) : query.eq('id', -1)
    } else if (estadoNombre === 'En Revision') {
      // Filtro explícito: solo las que están en cola por evaluar
      const [id] = await resolveEstadoIds(['En Revision'])
      query = id ? query.eq('estado_id', id) : query.eq('id', -1)
    } else if (estadoNombre === 'Evaluado') {
      // Filtro explícito: todas las evaluadas (por él o por otros evaluadores)
      const [id] = await resolveEstadoIds(['Evaluado'])
      query = id ? query.eq('estado_id', id) : query.eq('id', -1)
    } else if (estadoNombre === 'Todas') {
      // Sin restricción de estado: ve todas las solicitudes del sistema
    } else {
      // Sin filtro: "En Revision" (cola) + las ya evaluadas por cualquier evaluador (Evaluado, Aprobado, Rechazado,
      // Observado; las pagadas son Aprobado con fecha_pago) + las que él mismo evaluó o devolvió (cualquier estado)
      const ids = (await resolveEstadoIds(['En Revision', 'Evaluado', 'Aprobado', 'Rechazado', 'Observado'])).filter(Boolean)
      if (ids.length > 0) {
        query = query.or(`estado_id.in.(${ids.join(',')}),usuario_evaluador.eq.${userId}`)
      }
    }
  } else if (role && role !== ROLES.ADMIN) {
    const tipos = getRoleEstadoTipos(role)
    if (tipos.length > 0) {
      const ids = await resolveEstadoIds(tipos)
      query = ids.length > 0 ? query.in('estado_id', ids) : query.eq('id', -1)
    }
    if (soloPendientesDeMiAccion && role === ROLES.APROBADOR) {
      // "Más urgentes": solo las evaluadas que esperan su aprobación
      const [id] = await resolveEstadoIds(['Evaluado'])
      query = id ? query.eq('estado_id', id) : query.eq('id', -1)
    }
  }

  if (search) {
    query = query.or(`codigo.ilike.%${search}%,razon_social.ilike.%${search}%,ruc.ilike.%${search}%,contacto_nombre.ilike.%${search}%`)
  }
  if (proyecto_id !== undefined && proyecto_id !== null) {
    query = query.eq('proyecto_id', proyecto_id)
  }
  if (estado_id !== undefined && estado_id !== null) {
    query = query.eq('estado_id', estado_id)
  }
  if (pagoFilter === 'pendiente') {
    query = query.is('fecha_pago', null).not('estado_id', 'is', null)
  } else if (pagoFilter === 'pagado') {
    query = query.not('fecha_pago', 'is', null)
  } else if (pagoFilter === 'retencion') {
    // Aprobadas con retencion que todavia no se ha pagado a SUNAT
    const ids = await resolveEstadoIds(['Aprobado', 'Observado'])
    query = query.gt('monto_retencion', 0).eq('retencion_pagada', false).in('estado_id', ids)
  }
  if (monedaFilter) {
    query = query.eq('moneda', monedaFilter)
  }
  if (mes_aprobacion !== undefined && mes_aprobacion !== null) {
    const year      = new Date().getFullYear()
    const mm        = String(mes_aprobacion).padStart(2, '0')
    const nextMm    = mes_aprobacion === 12 ? '01' : String(mes_aprobacion + 1).padStart(2, '0')
    const nextYear  = mes_aprobacion === 12 ? year + 1 : year
    query = query
      .gte('fecha_aprobacion', `${year}-${mm}-01`)
      .lt('fecha_aprobacion',  `${nextYear}-${nextMm}-01`)
  }
  if (areaId !== undefined && areaId !== null) {
    const { data: areaRows } = await supabase
      .from('area_usuario')
      .select('usuario_id')
      .eq('area_id', areaId)
      .eq('estado', 1)
    const usuarioIds = (areaRows ?? []).map((r: any) => r.usuario_id).filter(Boolean)
    query = usuarioIds.length > 0 ? query.in('usuario_creador', usuarioIds) : query.eq('id', -1)
  }

  const { data, error, count } = await query
  if (error) throw error

  const total      = count ?? 0
  const totalPages = Math.ceil(total / pageSize)
  const enriched   = await enrichSolicitudes((data ?? []) as Solicitud[])

  return { data: enriched, total, page, pageSize, totalPages }
}

// ── Acciones de flujo ─────────────────────────────────────────────
export async function enviarARevision(id: number): Promise<Solicitud> {
  const [{ data: detalles }, { data: sol }] = await Promise.all([
    supabase.from('solicitud_detalle').select('valor_total, cantidad, valor_unitario').eq('solicitud_id', id),
    supabase.from('solicitud').select('aplica_igv, igv_porcentaje, monto_retencion, monto_exonerado, solicitud_tipo:tipo_id(nombre)').eq('id', id).maybeSingle(),
  ])

  const solTipada = sol as unknown as { aplica_igv: boolean; igv_porcentaje: number | null; monto_retencion: number | null; monto_exonerado: number | null; solicitud_tipo: { nombre: string } | null } | null
  const isRxH = solTipada?.solicitud_tipo?.nombre === 'Recibo por Honorarios'
  const isLiberalidad = solTipada?.solicitud_tipo?.nombre === 'Liberalidad'
  const isOtros = solTipada?.solicitud_tipo?.nombre === 'Otros'
  const aplicaIgv = solTipada?.aplica_igv !== false
  const subtotal   = ((detalles ?? []) as { valor_total: number | null; cantidad: number; valor_unitario: number }[])
    .reduce((sum, d) => sum + (d.valor_total ?? d.cantidad * d.valor_unitario), 0)
  // Operacion exonerada: no paga IGV, se suma tal cual al total (solo aplica a pagos a proveedores)
  const exonerado = isRxH || isLiberalidad || isOtros ? 0 : Number(solTipada?.monto_exonerado ?? 0)
  const montoTotal = isLiberalidad
    ? subtotal - (solTipada?.monto_retencion ?? 0)
    : isRxH || isOtros || !aplicaIgv ? subtotal + exonerado : +((subtotal * factorIgv(solTipada) + exonerado).toFixed(2))

  const [estadoId] = await resolveEstadoIds(['En Revision'])
  if (!estadoId) throw new Error('Estado "En Revision" no encontrado en BD')
  return updateSolicitud(id, { estado_id: estadoId, monto_total: montoTotal })
}

export async function cancelarSolicitud(id: number): Promise<Solicitud> {
  const [estadoId] = await resolveEstadoIds(['Cancelado'])
  if (!estadoId) throw new Error('Estado "Cancelado" no encontrado en BD')
  return updateSolicitud(id, { estado_id: estadoId })
}

export async function marcarEvaluado(
  id: number,
  planContableId: number,
  userId: string | null,
  porcentajeRetencion?: number,
  montoRetencion?: number,
  detraccionId?: number,
  montoDetraccion?: number,
  retencionSoles?: { tipoCambio: number; monto: number },
): Promise<Solicitud> {
  const [evaluadoId, enRevisionId] = await resolveEstadoIds(['Evaluado', 'En Revision'])
  if (!evaluadoId) throw new Error('Estado "Evaluado" no encontrado en BD')
  const { data, error } = await supabase
    .from(TABLE)
    .update({
      estado_id: evaluadoId,
      plan_contable_id: planContableId,
      usuario_evaluador: userId,
      fecha_evaluacion: new Date().toISOString(),
      ...(porcentajeRetencion !== undefined && {
        porcentaje_retencion: porcentajeRetencion, monto_retencion: montoRetencion ?? null,
        tipo_cambio_retencion: retencionSoles?.tipoCambio ?? null, monto_retencion_pen: retencionSoles?.monto ?? null,
      }),
      ...(detraccionId !== undefined
        ? { detraccion_id: detraccionId, monto_detraccion: montoDetraccion ?? null }
        : { detraccion_id: null, monto_detraccion: null }),
    })
    .eq('id', id)
    .eq('estado_id', enRevisionId)
    .select()
    .maybeSingle()
  if (error) throw error
  if (!data) throw new Error('Esta solicitud ya fue evaluada por otro evaluador — recarga la página para ver el estado actual.')
  return data as Solicitud
}

export async function getPlanContable(): Promise<PlanContable[]> {
  const { data, error } = await supabase
    .from('plan_contable_brash')
    .select('id, tipo_gasto_costo, codigo_starsoft, cuenta_contable_2020_starsoft, nombre_cuenta_contable, partida_presupuestal, partida_presupuesta_n1, partida_presupuesta_n2')
    .order('tipo_gasto_costo')
  if (error) throw error
  return (data ?? []) as PlanContable[]
}

export async function marcarDetraccionPagada(id: number, fechaPago: string, cuentaPagoDetraccionId: number): Promise<void> {
  const { error } = await supabase
    .from('solicitud')
    .update({ detraccion_pagada: true, fecha_pago_detraccion: fechaPago, cuenta_pago_detraccion_id: cuentaPagoDetraccionId })
    .eq('id', id)
  if (error) throw error
}

export async function marcarRetencionPagada(id: number, fechaPago: string, cuentaId: number, montoSoles?: number): Promise<void> {
  const { data, error } = await supabase
    .from('solicitud')
    .update({
      retencion_pagada: true, fecha_pago_retencion: fechaPago, cuenta_pago_retencion_id: cuentaId,
      ...(montoSoles != null && { monto_retencion_pagado_pen: montoSoles }),
    })
    .eq('id', id)
    .eq('retencion_pagada', false)
    .select('id')
  if (error) throw new Error(error.message)
  if (!data?.length) throw new Error('La retención ya estaba marcada como pagada. Recarga la página.')
}

export async function getDetracciones(): Promise<Detraccion[]> {
  const { data, error } = await supabase
    .from('detraccion')
    .select('id, codigo, concepto, porcentaje, monto_minimo')
    .order('codigo')
  if (error) throw error
  return (data ?? []) as Detraccion[]
}

export async function devolverSolicitud(id: number, comentario: string, usuarioId?: string | null): Promise<Solicitud> {
  const [estadoId] = await resolveEstadoIds(['Pendiente'])
  if (!estadoId) throw new Error('Estado "Pendiente" no encontrado en BD')
  return updateSolicitud(id, {
    estado_id: estadoId,
    comentario_gerencia: comentario,
    fecha_devolucion_evaluador: new Date().toISOString(),
    ...(usuarioId ? { usuario_evaluador: usuarioId } : {}),
  })
}

/** VISUALIZADOR/ADMIN: observa una solicitud Aprobada antes de pagar → estado Observado */
export async function observarSolicitud(id: number, comentario: string): Promise<Solicitud> {
  const [estadoId] = await resolveEstadoIds(['Observado'])
  if (!estadoId) throw new Error('Estado "Observado" no encontrado en BD')
  return updateSolicitud(id, { estado_id: estadoId, comentario_gerencia: comentario })
}

/** USUARIO/ADMIN: tras corregir una solicitud Observada → regresa directo a Aprobado */
export async function reenviarAContabilidad(id: number): Promise<Solicitud> {
  const [estadoId] = await resolveEstadoIds(['Aprobado'])
  if (!estadoId) throw new Error('Estado "Aprobado" no encontrado en BD')
  return updateSolicitud(id, { estado_id: estadoId })
}

export async function aprobarSolicitud(id: number, userId: string): Promise<Solicitud> {
  const [estadoId] = await resolveEstadoIds(['Aprobado'])
  if (!estadoId) throw new Error('Estado "Aprobado" no encontrado en BD')
  return updateSolicitud(id, {
    estado_id:         estadoId,
    fecha_aprobacion:  new Date().toISOString(),
    usuario_aprobador: userId,
  })
}


export async function rechazarSolicitud(id: number, comentario: string): Promise<Solicitud> {
  const [estadoId] = await resolveEstadoIds(['Rechazado'])
  if (!estadoId) throw new Error('Estado "Rechazado" no encontrado en BD')
  return updateSolicitud(id, { estado_id: estadoId, comentario_gerencia: comentario })
}

/**
 * APROBADOR/ADMIN: deja una solicitud Evaluada para aprobarla recién desde un mes posterior (`mes` = YYYY-MM-01).
 * No cambia el estado. La BD valida el rol, que siga Evaluada y que el mes sea posterior al actual.
 */
export async function programarAprobacion(id: number, mes: string, motivo: string | null): Promise<void> {
  const { data, error } = await supabase
    .from(TABLE)
    .update({ aprobar_desde: mes, programacion_motivo: motivo?.trim() || null })
    .eq('id', id)
    .select('id')
  if (error) throw new Error(error.message)
  if (!data?.length) throw new Error('No se pudo programar la aprobación. Recarga la página e inténtalo de nuevo.')
}

/** Quita la programación: la solicitud vuelve a la cola normal de aprobación. */
export async function quitarProgramacion(id: number): Promise<void> {
  const { data, error } = await supabase
    .from(TABLE)
    .update({ aprobar_desde: null })
    .eq('id', id)
    .select('id')
  if (error) throw new Error(error.message)
  if (!data?.length) throw new Error('No se pudo quitar la programación. Recarga la página e inténtalo de nuevo.')
}

export async function getFormasPago(): Promise<SolicitudFormaPago[]> {
  const { data, error } = await supabase
    .from('solicitud_forma_pago')
    .select('*')
    .eq('estado', true)
    .order('id')
  if (error) throw error
  return (data ?? []) as SolicitudFormaPago[]
}

export async function checkNumeroFacturaDuplicado(numeroFactura: string, excludeId?: number): Promise<{ id: number; codigo: string; razon_social: string }[]> {
  const numero = numeroFactura.trim()
  if (!numero) return []
  const excluidos = await resolveEstadoIds(['Rechazado', 'Cancelado'])
  let query = supabase
    .from(TABLE)
    .select('id, codigo, razon_social')
    .eq('numero_factura', numero)
  if (excluidos.length > 0) query = query.not('estado_id', 'in', `(${excluidos.join(',')})`)
  if (excludeId) query = query.neq('id', excludeId)
  const { data, error } = await query
  if (error) throw error
  return (data ?? []) as { id: number; codigo: string; razon_social: string }[]
}

export async function getSolicitudById(id: number): Promise<Solicitud> {
  const { data, error } = await supabase
    .from(TABLE)
    .select(SOL_SEL)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error

  // fetch detalles
  const row = data as unknown as Solicitud
  if (row?.id) {
    const { data: detalles, error: errD } = await supabase.from('solicitud_detalle').select('*').eq('solicitud_id', row.id)
    if (errD) throw errD
    ;(row as any).detalles = detalles as SolicitudDetalle[]
  }

  // enriquecer con datos del usuario (nombre, email, cargo, área)
  const [enriched] = await enrichSolicitudes([row])
  return enriched
}

export async function createSolicitud(payload: SolicitudInsert): Promise<Solicitud> {
  const { detalles, ...rest } = payload as any

  const { data, error } = await supabase.from(TABLE).insert(rest).select(SOL_SEL).maybeSingle()
  if (error) throw error

  const created = data as unknown as Solicitud

  if (detalles && Array.isArray(detalles) && detalles.length > 0) {
    const rows = detalles.map((d: SolicitudDetalleInsert) => ({ ...d, solicitud_id: created.id }))
    const { data: detIns, error: errD } = await supabase.from('solicitud_detalle').insert(rows).select()
    if (errD) throw errD
    ;(created as any).detalles = detIns as SolicitudDetalle[]
  }

  return created
}

export async function updateSolicitud(id: number, payload: SolicitudUpdate): Promise<Solicitud> {
  const { data, error } = await supabase.from(TABLE).update(payload).eq('id', id).select().maybeSingle()
  if (error) throw error
  if (!data) throw new Error('No se pudo actualizar la solicitud (sin permisos o fila no encontrada)')
  return data as Solicitud
}

// Datos de factura de una solicitud ya APROBADA. El dueno no puede hacer UPDATE directo sobre una solicitud
// Aprobada (policy solicitud_update), asi que pasa por esta funcion de BD, que solo toca las columnas de factura
// y deja registrado quien y cuando (factura_datos_usuario / factura_datos_fecha).
export async function registrarDatosFactura(
  solicitudId: number,
  datos: {
    numero_factura: string | null
    motivo_factura: string | null
    fecha_emision_factura: string | null
    fecha_vencimiento_factura: string | null
    monto_fondo_garantia?: number | null   // solo Factura con Valorizacion; undefined = no tocar
  },
): Promise<void> {
  const { error } = await supabase.rpc('registrar_datos_factura', {
    p_solicitud_id: solicitudId,
    p_numero_factura: datos.numero_factura,
    p_motivo_factura: datos.motivo_factura,
    p_fecha_emision: datos.fecha_emision_factura,
    p_fecha_vencimiento: datos.fecha_vencimiento_factura,
    p_actualizar_fondo: datos.monto_fondo_garantia !== undefined,
    p_monto_fondo_garantia: datos.monto_fondo_garantia ?? null,
  })
  if (error) throw error
}

// id → nombre completo, para mostrar quien hizo cada paso en la Bitacora
export async function getNombresUsuarios(ids: string[]): Promise<Record<string, string>> {
  if (ids.length === 0) return {}
  const { data, error } = await supabase.from('usuario').select('id, nombre_completo').in('id', ids)
  if (error) throw error
  const out: Record<string, string> = {}
  for (const u of (data ?? []) as { id: string; nombre_completo: string | null }[]) {
    if (u.nombre_completo) out[u.id] = u.nombre_completo
  }
  return out
}

export async function deleteSolicitud(id: number): Promise<void> {
  const { error } = await supabase.from(TABLE).delete().eq('id', id)
  if (error) throw error
}

export async function getDetallesBySolicitud(solicitud_id: number): Promise<SolicitudDetalle[]> {
  const { data, error } = await supabase.from('solicitud_detalle').select('*').eq('solicitud_id', solicitud_id)
  if (error) throw error
  return (data ?? []) as SolicitudDetalle[]
}

export async function createDetalle(payload: SolicitudDetalleInsert): Promise<SolicitudDetalle> {
  const { data, error } = await supabase.from('solicitud_detalle').insert(payload).select().maybeSingle()
  if (error) throw error
  return data as SolicitudDetalle
}

export async function updateDetalle(id: number, payload: Partial<SolicitudDetalleInsert>): Promise<SolicitudDetalle> {
  const { data, error } = await supabase.from('solicitud_detalle').update(payload).eq('id', id).select().maybeSingle()
  if (error) throw error
  return data as SolicitudDetalle
}

export async function deleteDetalle(id: number): Promise<void> {
  const { error } = await supabase.from('solicitud_detalle').delete().eq('id', id)
  if (error) throw error
}

const BUCKET = 'solicitud-archivos'

export async function getArchivosBySolicitud(solicitud_id: number): Promise<SolicitudArchivo[]> {
  const { data, error } = await supabase
    .from('solicitud_archivo')
    .select('*')
    .eq('solicitud_id', solicitud_id)
    .order('tipo_archivo')
  if (error) throw error
  return (data ?? []) as SolicitudArchivo[]
}

export async function uploadArchivoSolicitud(
  file: File,
  solicitudId: number,
  tipoArchivo: string,
  comentario?: string | null,
): Promise<SolicitudArchivo> {
  const ext  = file.name.split('.').pop() ?? 'pdf'
  const path = `${solicitudId}/${tipoArchivo.replace(/ /g, '_')}/${Date.now()}.${ext}`

  const { error: storageErr } = await supabase.storage
    .from(BUCKET)
    .upload(path, file, { upsert: true })
  if (storageErr) throw storageErr

  const { data, error } = await supabase
    .from('solicitud_archivo')
    .insert({ solicitud_id: solicitudId, nombre_archivo: file.name, archivo_path: path, tipo_archivo: tipoArchivo, comentario: comentario || null })
    .select()
    .maybeSingle()
  if (error) throw error
  return data as SolicitudArchivo
}

export async function deleteArchivoSolicitud(id: number, path: string): Promise<void> {
  await supabase.storage.from(BUCKET).remove([path])
  const { error } = await supabase.from('solicitud_archivo').delete().eq('id', id)
  if (error) throw error
}

export async function uploadFirma(
  blob: Blob,
  solicitudId: number,
  tipo: 'Firma_Usuario' | 'Firma_Aprobador',
): Promise<SolicitudArchivo> {
  // Eliminar firma anterior si existe
  const existentes = await getArchivosBySolicitud(solicitudId)
  const prev = existentes.find(a => a.tipo_archivo === tipo)
  if (prev) await deleteArchivoSolicitud(prev.id, prev.archivo_path!)

  const path = `${solicitudId}/${tipo}/${Date.now()}.png`
  const { error: storageErr } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/png', upsert: true })
  if (storageErr) throw storageErr

  const { data, error } = await supabase
    .from('solicitud_archivo')
    .insert({ solicitud_id: solicitudId, nombre_archivo: `${tipo}.png`, archivo_path: path, tipo_archivo: tipo })
    .select()
    .maybeSingle()
  if (error) throw error
  return data as SolicitudArchivo
}

export async function getArchivoUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600)
  if (error) throw error
  return data.signedUrl
}

export async function duplicarSolicitud(id: number, userId: string): Promise<Solicitud> {
  const original = await getSolicitudById(id)
  const payload: SolicitudInsert = {
    tipo_id:                        original.tipo_id,
    proyecto_id:                    original.proyecto_id,
    razon_social:                   original.razon_social,
    direccion:                      original.direccion,
    ruc:                            original.ruc,
    contacto_nombre:                original.contacto_nombre,
    contacto_telefono:              original.contacto_telefono,
    contacto_correo:                original.contacto_correo,
    banco:                          original.banco,
    numero_cuenta:                  original.numero_cuenta,
    cuenta_detracciones:            original.cuenta_detracciones,
    forma_pago:                     original.forma_pago,
    forma_pago_id:                  original.forma_pago_id,
    porcentaje_contrato:            original.porcentaje_contrato,
    porcentaje_acumulado_contrato:  original.porcentaje_acumulado_contrato,
    porcentaje_pendiente_contrato:  original.porcentaje_pendiente_contrato,
    condiciones:                    original.condiciones,
    motivo_factura:                 original.motivo_factura,
    fecha_emision_factura:          original.fecha_emision_factura,
    fecha_vencimiento_factura:      original.fecha_vencimiento_factura,
    moneda:                         original.moneda,
    fecha_pedido:                   original.fecha_pedido,
    fecha_requerida:                original.fecha_requerida,
    aplica_igv:                     original.aplica_igv,
    igv_porcentaje:                 original.igv_porcentaje ?? 18,
    monto_exonerado:                original.monto_exonerado ?? 0,
    usuario_creador:                userId,
    detalles: (original.detalles ?? []).map(d => ({
      solicitud_id:   0,
      cantidad:       d.cantidad,
      descripcion:    d.descripcion,
      valor_unitario: d.valor_unitario,
    })),
  }
  return createSolicitud(payload)
}