import { supabase } from '../../../api/supabase'
import ExcelJS from 'exceljs'
import { sanitizeBBVA } from '../../solicitud/constants/bancos'
import { tasaIgv } from '../../solicitud/utils/igv'
import { doiTipoBBVA } from '../../arendir/utils/documento'

// ── Types ─────────────────────────────────────────────────────────────────

export interface ReporteFiltros {
  fechaDesde: string   // YYYY-MM-DD
  fechaHasta: string
  proyectoId?: number | null
  /** Si es true: incluye cualquier estado (no solo Aprobado/Autorizado) y filtra por fecha de creación en vez de fecha de aprobación. Usado por el reporte del EVALUADOR. */
  todosEstados?: boolean
  /** Si es true: todo lo aprobado/autorizado y sin `fecha_pago`, de cualquier mes (ignora fechaDesde/fechaHasta). */
  soloPorPagar?: boolean
}

export interface ReporteRow {
  tipo:           'OC' | 'RxH' | 'Liberalidad' | 'Otros' | 'A Rendir' | 'Reembolso' | 'Caja Chica' | 'Devolución'
  estado:         string | null
  codigo:         string | null
  fecha_solicitud: string | null
  fecha_requerida: string | null
  fecha_aprobada:  string | null
  fecha_emision:   string | null
  requerido_por:  string | null
  area:           string | null
  beneficiario:   string | null
  documento:      string | null
  ruc:            string | null
  proyecto:       string | null
  partida:        string | null
  concepto:       string | null
  moneda:         string
  subtotal_usd:   number
  subtotal_pen:   number
  igv_usd:        number
  igv_pen:        number
  total_usd:      number
  total_pen:      number
  detraccion_codigo: string | null
  detraccion_porcentaje: number | null
  cuenta_detracciones: string | null
  detraccion:     number
  retencion:      number
  retencion_usd?: number
  girar_usd:      number
  girar_pen:      number
  banco:          string | null
  cuenta:         string | null
  correo:         string | null
  fecha_pago:     string | null
  cuenta_pago:    string | null
  fecha_pago_detraccion: string | null
  cuenta_pago_detraccion: string | null
  fecha_pago_retencion?: string | null
  cuenta_pago_retencion?: string | null
  retencion_pagada_pen?: number | null
  // Plan contable (sin tipo de gasto ni código Starsoft)
  pc_cuenta_contable: string | null
  pc_nombre_cuenta:   string | null
  pc_partida:         string | null
  pc_partida_n1:      string | null
  pc_partida_n2:      string | null
  // Archivos adjuntos
  arc_contrato:   boolean
  arc_sustento:   boolean
  arc_cotizacion: boolean
  arc_factura:    boolean
  arc_otros:      boolean
  // Solo Devolucion de Cliente (lo registra Contabilidad al pagar); vacios en los demas modulos
  medio_pago?:    string | null
  numero_cheque?: string | null
}

// ── Helpers ────────────────────────────────────────────────────────────────

async function enrichUsers(ids: (string | null)[]): Promise<Record<string, { nombre: string | null; cargo: string | null; correo: string | null; area: string | null; dni: string | null }>> {
  const clean = [...new Set(ids.filter(Boolean))] as string[]
  if (!clean.length) return {}

  const [usersRes, areasRes] = await Promise.all([
    supabase.from('usuario').select('id, nombre_completo, cargo, correo, dni').in('id', clean),
    supabase.from('area_usuario').select('usuario_id, area_id(nombre)').in('usuario_id', clean).eq('estado', 1),
  ])

  const areaMap: Record<string, string> = {}
  for (const row of (areasRes.data ?? []) as unknown as { usuario_id: string; area_id: { nombre: string } | null }[]) {
    areaMap[row.usuario_id] = row.area_id?.nombre ?? ''
  }

  const result: Record<string, { nombre: string | null; cargo: string | null; correo: string | null; area: string | null; dni: string | null }> = {}
  for (const u of (usersRes.data ?? []) as { id: string; nombre_completo: string | null; cargo: string | null; correo: string | null; dni: string | null }[]) {
    result[u.id] = { nombre: u.nombre_completo, cargo: u.cargo, correo: u.correo, area: areaMap[u.id] ?? null, dni: u.dni }
  }
  return result
}

async function enrichCuentas(ids: (number | null)[]): Promise<Record<number, string>> {
  const clean = [...new Set(ids.filter((id): id is number => id != null))]
  if (!clean.length) return {}
  const { data } = await supabase.from('cuenta_bancaria').select('id, banco, numero_cuenta').in('id', clean)
  const result: Record<number, string> = {}
  for (const c of (data ?? []) as { id: number; banco: string; numero_cuenta: string }[]) {
    result[c.id] = `${c.banco} ${c.numero_cuenta}`
  }
  return result
}

// Plan contable joineado (campos sin tipo de gasto ni código Starsoft)
interface PlanContableJoin {
  cuenta_contable_2020_starsoft: string | null
  nombre_cuenta_contable: string | null
  partida_presupuestal: string | null
  partida_presupuesta_n1: string | null
  partida_presupuesta_n2: string | null
}

const PC_COLS = 'cuenta_contable_2020_starsoft,nombre_cuenta_contable,partida_presupuestal,partida_presupuesta_n1,partida_presupuesta_n2'

function pcFields(pc: PlanContableJoin | null | undefined) {
  return {
    pc_cuenta_contable: pc?.cuenta_contable_2020_starsoft ?? null,
    pc_nombre_cuenta:   pc?.nombre_cuenta_contable ?? null,
    pc_partida:         pc?.partida_presupuestal ?? null,
    pc_partida_n1:      pc?.partida_presupuesta_n1 ?? null,
    pc_partida_n2:      pc?.partida_presupuesta_n2 ?? null,
  }
}

// ── Fetchers ───────────────────────────────────────────────────────────────

async function fetchSolicitudes(filtros: ReporteFiltros): Promise<ReporteRow[]> {
  const { fechaDesde, fechaHasta, proyectoId, todosEstados, soloPorPagar } = filtros
  const dateField = todosEstados ? 'fecha_creacion' : 'fecha_aprobacion'

  let q = supabase
    .from('solicitud')
    .select([
      'id, codigo, tipo_id, usuario_creador, razon_social, ruc, moneda, aplica_igv, igv_porcentaje',
      'numero_factura, numero_rxh, porcentaje_retencion, monto_retencion, monto_retencion_pen',
      'detraccion_id, monto_detraccion, monto_fondo_garantia, monto_exonerado, fecha_aprobacion, fecha_creacion, fecha_requerida, fecha_emision_factura, fecha_pago',
      'cuenta_pago_id, fecha_pago_detraccion, cuenta_pago_detraccion_id, fecha_pago_retencion, cuenta_pago_retencion_id, monto_retencion_pagado_pen',
      'proyecto_id, proyecto_partida_id',
      'banco, numero_cuenta, cuenta_detracciones, contacto_correo',
      'estado_soli:estado_id(nombre)',
      'solicitud_tipo:tipo_id(nombre)',
      'proyecto:proyecto_id(nombre)',
      'proyecto_partida:proyecto_partida_id(nombre)',
      'detraccion:detraccion_id(porcentaje,codigo)',
      `plan_contable:plan_contable_brash!solicitud_plan_contable_id_fkey(${PC_COLS})`,
    ].join(', '))
  q = soloPorPagar
    ? q.is('fecha_pago', null).not('fecha_aprobacion', 'is', null)
    : q.gte(dateField, fechaDesde).lte(dateField, fechaHasta + 'T23:59:59')

  if (proyectoId) q = q.eq('proyecto_id', proyectoId)

  const { data, error } = await q.order(dateField)
  if (error) throw error

  const rows = (data ?? []) as unknown as {
    id: number; codigo: string | null; usuario_creador: string | null
    razon_social: string | null; ruc: string | null; moneda: string | null; aplica_igv: boolean; igv_porcentaje: number | null
    numero_factura: string | null; numero_rxh: string | null
    porcentaje_retencion: number | null; monto_retencion: number | null; monto_retencion_pen: number | null
    monto_detraccion: number | null; monto_fondo_garantia: number | null; monto_exonerado: number | null; fecha_aprobacion: string | null
    fecha_creacion: string | null; fecha_requerida: string | null; fecha_emision_factura: string | null; fecha_pago: string | null
    cuenta_pago_id: number | null; fecha_pago_detraccion: string | null; cuenta_pago_detraccion_id: number | null
    fecha_pago_retencion: string | null; cuenta_pago_retencion_id: number | null; monto_retencion_pagado_pen: number | null
    banco: string | null; numero_cuenta: string | null; cuenta_detracciones: string | null; contacto_correo: string | null
    estado_soli: { nombre: string } | null
    solicitud_tipo: { nombre: string } | null
    proyecto: { nombre: string } | null
    proyecto_partida: { nombre: string } | null
    detraccion: { porcentaje: number; codigo: string | null } | null
    plan_contable: PlanContableJoin | null
  }[]

  // Filter only Aprobado (PostgREST filters on joined tables need manual filter) — salvo modo "todosEstados"
  const aprobadas = todosEstados ? rows : rows.filter(r => r.estado_soli?.nombre === 'Aprobado')
  if (!aprobadas.length) return []

  // Batch detalles
  const ids = aprobadas.map(s => s.id)
  const { data: detRes } = await supabase
    .from('solicitud_detalle')
    .select('solicitud_id, descripcion, cantidad, valor_unitario, valor_total')
    .in('solicitud_id', ids)

  const detallesMap: Record<number, { descripcion: string; valor_total: number }[]> = {}
  for (const d of (detRes ?? []) as { solicitud_id: number; descripcion: string; cantidad: number; valor_unitario: number; valor_total?: number | null }[]) {
    if (!detallesMap[d.solicitud_id]) detallesMap[d.solicitud_id] = []
    detallesMap[d.solicitud_id].push({ descripcion: d.descripcion, valor_total: d.valor_total ?? d.cantidad * d.valor_unitario })
  }

  // Archivos por solicitud
  const { data: archRes } = await supabase
    .from('solicitud_archivo')
    .select('solicitud_id, tipo_archivo')
    .in('solicitud_id', ids)

  const archivosMap: Record<number, Set<string>> = {}
  for (const a of (archRes ?? []) as { solicitud_id: number; tipo_archivo: string | null }[]) {
    if (!archivosMap[a.solicitud_id]) archivosMap[a.solicitud_id] = new Set()
    if (a.tipo_archivo) archivosMap[a.solicitud_id].add(a.tipo_archivo)
  }

  // Enrich users
  const userMap = await enrichUsers(aprobadas.map(s => s.usuario_creador))
  // Facturas con valorizacion pagadas en partes: la columna de cuenta lista todas las cuentas usadas
  const { data: pagosParcRes } = await supabase.from('solicitud_pago').select('solicitud_id, cuenta_pago_id, medio_pago, confirming_entidad').in('solicitud_id', ids).order('id')
  const pagosParc = (pagosParcRes ?? []) as { solicitud_id: number; cuenta_pago_id: number | null; medio_pago: string; confirming_entidad: string | null }[]
  const cuentaMap = await enrichCuentas([...aprobadas.flatMap(s => [s.cuenta_pago_id, s.cuenta_pago_detraccion_id]), ...pagosParc.map(p => p.cuenta_pago_id)])
  const cuentasPorSol: Record<number, string> = {}
  for (const sid of new Set(pagosParc.map(p => p.solicitud_id))) {
    // Un pago por confirming no tiene cuenta de la empresa: se lista como "Confirming (entidad)"
    const etiquetas = [...new Set(pagosParc.filter(p => p.solicitud_id === sid).map(p =>
      p.medio_pago === 'Confirming' ? `Confirming (${p.confirming_entidad})` : cuentaMap[p.cuenta_pago_id as number]).filter(Boolean))]
    cuentasPorSol[sid] = etiquetas.join(' + ')
  }

  return aprobadas.map(s => {
    const arcs = archivosMap[s.id] ?? new Set()
    const isRxH   = s.solicitud_tipo?.nombre === 'Recibo por Honorarios'
    const isLiberalidad = s.solicitud_tipo?.nombre === 'Liberalidad'
    const isOtros = s.solicitud_tipo?.nombre === 'Otros'
    const det      = detallesMap[s.id] ?? []
    const subtotal = det.reduce((sum, d) => sum + d.valor_total, 0)
    const igv      = isRxH || isLiberalidad || isOtros || s.aplica_igv === false ? 0 : subtotal * tasaIgv(s)
    // Operacion exonerada: se suma al total sin IGV (solo pagos a proveedores; 0 en el resto)
    const exonerado = isRxH || isLiberalidad || isOtros ? 0 : Number(s.monto_exonerado ?? 0)
    const total    = subtotal + igv + exonerado
    const detrac   = s.monto_detraccion ?? 0
    const reten    = s.monto_retencion ?? 0
    const fondoGarantia = s.monto_fondo_garantia ?? 0
    const isPEN    = (s.moneda ?? 'PEN') === 'PEN'
    const detracPct = s.detraccion?.porcentaje ?? 0
    // Sin redondear: el redondeo solo aplica al depósito en soles a SUNAT (monto_detraccion),
    // no al monto que se gira en dólares al proveedor.
    const detracUSD = isPEN ? 0 : total * detracPct / 100
    const u        = s.usuario_creador ? (userMap[s.usuario_creador] ?? null) : null

    return {
      tipo:           isRxH ? 'RxH' : isLiberalidad ? 'Liberalidad' : isOtros ? 'Otros' : 'OC',
      estado:         s.estado_soli?.nombre ?? null,
      codigo:         s.codigo,
      fecha_solicitud: s.fecha_creacion,
      fecha_requerida: s.fecha_requerida,
      fecha_aprobada:  s.fecha_aprobacion,
      fecha_emision:   s.fecha_emision_factura,
      requerido_por: u?.nombre ?? null,
      area:         u?.area ?? null,
      beneficiario: s.razon_social,
      documento:    isRxH ? s.numero_rxh : s.numero_factura,
      ruc:          s.ruc,
      proyecto:     s.proyecto?.nombre ?? null,
      concepto:     det[0]?.descripcion ?? null,
      partida:      s.proyecto_partida?.nombre ?? null,
      moneda:       s.moneda ?? 'PEN',
      subtotal_usd: isPEN ? 0 : subtotal,
      subtotal_pen: isPEN ? subtotal : 0,
      igv_usd:      isPEN ? 0 : igv,
      igv_pen:      isPEN ? igv : 0,
      total_usd:    isPEN ? 0 : total,
      total_pen:    isPEN ? total : 0,
      detraccion_codigo: s.detraccion?.codigo ?? null,
      detraccion_porcentaje: s.detraccion?.porcentaje ?? null,
      cuenta_detracciones: s.cuenta_detracciones,
      detraccion:   detrac,
      // En dólares la retención se descuenta del giro en dólares y se paga a SUNAT en soles
      retencion:    isPEN ? reten : Number(s.monto_retencion_pen ?? 0),
      retencion_usd: isPEN ? 0 : reten,
      girar_usd:    isPEN ? 0 : Math.round((total - detracUSD - reten - fondoGarantia) * 100) / 100,
      girar_pen:    isPEN ? total - detrac - reten - fondoGarantia : 0,
      banco:        s.banco,
      cuenta:       s.numero_cuenta,
      correo:       u?.correo ?? null,
      fecha_pago:   s.fecha_pago,
      cuenta_pago:  cuentasPorSol[s.id] ?? (s.cuenta_pago_id ? (cuentaMap[s.cuenta_pago_id] ?? null) : null),
      fecha_pago_detraccion: s.fecha_pago_detraccion,
      cuenta_pago_detraccion: s.cuenta_pago_detraccion_id ? (cuentaMap[s.cuenta_pago_detraccion_id] ?? null) : null,
      fecha_pago_retencion: s.fecha_pago_retencion,
      retencion_pagada_pen: s.fecha_pago_retencion
        ? ((s.moneda ?? 'PEN') === 'USD' ? s.monto_retencion_pagado_pen : s.monto_retencion)
        : null,
      cuenta_pago_retencion: s.cuenta_pago_retencion_id ? (cuentaMap[s.cuenta_pago_retencion_id] ?? null) : null,
      arc_contrato:   arcs.has('Contrato'),
      arc_sustento:   arcs.has('Sustento'),
      arc_cotizacion: arcs.has('Cotizacion'),
      arc_factura:    arcs.has('Factura XML') || arcs.has('Factura PDF'),
      arc_otros:      arcs.has('Cuadro Comparativo') || arcs.has('Recibo Honorario') || arcs.has('Suspension'),
      ...pcFields(s.plan_contable),
    } satisfies ReporteRow
  })
}

async function fetchARendir(filtros: ReporteFiltros): Promise<ReporteRow[]> {
  const { fechaDesde, fechaHasta, proyectoId, todosEstados, soloPorPagar } = filtros
  const dateField = todosEstados ? 'fecha_creacion' : 'fecha_aprobacion'

  let q = supabase
    .from('solicitud_arendir')
    .select(`id, codigo, estado, beneficiario_id, beneficiario_nombre, beneficiario_dni, proyecto_id, proyecto_partida_id, importe, total_reembolso, motivo, moneda, banco, numero_cuenta, cuenta_pago_id, fecha_aprobacion, fecha_creacion, fecha_rendicion, fecha_pago, proyecto:proyecto_id(nombre), proyecto_partida:proyecto_partida_id(nombre), plan_contable:plan_contable_id(${PC_COLS})`)
  q = soloPorPagar
    ? q.is('fecha_pago', null).not('fecha_aprobacion', 'is', null)
    : q.gte(dateField, fechaDesde).lte(dateField, fechaHasta + 'T23:59:59')

  if (!todosEstados) q = q.in('estado', soloPorPagar ? ['Aprobado'] : ['Aprobado', 'Pagado', 'En Revision', 'Cerrado'])
  if (proyectoId) q = q.eq('proyecto_id', proyectoId)
  const { data, error } = await q.order(dateField)
  if (error) throw error

  const rows = (data ?? []) as unknown as {
    id: number; codigo: string | null; estado: string | null; beneficiario_id: string | null
    beneficiario_nombre: string | null; beneficiario_dni: string | null
    importe: number; total_reembolso: number; motivo: string | null; moneda: string | null
    banco: string | null; numero_cuenta: string | null; cuenta_pago_id: number | null; fecha_aprobacion: string | null
    fecha_creacion: string | null; fecha_rendicion: string | null; fecha_pago: string | null
    proyecto: { nombre: string } | null
    proyecto_partida: { nombre: string } | null
    plan_contable: PlanContableJoin | null
  }[]

  if (!rows.length) return []

  const userMap = await enrichUsers(rows.map(r => r.beneficiario_id))
  const cuentaMap = await enrichCuentas(rows.map(r => r.cuenta_pago_id))

  // First detalle concepto + check archivos
  const ids = rows.map(r => r.id)
  const { data: detRes } = await supabase
    .from('solicitud_arendir_detalle')
    .select('solicitud_arendir_id, concepto, archivo_path')
    .in('solicitud_arendir_id', ids)
    .order('id')

  const conceptoMap: Record<number, string> = {}
  const tieneArchivo: Record<number, boolean> = {}
  for (const d of (detRes ?? []) as { solicitud_arendir_id: number; concepto: string; archivo_path: string | null }[]) {
    if (!conceptoMap[d.solicitud_arendir_id]) conceptoMap[d.solicitud_arendir_id] = d.concepto
    if (d.archivo_path) tieneArchivo[d.solicitud_arendir_id] = true
  }

  return rows.map(r => {
    const isPEN = (r.moneda ?? 'PEN') === 'PEN'
    const u     = r.beneficiario_id ? (userMap[r.beneficiario_id] ?? null) : null
    const hasArch = tieneArchivo[r.id] || false
    return {
      tipo:            'A Rendir',
      estado:          r.estado,
      codigo:          r.codigo,
      fecha_solicitud: r.fecha_creacion,
      fecha_requerida: r.fecha_rendicion,
      fecha_aprobada:  r.fecha_aprobacion,
      fecha_emision:   null,
      requerido_por: u?.nombre ?? null,
      area:          u?.area ?? null,
      // el nombre/dni manual (beneficiario distinto de quien crea la solicitud) tiene prioridad
      beneficiario:  r.beneficiario_nombre ?? u?.nombre ?? null,
      documento:     null,
      ruc:           r.beneficiario_dni ?? u?.dni ?? null,
      proyecto:      r.proyecto?.nombre ?? null,
      partida:       r.proyecto_partida?.nombre ?? null,
      concepto:      conceptoMap[r.id] ?? r.motivo ?? 'Rendición de gastos',
      moneda:        r.moneda ?? 'PEN',
      subtotal_usd:  0,
      subtotal_pen:  0,
      igv_usd:       0,
      igv_pen:       0,
      total_usd:     isPEN ? 0 : r.importe,
      total_pen:     isPEN ? r.importe : 0,
      detraccion_codigo: null,
      detraccion_porcentaje: null,
      cuenta_detracciones: null,
      detraccion:    0,
      retencion:     0,
      girar_usd:     isPEN ? 0 : ((r.estado === 'Aprobado' || r.estado === 'Pagado') ? r.importe : r.total_reembolso),
      girar_pen:     isPEN ? ((r.estado === 'Aprobado' || r.estado === 'Pagado') ? r.importe : r.total_reembolso) : 0,
      banco:         r.banco,
      cuenta:        r.numero_cuenta,
      correo:        u?.correo ?? null,
      fecha_pago:    r.fecha_pago,
      cuenta_pago:   r.cuenta_pago_id ? (cuentaMap[r.cuenta_pago_id] ?? null) : null,
      fecha_pago_detraccion: null,
      cuenta_pago_detraccion: null,
      arc_contrato:   false,
      arc_sustento:   hasArch,
      arc_cotizacion: false,
      arc_factura:    false,
      arc_otros:      false,
      ...pcFields(r.plan_contable),
    } satisfies ReporteRow
  })
}

async function fetchReembolso(filtros: ReporteFiltros): Promise<ReporteRow[]> {
  const { fechaDesde, fechaHasta, proyectoId, todosEstados, soloPorPagar } = filtros
  const dateField = todosEstados ? 'fecha_creacion' : 'fecha_aprobacion'

  let q = supabase
    .from('solicitud_reembolso')
    .select(`id, codigo, estado, beneficiario_id, proyecto_id, proyecto_partida_id, total_reembolso, moneda, banco, numero_cuenta, cuenta_pago_id, fecha_aprobacion, fecha_creacion, fecha_requerida, fecha_pago, proyecto:proyecto_id(nombre), proyecto_partida:proyecto_partida_id(nombre), plan_contable:plan_contable_id(${PC_COLS})`)
  q = soloPorPagar
    ? q.is('fecha_pago', null).not('fecha_aprobacion', 'is', null)
    : q.gte(dateField, fechaDesde).lte(dateField, fechaHasta + 'T23:59:59')

  if (!todosEstados) q = q.eq('estado', 'Autorizado')
  if (proyectoId) q = q.eq('proyecto_id', proyectoId)
  const { data, error } = await q.order(dateField)
  if (error) throw error

  const rows = (data ?? []) as unknown as {
    id: number; codigo: string | null; estado: string | null; beneficiario_id: string | null
    total_reembolso: number; moneda: string | null
    banco: string | null; numero_cuenta: string | null; cuenta_pago_id: number | null; fecha_aprobacion: string | null
    fecha_creacion: string | null; fecha_requerida: string | null; fecha_pago: string | null
    proyecto: { nombre: string } | null
    proyecto_partida: { nombre: string } | null
    plan_contable: PlanContableJoin | null
  }[]

  if (!rows.length) return []
  const userMap = await enrichUsers(rows.map(r => r.beneficiario_id))
  const cuentaMap = await enrichCuentas(rows.map(r => r.cuenta_pago_id))

  // First detalle concepto + archivos
  const ids = rows.map(r => r.id)
  const { data: detRes } = await supabase
    .from('solicitud_reembolso_detalle')
    .select('solicitud_reembolso_id, concepto, archivo_path')
    .in('solicitud_reembolso_id', ids)
    .order('id')

  const conceptoMap: Record<number, string> = {}
  const tieneArchivoR: Record<number, boolean> = {}
  for (const d of (detRes ?? []) as { solicitud_reembolso_id: number; concepto: string; archivo_path: string | null }[]) {
    if (!conceptoMap[d.solicitud_reembolso_id]) conceptoMap[d.solicitud_reembolso_id] = d.concepto
    if (d.archivo_path) tieneArchivoR[d.solicitud_reembolso_id] = true
  }

  return rows.map(r => {
    const isPEN = (r.moneda ?? 'PEN') === 'PEN'
    const u     = r.beneficiario_id ? (userMap[r.beneficiario_id] ?? null) : null
    const hasArch = tieneArchivoR[r.id] || false
    return {
      tipo:            'Reembolso',
      estado:          r.estado,
      codigo:          r.codigo,
      fecha_solicitud: r.fecha_creacion,
      fecha_requerida: r.fecha_requerida,
      fecha_aprobada:  r.fecha_aprobacion,
      fecha_emision:   null,
      requerido_por: u?.nombre ?? null,
      area:          u?.area ?? null,
      beneficiario:  u?.nombre ?? null,
      documento:     null,
      ruc:           u?.dni ?? null,
      proyecto:      r.proyecto?.nombre ?? null,
      partida:       r.proyecto_partida?.nombre ?? null,
      concepto:      conceptoMap[r.id] ?? 'Reembolso de gastos',
      moneda:        r.moneda ?? 'PEN',
      subtotal_usd:  0,
      subtotal_pen:  0,
      igv_usd:       0,
      igv_pen:       0,
      total_usd:     isPEN ? 0 : r.total_reembolso,
      total_pen:     isPEN ? r.total_reembolso : 0,
      detraccion_codigo: null,
      detraccion_porcentaje: null,
      cuenta_detracciones: null,
      detraccion:    0,
      retencion:     0,
      girar_usd:     isPEN ? 0 : r.total_reembolso,
      girar_pen:     isPEN ? r.total_reembolso : 0,
      banco:         r.banco,
      cuenta:        r.numero_cuenta,
      correo:        u?.correo ?? null,
      fecha_pago:    r.fecha_pago,
      cuenta_pago:   r.cuenta_pago_id ? (cuentaMap[r.cuenta_pago_id] ?? null) : null,
      fecha_pago_detraccion: null,
      cuenta_pago_detraccion: null,
      arc_contrato:   false,
      arc_sustento:   hasArch,
      arc_cotizacion: false,
      arc_factura:    false,
      arc_otros:      false,
      ...pcFields(r.plan_contable),
    } satisfies ReporteRow
  })
}

async function fetchCajaChica(filtros: ReporteFiltros): Promise<ReporteRow[]> {
  const { fechaDesde, fechaHasta, proyectoId, todosEstados, soloPorPagar } = filtros
  const dateField = todosEstados ? 'fecha_creacion' : 'fecha_aprobacion'

  let q = supabase
    .from('caja_chica')
    .select(`id, codigo, estado, responsable_id, proyecto_id, total_gastos, monto_asignado, banco, cuenta_bbva, cuenta_pago_id, fecha_aprobacion, fecha_creacion, fecha_pago, proyecto:proyecto_id(nombre), plan_contable:plan_contable_id(${PC_COLS})`)
  q = soloPorPagar
    ? q.is('fecha_pago', null).not('fecha_aprobacion', 'is', null)
    : q.gte(dateField, fechaDesde).lte(dateField, fechaHasta + 'T23:59:59')

  if (!todosEstados) q = q.eq('estado', 'Autorizado')
  if (proyectoId) q = q.eq('proyecto_id', proyectoId)
  const { data, error } = await q.order(dateField)
  if (error) throw error

  const rows = (data ?? []) as unknown as {
    id: number; codigo: string | null; estado: string | null; responsable_id: string | null
    total_gastos: number; monto_asignado: number; banco: string; cuenta_bbva: string | null; cuenta_pago_id: number | null
    fecha_aprobacion: string | null; fecha_creacion: string | null; fecha_pago: string | null
    proyecto: { nombre: string } | null
    plan_contable: PlanContableJoin | null
  }[]

  if (!rows.length) return []
  const userMap = await enrichUsers(rows.map(r => r.responsable_id))
  const cuentaMap = await enrichCuentas(rows.map(r => r.cuenta_pago_id))

  return rows.map(r => {
    const u = r.responsable_id ? (userMap[r.responsable_id] ?? null) : null
    return {
      tipo:            'Caja Chica',
      estado:          r.estado,
      codigo:          r.codigo,
      fecha_solicitud: r.fecha_creacion,
      fecha_requerida: null,
      fecha_aprobada:  r.fecha_aprobacion,
      fecha_emision:   null,
      requerido_por:   u?.nombre ?? null,
      area:            u?.area ?? null,
      beneficiario:    u?.nombre ?? null,
      documento:       null,
      ruc:             u?.dni ?? null,
      proyecto:        r.proyecto?.nombre ?? null,
      partida:         null,
      concepto:        'Rendición de caja chica',
      moneda:          'PEN',
      subtotal_usd:    0,
      subtotal_pen:    0,
      igv_usd:         0,
      igv_pen:         0,
      total_usd:       0,
      total_pen:       r.total_gastos,
      detraccion_codigo: null,
      detraccion_porcentaje: null,
      cuenta_detracciones: null,
      detraccion:      0,
      retencion:       0,
      girar_usd:       0,
      girar_pen:       r.total_gastos,
      banco:           r.cuenta_bbva ? r.banco : null,
      cuenta:          r.cuenta_bbva,
      correo:          u?.correo ?? null,
      fecha_pago:      r.fecha_pago,
      cuenta_pago:     r.cuenta_pago_id ? (cuentaMap[r.cuenta_pago_id] ?? null) : null,
      fecha_pago_detraccion: null,
      cuenta_pago_detraccion: null,
      arc_contrato:    false,
      arc_sustento:    false,
      arc_cotizacion:  false,
      arc_factura:     false,
      arc_otros:       false,
      ...pcFields(r.plan_contable),
    } satisfies ReporteRow
  })
}

async function fetchDevoluciones(filtros: ReporteFiltros): Promise<ReporteRow[]> {
  const { fechaDesde, fechaHasta, proyectoId, todosEstados, soloPorPagar } = filtros
  const dateField = todosEstados ? 'fecha_creacion' : 'fecha_aprobacion'

  let q = supabase
    .from('devolucion_cliente')
    .select('id, codigo, estado, creador_id, proyecto_id, cliente_nombre, cliente_dni, concepto, monto, moneda, banco, numero_cuenta, cuenta_pago_id, medio_pago, numero_cheque, sustento_path, boucher_separacion_path, constancia_separacion_path, sustento_desistimiento_path, fecha_aprobacion, fecha_creacion, fecha_pago, proyecto:proyecto_id(nombre), proyecto_partida:proyecto_partida_id(nombre), plan_contable:plan_contable_id(tipo_gasto_costo,codigo_starsoft,cuenta_contable_2020_starsoft,nombre_cuenta_contable,partida_presupuestal,partida_presupuesta_n1,partida_presupuesta_n2)')
  q = soloPorPagar
    ? q.is('fecha_pago', null).not('fecha_aprobacion', 'is', null)
    : q.gte(dateField, fechaDesde).lte(dateField, fechaHasta + 'T23:59:59')

  if (!todosEstados) q = q.eq('estado', 'Autorizado')
  if (proyectoId) q = q.eq('proyecto_id', proyectoId)
  const { data, error } = await q.order(dateField)
  if (error) throw error

  const rows = (data ?? []) as unknown as {
    id: number; codigo: string | null; estado: string | null; creador_id: string | null
    cliente_nombre: string; cliente_dni: string | null; concepto: string | null
    monto: number; moneda: string | null
    banco: string | null; numero_cuenta: string | null; cuenta_pago_id: number | null
    medio_pago: string | null; numero_cheque: string | null
    sustento_path: string | null; boucher_separacion_path: string | null
    constancia_separacion_path: string | null; sustento_desistimiento_path: string | null
    fecha_aprobacion: string | null; fecha_creacion: string | null; fecha_pago: string | null
    proyecto: { nombre: string } | null
    proyecto_partida: { nombre: string } | null
    plan_contable: PlanContableJoin | null
  }[]

  if (!rows.length) return []
  const userMap = await enrichUsers(rows.map(r => r.creador_id))
  const cuentaMap = await enrichCuentas(rows.map(r => r.cuenta_pago_id))

  return rows.map(r => {
    const isPEN = (r.moneda ?? 'PEN') === 'PEN'
    const u     = r.creador_id ? (userMap[r.creador_id] ?? null) : null
    return {
      tipo:            'Devolución',
      estado:          r.estado,
      codigo:          r.codigo,
      fecha_solicitud: r.fecha_creacion,
      fecha_requerida: null,
      fecha_aprobada:  r.fecha_aprobacion,
      fecha_emision:   null,
      requerido_por: u?.nombre ?? null,
      area:          u?.area ?? null,
      beneficiario:  r.cliente_nombre,
      documento:     'Devolución',
      ruc:           r.cliente_dni,
      proyecto:      r.proyecto?.nombre ?? null,
      partida:       r.proyecto_partida?.nombre ?? null,
      concepto:      r.concepto ?? 'Devolución de cliente',
      moneda:        r.moneda ?? 'PEN',
      subtotal_usd:  0,
      subtotal_pen:  0,
      igv_usd:       0,
      igv_pen:       0,
      total_usd:     isPEN ? 0 : r.monto,
      total_pen:     isPEN ? r.monto : 0,
      detraccion_codigo: null,
      detraccion_porcentaje: null,
      cuenta_detracciones: null,
      detraccion:    0,
      retencion:     0,
      girar_usd:     isPEN ? 0 : r.monto,
      girar_pen:     isPEN ? r.monto : 0,
      banco:         r.banco,
      cuenta:        r.numero_cuenta,
      correo:        u?.correo ?? null,
      fecha_pago:    r.fecha_pago,
      cuenta_pago:   r.cuenta_pago_id ? (cuentaMap[r.cuenta_pago_id] ?? null) : null,
      fecha_pago_detraccion: null,
      cuenta_pago_detraccion: null,
      arc_contrato:   false,
      arc_sustento:   !!r.sustento_path,
      arc_cotizacion: false,
      arc_factura:    false,
      arc_otros:      !!(r.boucher_separacion_path || r.constancia_separacion_path || r.sustento_desistimiento_path),
      medio_pago:     r.fecha_pago ? (r.medio_pago ?? 'Transferencia') : null,
      numero_cheque:  r.numero_cheque,
      ...pcFields(r.plan_contable),
    } satisfies ReporteRow
  })
}

export async function getReporteData(filtros: ReporteFiltros): Promise<ReporteRow[]> {
  const [solis, arendir, reembolso, cajaChica, devoluciones] = await Promise.all([
    fetchSolicitudes(filtros),
    fetchARendir(filtros),
    fetchReembolso(filtros),
    fetchCajaChica(filtros),
    fetchDevoluciones(filtros),
  ])
  const dateKey = (r: ReporteRow) => (filtros.todosEstados ? r.fecha_solicitud : r.fecha_aprobada) ?? ''
  return [...solis, ...arendir, ...reembolso, ...cajaChica, ...devoluciones].sort((a, b) =>
    dateKey(a).localeCompare(dateKey(b))
  )
}

// ── Excel Export ───────────────────────────────────────────────────────────

const TIPO_COLOR: Record<string, string> = {
  'OC':        'DDEEFF',
  'RxH':       'E8F5E9',
  'Liberalidad': 'FFE0B2',
  'Otros':       'ECEFF1',
  'A Rendir':  'FFF8E1',
  'Reembolso':   'FCE4EC',
  'Caja Chica':  'F3E5F5',
  'Devolución':  'E0F2F1',
}

const fmtDate = (s: string | null) => {
  if (!s) return ''
  try {
    return new Intl.DateTimeFormat('es-PE').format(new Date(s.includes('T') ? s : s + 'T00:00:00'))
  } catch {
    return 'Fecha inválida'
  }
}

const fmtNum = (n: number) =>
  n === 0 ? '' : n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// SUBTOTAL: muestra el 3er decimal solo si el valor lo tiene (precio unitario con 3 decimales para cuadrar con factura del proveedor)
const fmtNumSmart = (n: number) =>
  n === 0 ? '' : n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 3 })

export async function exportarReporteExcel(
  rows: ReporteRow[],
  filtros: ReporteFiltros,
  proyectoNombre: string,
): Promise<void> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'AVENIR'
  const ws = wb.addWorksheet('Reporte')

  const COLS = [
    { header: '#',               key: 'num',             width: 5  },
    { header: 'MÓDULO',          key: 'tipo',            width: 12 },
    { header: 'ESTADO',          key: 'estado',          width: 14 },
    { header: 'CÓDIGO',          key: 'codigo',          width: 14 },
    { header: 'F. SOLICITUD',    key: 'fecha_solicitud', width: 13 },
    { header: 'F. REQUERIDA',    key: 'fecha_requerida', width: 13 },
    { header: 'F. APROBADA',     key: 'fecha_aprobada',  width: 13 },
    { header: 'F. EMISIÓN',      key: 'fecha_emision',   width: 13 },
    { header: 'REQUERIDO POR',   key: 'requerido_por',   width: 22 },
    { header: 'ÁREA',            key: 'area',            width: 16 },
    { header: 'BENEFICIARIO',    key: 'beneficiario',    width: 28 },
    { header: 'DOCUMENTO',       key: 'documento',       width: 18 },
    { header: 'RUC / DNI',       key: 'ruc',             width: 13 },
    { header: 'EMPRESA',         key: 'proyecto',        width: 20 },
    { header: 'CENTRO DE COSTO',key: 'partida',         width: 16 },
    { header: 'CONCEPTO DE PAGO',key: 'concepto',        width: 35 },
    { header: 'COD. DETRACCIÓN', key: 'detraccion_codigo', width: 14 },
    { header: 'CUENTA CONTABLE', key: 'pc_cuenta_contable', width: 16 },
    { header: 'NOMBRE CUENTA',   key: 'pc_nombre_cuenta',   width: 26 },
    { header: 'PARTIDA PRESUP.', key: 'pc_partida',         width: 18 },
    { header: 'PARTIDA N1',      key: 'pc_partida_n1',      width: 18 },
    { header: 'PARTIDA N2',      key: 'pc_partida_n2',      width: 18 },
    { header: 'SUBTOTAL $',      key: 'subtotal_usd',    width: 13 },
    { header: 'SUBTOTAL S/.',    key: 'subtotal_pen',    width: 13 },
    { header: 'IGV $',           key: 'igv_usd',         width: 12 },
    { header: 'IGV S/.',         key: 'igv_pen',         width: 12 },
    { header: 'TOTAL $',         key: 'total_usd',       width: 13 },
    { header: 'TOTAL S/.',       key: 'total_pen',       width: 13 },
    { header: 'DETRACCIÓN S/.',  key: 'detraccion',      width: 14 },
    { header: 'RETENCIÓN $',     key: 'retencion_usd',   width: 13 },
    { header: 'RETENCIÓN S/.',   key: 'retencion',       width: 14 },
    { header: 'GIRAR $',         key: 'girar_usd',       width: 13 },
    { header: 'GIRAR S/.',       key: 'girar_pen',       width: 13 },
    { header: 'BANCO',           key: 'banco',           width: 16 },
    { header: 'CUENTA / CCI',    key: 'cuenta',          width: 22 },
    { header: 'CORREO',          key: 'correo',          width: 28 },
    { header: 'F. PAGO',         key: 'fecha_pago',      width: 13 },
    { header: 'CUENTA DE PAGO',  key: 'cuenta_pago',     width: 24 },
    { header: 'F. PAGO DETRACCIÓN',     key: 'fecha_pago_detraccion',  width: 16 },
    { header: 'CUENTA PAGO DETRACCIÓN', key: 'cuenta_pago_detraccion', width: 24 },
    { header: 'F. PAGO RETENCIÓN',      key: 'fecha_pago_retencion',   width: 16 },
    { header: 'RETENCIÓN PAGADA S/.',   key: 'retencion_pagada_pen',   width: 18 },
    { header: 'CUENTA PAGO RETENCIÓN',  key: 'cuenta_pago_retencion',  width: 24 },
    { header: 'CONTRATO',        key: 'arc_contrato',    width: 10 },
    { header: 'SUSTENTO',        key: 'arc_sustento',    width: 10 },
    { header: 'COTIZACIÓN',      key: 'arc_cotizacion',  width: 10 },
    { header: 'FACTURA',         key: 'arc_factura',     width: 10 },
    { header: 'OTROS',           key: 'arc_otros',       width: 10 },
    { header: 'MEDIO DE PAGO',   key: 'medio_pago',      width: 18 },
    { header: 'N° CHEQUE',       key: 'numero_cheque',   width: 14 },
  ]

  ws.columns = COLS.map(c => ({ key: c.key, width: c.width }))

  const numCols = COLS.length

  // ── Row 1: Title ─────────────────────────────────────────────
  ws.mergeCells(1, 1, 1, numCols)
  const titleCell = ws.getCell('A1')
  titleCell.value = [
    'AVENIR',
    proyectoNombre ? `  |  EMPRESA: ${proyectoNombre.toUpperCase()}` : '  |  TODAS LAS EMPRESAS',
    filtros.soloPorPagar
      ? '  |  TODO LO PENDIENTE DE PAGO'
      : `  |  PERÍODO: ${fmtDate(filtros.fechaDesde)} — ${fmtDate(filtros.fechaHasta)}`,
  ].join('')
  titleCell.font    = { bold: true, size: 12, color: { argb: 'FFFFFFFF' } }
  titleCell.fill    = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF003D7D' } }
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' }
  ws.getRow(1).height = 22

  // ── Row 2: Column headers ─────────────────────────────────────
  const headerRow = ws.getRow(2)
  headerRow.height = 30
  COLS.forEach((col, i) => {
    const cell = headerRow.getCell(i + 1)
    cell.value = col.header
    cell.font  = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } }
    cell.fill  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F497D' } }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.border = {
      bottom: { style: 'thin', color: { argb: 'FF003D7D' } },
      right:  { style: 'thin', color: { argb: 'FFAAAAAA' } },
    }
  })

  const NUMERIC_KEYS = new Set([
    'subtotal_usd', 'subtotal_pen', 'igv_usd', 'igv_pen', 'total_usd', 'total_pen',
    'detraccion', 'retencion_usd', 'retencion', 'girar_usd', 'girar_pen',
  ])

  // ── Data rows ─────────────────────────────────────────────────
  rows.forEach((row, idx) => {
    const r   = ws.getRow(idx + 3)
    const bg  = TIPO_COLOR[row.tipo] ?? 'FFFFFF'
    const vals = [
      idx + 1,
      row.tipo,
      row.estado,
      row.codigo,
      fmtDate(row.fecha_solicitud),
      fmtDate(row.fecha_requerida),
      fmtDate(row.fecha_aprobada),
      fmtDate(row.fecha_emision),
      row.requerido_por,
      row.area,
      row.beneficiario,
      row.documento,
      row.ruc,
      row.proyecto,
      row.partida,
      row.concepto,
      row.detraccion_codigo,
      row.pc_cuenta_contable,
      row.pc_nombre_cuenta,
      row.pc_partida,
      row.pc_partida_n1,
      row.pc_partida_n2,
      fmtNumSmart(row.subtotal_usd),
      fmtNumSmart(row.subtotal_pen),
      fmtNum(row.igv_usd),
      fmtNum(row.igv_pen),
      fmtNum(row.total_usd),
      fmtNum(row.total_pen),
      fmtNum(row.detraccion),
      fmtNum(row.retencion_usd ?? 0),
      fmtNum(row.retencion),
      fmtNum(row.girar_usd),
      fmtNum(row.girar_pen),
      row.banco,
      row.cuenta,
      row.correo,
      fmtDate(row.fecha_pago),
      row.cuenta_pago,
      fmtDate(row.fecha_pago_detraccion),
      row.cuenta_pago_detraccion,
      fmtDate(row.fecha_pago_retencion ?? null),
      row.retencion_pagada_pen ?? null,
      row.cuenta_pago_retencion ?? null,
      row.arc_contrato   ? 'SI' : '',
      row.arc_sustento   ? 'SI' : '',
      row.arc_cotizacion ? 'SI' : '',
      row.arc_factura    ? 'SI' : '',
      row.arc_otros      ? 'SI' : '',
      row.medio_pago,
      row.numero_cheque,
    ]
    vals.forEach((v, ci) => {
      const cell = r.getCell(ci + 1)
      cell.value = v ?? ''
      cell.font  = { size: 9 }
      cell.fill  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + bg } }
      cell.alignment = { vertical: 'middle', wrapText: false }
      cell.border = { bottom: { style: 'hair', color: { argb: 'FFCCCCCC' } }, right: { style: 'hair', color: { argb: 'FFCCCCCC' } } }
      // Right-align numeric columns
      if (NUMERIC_KEYS.has(COLS[ci].key)) cell.alignment = { horizontal: 'right', vertical: 'middle' }
    })
    r.height = 16
  })

  // ── Totals row ────────────────────────────────────────────────
  const totRow = ws.getRow(rows.length + 3)
  totRow.height = 18
  const totalsMap: Partial<Record<string, number>> = {
    subtotal_usd: rows.reduce((s, r) => s + r.subtotal_usd, 0),
    subtotal_pen: rows.reduce((s, r) => s + r.subtotal_pen, 0),
    igv_usd:      rows.reduce((s, r) => s + r.igv_usd,      0),
    igv_pen:      rows.reduce((s, r) => s + r.igv_pen,      0),
    total_usd:    rows.reduce((s, r) => s + r.total_usd,    0),
    total_pen:    rows.reduce((s, r) => s + r.total_pen,    0),
    detraccion:   rows.reduce((s, r) => s + r.detraccion,   0),
    retencion_usd: rows.reduce((s, r) => s + (r.retencion_usd ?? 0), 0),
    retencion:    rows.reduce((s, r) => s + r.retencion,    0),
    girar_usd:    rows.reduce((s, r) => s + r.girar_usd,    0),
    girar_pen:    rows.reduce((s, r) => s + r.girar_pen,    0),
  }

  const PARTIDA_N2_COL = COLS.findIndex(c => c.key === 'pc_partida_n2') + 1
  ws.mergeCells(rows.length + 3, 1, rows.length + 3, PARTIDA_N2_COL)
  const totLbl = totRow.getCell(1)
  totLbl.value = 'TOTALES'
  totLbl.font  = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } }
  totLbl.fill  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF003D7D' } }
  totLbl.alignment = { horizontal: 'right', vertical: 'middle' }

  COLS.forEach((col, i) => {
    if (i + 1 <= PARTIDA_N2_COL) return
    const sum = totalsMap[col.key]
    if (sum === undefined) return
    const cell = totRow.getCell(i + 1)
    cell.value = fmtNum(sum)
    cell.font  = { bold: true, size: 9 }
    cell.fill  = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD9E1F2' } }
    cell.alignment = { horizontal: 'right', vertical: 'middle' }
  })

  // Freeze header rows
  ws.views = [{ state: 'frozen', xSplit: 0, ySplit: 2 }]

  // Download
  const buf  = await wb.xlsx.writeBuffer()
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href     = url
  a.download = filtros.soloPorPagar ? 'Reporte_por_pagar.xlsx' : `Reporte_${filtros.fechaDesde}_${filtros.fechaHasta}.xlsx`
  a.click()
  URL.revokeObjectURL(url)
}

// ── Excel BBVA (pago masivo consolidado) ────────────────────────────────────

const ESTADOS_PAGABLES = new Set(['Aprobado', 'Autorizado', 'Pagado'])
const REFERENCIA_POR_TIPO: Partial<Record<ReporteRow['tipo'], string>> = {
  'A Rendir':  'A Rendir',
  'Reembolso': 'Reembolso',
  'Devolución': 'Devolucion Cliente',
}

export async function exportarBBVAConsolidado(rows: ReporteRow[]): Promise<number> {
  const pagables = rows.filter(r =>
    r.estado !== null && ESTADOS_PAGABLES.has(r.estado) &&
    !!r.banco && !!r.cuenta &&
    r.medio_pago !== 'Cheque de gerencia'   // un cheque no se paga por el banco en pago masivo
  )
  if (pagables.length === 0) return 0

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Pagos BBVA')

  ws.addRow([
    'DOI tipo', 'DOI Numero', 'Tipo abono', 'Cuenta', 'Nombre del beneficiario',
    'Importe abonar', 'Tipo recibo', 'Numero documento', 'Abono Agrupado', 'Referencia',
    'Indicador de Aviso', 'Medio de aviso', 'Persona Contacto', 'Validacion', 'Moneda',
  ])

  const correlativos: Record<string, number> = {}
  for (const r of pagables) {
    const esFacturable = r.tipo === 'OC' || r.tipo === 'RxH' || r.tipo === 'Liberalidad'
    const numeroDocumento = esFacturable
      ? (r.documento ?? '')
      : String((correlativos[r.tipo] = (correlativos[r.tipo] ?? 0) + 1)).padStart(3, '0')
    const importe = Math.round((r.moneda === 'USD' ? r.girar_usd : r.girar_pen) * 100) / 100

    ws.addRow([
      // 'R' si el documento es un RUC (11 dígitos), 'L' si es DNI — también en A Rendir, cuyo beneficiario puede ser un RUC
      doiTipoBBVA(r.ruc),
      r.ruc ?? '',
      r.banco === 'BBVA' ? 'P' : 'I',
      r.cuenta ?? '',
      sanitizeBBVA(r.beneficiario),
      importe,
      r.tipo === 'Liberalidad' ? 'B' : (esFacturable ? 'F' : 'B'),
      numeroDocumento,
      'N',
      r.tipo === 'Caja Chica' ? (r.codigo ?? '') : (REFERENCIA_POR_TIPO[r.tipo] ?? ''),
      'E',
      r.correo ?? '',
      '',
      '',
      r.moneda === 'USD' ? 'Dólares' : 'Soles',
    ])
  }

  ws.getColumn(6).numFmt = '0.00'

  const buf  = await wb.xlsx.writeBuffer()
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href     = url
  a.download = `pagos_bbva_${new Date().toISOString().slice(0, 10)}.xlsx`
  a.click()
  URL.revokeObjectURL(url)
  return pagables.length
}

// ── Excel Detracciones SPOT (consolidado) ───────────────────────────────────

export async function exportarDetraccionesConsolidado(rows: ReporteRow[]): Promise<number> {
  const conDetraccion = rows.filter(r => r.tipo === 'OC' && !!r.detraccion_codigo)
  if (conDetraccion.length === 0) return 0

  const sinFecha = conDetraccion.filter(r => !r.fecha_emision)
  if (sinFecha.length > 0) {
    throw new Error(`${sinFecha.length} solicitud(es) no tienen fecha de emisión de factura: ${sinFecha.map(r => r.codigo ?? '').join(', ')}`)
  }

  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Detracciones SPOT')

  const headers = [
    'TIPO', 'RUC', 'RAZON SOCIAL', 'DOC', 'CODIGO BS O SERVICIOS',
    'CUENTA DEL PROVEEDOR', 'IMPORTE', 'TIPO OPERACIÓN', 'PERIODO',
    'TIPO DOC', 'SERIE', 'NUMERO',
  ]
  const headerRow = ws.addRow(headers)
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F497D' } }
  ws.columns = [
    { width: 8 }, { width: 14 }, { width: 32 }, { width: 8 }, { width: 20 },
    { width: 20 }, { width: 14 }, { width: 14 }, { width: 12 },
    { width: 10 }, { width: 10 }, { width: 16 },
  ]

  for (const r of conDetraccion) {
    const fechaEmision = new Date(r.fecha_emision! + (r.fecha_emision!.includes('T') ? '' : 'T00:00:00'))
    const [serie, numero] = r.documento?.includes('-')
      ? r.documento.split('-')
      : ['', r.documento ?? '']
    const periodo = fechaEmision.toLocaleDateString('es-PE', { month: '2-digit', year: 'numeric' })

    ws.addRow([
      6,
      r.ruc ?? '',
      r.beneficiario ?? '',
      0,
      r.detraccion_codigo ?? '',
      r.cuenta_detracciones ?? '',
      Math.round(r.detraccion),
      '01',
      periodo,
      '01',
      serie,
      numero,
    ])
  }

  const buf  = await wb.xlsx.writeBuffer()
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href     = url
  a.download = `detracciones_${new Date().toISOString().slice(0, 10)}.xlsx`
  a.click()
  URL.revokeObjectURL(url)
  return conDetraccion.length
}
