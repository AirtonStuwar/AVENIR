import { useEffect, useState } from 'react'
import { FileDown, Filter, X, BarChart2, TrendingUp, Receipt, RefreshCw, FileText, Wallet, RotateCcw, Gift, History } from 'lucide-react'
import toast from 'react-hot-toast'
import { supabase } from '../api/supabase'
import { getReporteData, exportarReporteExcel, exportarBBVAConsolidado, exportarDetraccionesConsolidado } from '../features/reportes/services/reportesService'
import type { ReporteRow, ReporteFiltros } from '../features/reportes/services/reportesService'
import { getCorreccionLogReporte, exportarCorreccionLogExcel, MODULO_LABEL } from '../features/solicitud/services/correccionService'
import type { CorreccionReporteRow } from '../features/solicitud/services/correccionService'
import { useAuthStore } from '../store/authStore'
import { ROLES } from '../features/solicitud/types/solicitud'

const TIPO_BADGE: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
  'OC':        { label: 'OC',        color: 'bg-blue-100 text-blue-700',   icon: <FileText   size={11} /> },
  'RxH':       { label: 'RxH',       color: 'bg-green-100 text-green-700', icon: <FileText   size={11} /> },
  'Liberalidad': { label: 'Liberalidad', color: 'bg-orange-100 text-orange-700', icon: <Gift size={11} /> },
  'Otros':     { label: 'Otros',     color: 'bg-slate-100 text-slate-700',  icon: <FileText   size={11} /> },
  'A Rendir':  { label: 'A Rendir',  color: 'bg-amber-100 text-amber-700', icon: <Receipt    size={11} /> },
  'Reembolso':   { label: 'Reembolso',   color: 'bg-pink-100 text-pink-700',     icon: <RefreshCw  size={11} /> },
  'Caja Chica':  { label: 'Caja Chica',  color: 'bg-purple-100 text-purple-700', icon: <Wallet     size={11} /> },
  'Devolución':  { label: 'Devolución',  color: 'bg-teal-100 text-teal-700',     icon: <RotateCcw  size={11} /> },
}

const fmt = (n: number) => n === 0 ? '—' : `S/ ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtUSD = (n: number) => n === 0 ? '—' : `$ ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fmtDate = (s: string | null) => {
  if (!s) return '—'
  try {
    return new Intl.DateTimeFormat('es-PE').format(new Date(s.includes('T') ? s : s + 'T00:00:00'))
  } catch {
    return 'Fecha inválida'
  }
}

const diasDesde = (s: string | null) => {
  if (!s) return null
  const t = new Date(s.slice(0, 10) + 'T00:00:00').getTime()
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((Date.now() - t) / 86_400_000))
}

// Default: current month
const today = new Date()
const firstOfMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-01`
const todayStr     = today.toISOString().slice(0, 10)

export default function ReportesPage() {
  const { userRole } = useAuthStore()
  const isEvaluador = userRole === ROLES.EVALUADOR
  const isVisualizador = userRole === ROLES.VISUALIZADOR
  const isAdmin = userRole === ROLES.ADMIN

  const [tab, setTab] = useState<'consolidado' | 'correcciones'>('consolidado')

  // ── Correcciones (solo ADMIN) ──
  const [corrRows,     setCorrRows]     = useState<CorreccionReporteRow[]>([])
  const [corrLoading,  setCorrLoading]  = useState(false)
  const [corrExporting, setCorrExporting] = useState(false)
  const [corrFechaDesde, setCorrFechaDesde] = useState(firstOfMonth)
  const [corrFechaHasta, setCorrFechaHasta] = useState(todayStr)
  const [corrModulo,   setCorrModulo]   = useState<string>('')

  const handleBuscarCorrecciones = async () => {
    if (!corrFechaDesde || !corrFechaHasta) { toast.error('Ingresa el rango de fechas'); return }
    setCorrLoading(true)
    try {
      const data = await getCorreccionLogReporte({ fechaDesde: corrFechaDesde, fechaHasta: corrFechaHasta, tabla: corrModulo || null })
      setCorrRows(data)
      if (data.length === 0) toast('Sin correcciones para el período seleccionado.', { icon: 'ℹ️' })
    } catch {
      toast.error('Error al obtener el historial de correcciones')
    } finally {
      setCorrLoading(false)
    }
  }

  const handleExportarCorrecciones = async () => {
    if (corrRows.length === 0) { toast.error('Busca primero los datos antes de exportar'); return }
    setCorrExporting(true)
    try {
      await exportarCorreccionLogExcel(corrRows)
      toast.success('Excel generado correctamente')
    } catch {
      toast.error('Error al generar el Excel')
    } finally {
      setCorrExporting(false)
    }
  }

  const [allRows,       setAllRows]       = useState<ReporteRow[]>([])
  const [loading,       setLoading]       = useState(false)
  const [exporting,     setExporting]     = useState(false)
  const [exportingBBVA, setExportingBBVA] = useState(false)
  const [exportingDetr, setExportingDetr] = useState(false)
  const [proyectos,     setProyectos]     = useState<{ id: number; nombre: string }[]>([])

  const [fechaDesde,    setFechaDesde]    = useState(firstOfMonth)
  const [fechaHasta,    setFechaHasta]    = useState(todayStr)
  const [proyectoId,    setProyectoId]    = useState<number | null>(null)
  // Solo VISUALIZADOR: filtra lo ya exportado/visible entre todo (Aprobado+Pagado) o solo lo que falta pagar
  const [pagoFilter,    setPagoFilter]    = useState<'todos' | 'pendiente'>('todos')
  const soloPorPagar = isVisualizador && pagoFilter === 'pendiente'
  const rows = soloPorPagar ? allRows.filter(r => !r.fecha_pago) : allRows
  const [atrasados, setAtrasados] = useState(0)

  useEffect(() => {
    if (!isVisualizador) return
    getReporteData({ fechaDesde: '', fechaHasta: '', soloPorPagar: true })
      .then(data => setAtrasados(data.filter(r => (r.fecha_aprobada ?? '') < firstOfMonth).length))
      .catch(() => setAtrasados(0))
  }, [isVisualizador])

  // Load projects
  useEffect(() => {
    supabase.from('proyecto').select('id, nombre').order('nombre')
      .then(({ data }) => setProyectos((data ?? []) as { id: number; nombre: string }[]))
  }, [])

  const buscar = async (porPagar: boolean, empresaId: number | null) => {
    if (!porPagar && (!fechaDesde || !fechaHasta)) { toast.error('Ingresa el rango de fechas'); return }
    setLoading(true)
    try {
      const filtros: ReporteFiltros = { fechaDesde, fechaHasta, proyectoId: empresaId, todosEstados: isEvaluador, soloPorPagar: porPagar }
      const data = await getReporteData(filtros)
      setAllRows(data)
      if (data.length === 0) toast(porPagar ? 'No hay nada pendiente de pago.' : 'Sin registros para el período seleccionado.', { icon: 'ℹ️' })
    } catch {
      toast.error('Error al obtener datos del reporte')
    } finally {
      setLoading(false)
    }
  }

  const handleBuscar = () => buscar(soloPorPagar, proyectoId)
  const verPendientes = () => {
    setPagoFilter('pendiente')
    setProyectoId(null)
    void buscar(true, null)
  }

  const handleExportar = async () => {
    if (rows.length === 0) { toast.error('Busca primero los datos antes de exportar'); return }
    setExporting(true)
    try {
      const proyecto = proyectos.find(p => p.id === proyectoId)?.nombre ?? ''
      await exportarReporteExcel(rows, { fechaDesde, fechaHasta, proyectoId, todosEstados: isEvaluador, soloPorPagar }, proyecto)
      toast.success('Excel generado correctamente')
    } catch {
      toast.error('Error al generar el Excel')
    } finally {
      setExporting(false)
    }
  }

  const handleExportarBBVA = async () => {
    if (rows.length === 0) { toast.error('Busca primero los datos antes de exportar'); return }
    setExportingBBVA(true)
    try {
      const n = await exportarBBVAConsolidado(rows)
      if (n === 0) toast('No hay registros pagables (Aprobado/Autorizado/Pagado con banco y cuenta) en este período.', { icon: 'ℹ️' })
      else toast.success(`Excel BBVA generado con ${n} registro${n > 1 ? 's' : ''}`)
    } catch {
      toast.error('Error al generar el Excel BBVA')
    } finally {
      setExportingBBVA(false)
    }
  }

  const handleExportarDetracciones = async () => {
    if (rows.length === 0) { toast.error('Busca primero los datos antes de exportar'); return }
    setExportingDetr(true)
    try {
      const n = await exportarDetraccionesConsolidado(rows)
      if (n === 0) toast('No hay solicitudes OC con detracción en este período.', { icon: 'ℹ️' })
      else toast.success(`Excel de Detracciones generado con ${n} registro${n > 1 ? 's' : ''}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al generar el Excel de Detracciones')
    } finally {
      setExportingDetr(false)
    }
  }

  const limpiar = () => {
    setFechaDesde(firstOfMonth)
    setFechaHasta(todayStr)
    setProyectoId(null)
    setPagoFilter('todos')
    setAllRows([])
  }

  // Stats
  const byTipo = (tipo: string) => rows.filter(r => r.tipo === tipo)
  const sumPEN = (rs: ReporteRow[]) => rs.reduce((s, r) => s + r.girar_pen, 0)
  const sumUSD = (rs: ReporteRow[]) => rs.reduce((s, r) => s + r.girar_usd, 0)

  const INPUT = 'rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/20 focus:border-[#003D7D]/50 focus:bg-white transition-all'
  const LABEL = 'block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1'

  return (
    <div className="min-h-screen bg-gray-50">

      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-6 py-5 flex items-center gap-3 shadow-sm">
        <BarChart2 size={20} className="text-[#003D7D]" />
        <div>
          <h1 className="text-base font-semibold text-gray-900">Reportes</h1>
          <p className="text-xs text-gray-400">
            {isEvaluador
              ? 'Todos los estados de los 5 módulos, filtrado por fecha de creación'
              : 'Exporta solicitudes aprobadas, A Rendir y Reembolsos autorizados'}
          </p>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-6 py-8 space-y-6">

        {/* Tabs (solo ADMIN ve "Correcciones") */}
        {isAdmin && (
          <div className="flex items-center gap-2 border-b border-gray-200">
            <button onClick={() => setTab('consolidado')}
              className={`flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
                tab === 'consolidado' ? 'border-[#003D7D] text-[#003D7D]' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
              <BarChart2 size={14} /> Consolidado
            </button>
            <button onClick={() => setTab('correcciones')}
              className={`flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
                tab === 'correcciones' ? 'border-[#003D7D] text-[#003D7D]' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
              <History size={14} /> Correcciones
            </button>
          </div>
        )}

        {tab === 'correcciones' && isAdmin && (
          <>
            <div className="bg-white rounded-2xl border border-gray-200 shadow-sm px-6 py-5">
              <div className="flex items-center gap-2 mb-4">
                <Filter size={14} className="text-[#003D7D]" />
                <h2 className="text-sm font-semibold text-[#003D7D] uppercase tracking-wide">Filtros</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={LABEL}>Fecha desde *</label>
                  <input type="date" className={INPUT + ' w-full'} value={corrFechaDesde}
                    onChange={e => setCorrFechaDesde(e.target.value)} />
                </div>
                <div>
                  <label className={LABEL}>Fecha hasta *</label>
                  <input type="date" className={INPUT + ' w-full'} value={corrFechaHasta}
                    onChange={e => setCorrFechaHasta(e.target.value)} />
                </div>
                <div>
                  <label className={LABEL}>Módulo (opcional)</label>
                  <select className={INPUT + ' w-full'} value={corrModulo}
                    onChange={e => setCorrModulo(e.target.value)}>
                    <option value="">Todos los módulos</option>
                    {Object.entries(MODULO_LABEL).map(([tabla, label]) => (
                      <option key={tabla} value={tabla}>{label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex items-center gap-3 mt-4">
                <button onClick={handleBuscarCorrecciones} disabled={corrLoading}
                  className="px-5 py-2.5 rounded-xl bg-[#003D7D] text-white text-sm font-medium flex items-center gap-2 hover:bg-[#002D5C] disabled:opacity-50 transition-all">
                  {corrLoading
                    ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" /> Buscando…</>
                    : <><Filter size={14} /> Buscar</>}
                </button>
                {corrRows.length > 0 && (
                  <button onClick={handleExportarCorrecciones} disabled={corrExporting}
                    className="ml-auto px-5 py-2.5 rounded-xl bg-green-600 text-white text-sm font-medium flex items-center gap-2 hover:bg-green-700 disabled:opacity-50 transition-all">
                    {corrExporting
                      ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" /> Generando…</>
                      : <><FileDown size={14} /> Exportar Excel ({corrRows.length})</>}
                  </button>
                )}
              </div>
            </div>

            {corrRows.length > 0 && (
              <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b border-gray-100">
                  <h2 className="text-sm font-semibold text-gray-800">Vista previa — {corrRows.length} correcciones</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-gray-50 border-b border-gray-100">
                        {['Fecha', 'Módulo', 'Código', 'Campo', 'Antes', 'Después', 'Categoría', 'Motivo', 'Corregido por'].map(h => (
                          <th key={h} className="px-3 py-2.5 text-left font-semibold text-gray-500 uppercase tracking-wide whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {corrRows.map(row => (
                        <tr key={row.id} className="hover:bg-gray-50/80 transition-colors">
                          <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{fmtDate(row.fecha_creacion)}</td>
                          <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{row.modulo}</td>
                          <td className="px-3 py-2 font-mono text-gray-600 whitespace-nowrap">{row.codigo ?? `#${row.registro_id}`}</td>
                          <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{row.campo}</td>
                          <td className="px-3 py-2 text-gray-500 max-w-[160px] truncate">{row.valor_anterior ?? '—'}</td>
                          <td className="px-3 py-2 text-gray-800 max-w-[160px] truncate">{row.valor_nuevo ?? '—'}</td>
                          <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{row.categoria}</td>
                          <td className="px-3 py-2 text-gray-500 max-w-[200px] truncate">{row.motivo ?? '—'}</td>
                          <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{row.corregido_por ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {!corrLoading && corrRows.length === 0 && (
              <div className="flex flex-col items-center justify-center h-48 gap-3 text-gray-400">
                <History size={36} className="text-gray-200" />
                <p className="text-sm">Selecciona el período y haz clic en <strong>Buscar</strong> para ver el historial de correcciones.</p>
              </div>
            )}
          </>
        )}

        {tab === 'consolidado' && <>

        {isVisualizador && atrasados > 0 && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3">
            <p className="text-sm text-amber-800">
              Tienes <strong>{atrasados}</strong> {atrasados === 1 ? 'pago pendiente' : 'pagos pendientes'} de meses anteriores.
            </p>
            <button onClick={verPendientes} disabled={loading}
              className="shrink-0 rounded-xl bg-amber-600 px-4 py-2 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50 transition-all">
              Ver todo lo por pagar
            </button>
          </div>
        )}

        {/* Filters */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm px-6 py-5">
          <div className="flex items-center gap-2 mb-4">
            <Filter size={14} className="text-[#003D7D]" />
            <h2 className="text-sm font-semibold text-[#003D7D] uppercase tracking-wide">Filtros</h2>
          </div>
          <div className={`grid grid-cols-1 sm:grid-cols-3 ${isVisualizador && !soloPorPagar ? 'lg:grid-cols-4' : ''} gap-4`}>
            {!soloPorPagar && <>
            <div>
              <label className={LABEL}>Fecha desde{isEvaluador ? ' (creación)' : ''} *</label>
              <input type="date" className={INPUT + ' w-full'} value={fechaDesde}
                onChange={e => setFechaDesde(e.target.value)} />
            </div>
            <div>
              <label className={LABEL}>Fecha hasta{isEvaluador ? ' (creación)' : ''} *</label>
              <input type="date" className={INPUT + ' w-full'} value={fechaHasta}
                onChange={e => setFechaHasta(e.target.value)} />
            </div>
            </>}
            <div>
              <label className={LABEL}>Empresa (opcional)</label>
              <select className={INPUT + ' w-full'} value={proyectoId ?? ''}
                onChange={e => setProyectoId(e.target.value ? Number(e.target.value) : null)}>
                <option value="">Todas las empresas</option>
                {proyectos.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </select>
            </div>
            {isVisualizador && (
              <div>
                <label className={LABEL}>Estado de pago</label>
                <select className={INPUT + ' w-full'} value={pagoFilter}
                  onChange={e => { setPagoFilter(e.target.value as 'todos' | 'pendiente'); setAllRows([]) }}>
                  <option value="todos">Aprobado y Pagado</option>
                  <option value="pendiente">Solo por pagar</option>
                </select>
              </div>
            )}
          </div>
          {soloPorPagar && (
            <p className="mt-3 text-xs text-gray-500">
              Muestra todo lo aprobado y aún sin pagar, de cualquier mes. Lo más antiguo sale primero.
            </p>
          )}
          <div className="flex items-center gap-3 mt-4">
            <button onClick={handleBuscar} disabled={loading}
              className="px-5 py-2.5 rounded-xl bg-[#003D7D] text-white text-sm font-medium flex items-center gap-2 hover:bg-[#002D5C] disabled:opacity-50 transition-all">
              {loading
                ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" /> Buscando…</>
                : <><Filter size={14} /> Buscar</>}
            </button>
            {(proyectoId || rows.length > 0) && (
              <button onClick={limpiar}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50 transition-all">
                <X size={13} /> Limpiar
              </button>
            )}
            {rows.length > 0 && (
              <button onClick={handleExportar} disabled={exporting}
                className={`${isVisualizador ? '' : 'ml-auto '}px-5 py-2.5 rounded-xl bg-green-600 text-white text-sm font-medium flex items-center gap-2 hover:bg-green-700 disabled:opacity-50 transition-all`}>
                {exporting
                  ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" /> Generando…</>
                  : <><FileDown size={14} /> Exportar Excel ({rows.length})</>}
              </button>
            )}
            {rows.length > 0 && isVisualizador && (
              <button onClick={handleExportarBBVA} disabled={exportingBBVA}
                className="ml-auto px-5 py-2.5 rounded-xl bg-[#003D7D] text-white text-sm font-medium flex items-center gap-2 hover:bg-[#002D5C] disabled:opacity-50 transition-all">
                {exportingBBVA
                  ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" /> Generando…</>
                  : <><FileDown size={14} /> Excel BBVA</>}
              </button>
            )}
            {rows.length > 0 && isVisualizador && (
              <button onClick={handleExportarDetracciones} disabled={exportingDetr}
                className="px-5 py-2.5 rounded-xl bg-purple-600 text-white text-sm font-medium flex items-center gap-2 hover:bg-purple-700 disabled:opacity-50 transition-all">
                {exportingDetr
                  ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" /> Generando…</>
                  : <><FileDown size={14} /> Excel Detracciones</>}
              </button>
            )}
          </div>
        </div>

        {/* KPI summary */}
        {rows.length > 0 && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {(['OC', 'RxH', 'Liberalidad', 'Otros', 'A Rendir', 'Reembolso', 'Caja Chica', 'Devolución'] as const).map(tipo => {
                const rs = byTipo(tipo)
                const badge = TIPO_BADGE[tipo]
                return (
                  <div key={tipo} className="bg-white rounded-2xl border border-gray-200 shadow-sm px-5 py-4">
                    <div className="flex items-center gap-2 mb-2">
                      <span className={`flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full ${badge.color}`}>
                        {badge.icon} {badge.label}
                      </span>
                      <span className="ml-auto text-lg font-bold text-gray-800">{rs.length}</span>
                    </div>
                    <p className="text-xs text-gray-500">Girar S/. <span className="font-semibold text-gray-800">{fmt(sumPEN(rs))}</span></p>
                    {sumUSD(rs) > 0 && <p className="text-xs text-gray-500">Girar $ <span className="font-semibold text-gray-800">{fmtUSD(sumUSD(rs))}</span></p>}
                  </div>
                )
              })}
            </div>

            {/* Totals bar */}
            <div className="bg-[#003D7D] rounded-2xl px-6 py-4 flex flex-wrap gap-6">
              <div>
                <p className="text-xs text-white/60 uppercase tracking-wide">Total registros</p>
                <p className="text-xl font-bold text-white">{rows.length}</p>
              </div>
              <div>
                <p className="text-xs text-white/60 uppercase tracking-wide">Girar S/. total</p>
                <p className="text-xl font-bold text-white">{fmt(rows.reduce((s, r) => s + r.girar_pen, 0))}</p>
              </div>
              {rows.some(r => r.girar_usd > 0) && (
                <div>
                  <p className="text-xs text-white/60 uppercase tracking-wide">Girar $ total</p>
                  <p className="text-xl font-bold text-white">{fmtUSD(rows.reduce((s, r) => s + r.girar_usd, 0))}</p>
                </div>
              )}
              <div>
                <p className="text-xs text-white/60 uppercase tracking-wide">Detracción S/.</p>
                <p className="text-xl font-bold text-white">{fmt(rows.reduce((s, r) => s + r.detraccion, 0))}</p>
              </div>
              <div>
                <p className="text-xs text-white/60 uppercase tracking-wide">Retención S/.</p>
                <p className="text-xl font-bold text-white">{fmt(rows.reduce((s, r) => s + r.retencion, 0))}</p>
              </div>
            </div>

            {/* Preview table */}
            <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-gray-800">Vista previa — {rows.length} registros</h2>
                <button onClick={handleExportar} disabled={exporting}
                  className="flex items-center gap-1.5 text-xs font-medium text-green-700 hover:text-green-800 transition-colors">
                  <FileDown size={13} /> Exportar Excel
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-100">
                      {['#','Módulo','Estado','Código','F.Solic.','F.Req.','F.Aprob.',...(soloPorPagar ? ['Días sin pagar'] : []),'F.Emis.','Beneficiario','Empresa','Concepto','Total S/.','Total $','Girar S/.','Girar $'].map(h => (
                        <th key={h} className="px-3 py-2.5 text-left font-semibold text-gray-500 uppercase tracking-wide whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {rows.map((row, i) => {
                      const badge = TIPO_BADGE[row.tipo]
                      return (
                        <tr key={i} className="hover:bg-gray-50/80 transition-colors">
                          <td className="px-3 py-2 text-gray-400">{i + 1}</td>
                          <td className="px-3 py-2">
                            <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-semibold ${badge.color}`}>
                              {badge.icon} {row.tipo}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{row.estado ?? '—'}</td>
                          <td className="px-3 py-2 font-mono text-gray-600">{row.codigo ?? '—'}</td>
                          <td className="px-3 py-2 text-gray-500 text-xs whitespace-nowrap">{fmtDate(row.fecha_solicitud)}</td>
                          <td className="px-3 py-2 text-gray-500 text-xs whitespace-nowrap">{fmtDate(row.fecha_requerida)}</td>
                          <td className="px-3 py-2 text-gray-500 text-xs whitespace-nowrap">{fmtDate(row.fecha_aprobada)}</td>
                          {soloPorPagar && <td className="px-3 py-2 text-center font-semibold text-amber-700">{diasDesde(row.fecha_aprobada) ?? '—'}</td>}
                          <td className="px-3 py-2 text-gray-500 text-xs whitespace-nowrap">{fmtDate(row.fecha_emision)}</td>
                          <td className="px-3 py-2 font-medium text-gray-800 max-w-[160px] truncate">{row.beneficiario ?? '—'}</td>
                          <td className="px-3 py-2 text-gray-600 max-w-[120px] truncate">{row.proyecto ?? '—'}</td>
                          <td className="px-3 py-2 text-gray-600 max-w-[180px] truncate">{row.concepto ?? '—'}</td>
                          <td className="px-3 py-2 text-right font-medium text-gray-800">{row.total_pen > 0 ? fmt(row.total_pen) : '—'}</td>
                          <td className="px-3 py-2 text-right font-medium text-gray-800">{row.total_usd > 0 ? fmtUSD(row.total_usd) : '—'}</td>
                          <td className="px-3 py-2 text-right font-bold text-[#003D7D]">{row.girar_pen > 0 ? fmt(row.girar_pen) : '—'}</td>
                          <td className="px-3 py-2 text-right font-bold text-[#003D7D]">{row.girar_usd > 0 ? fmtUSD(row.girar_usd) : '—'}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {/* Empty state */}
        {!loading && rows.length === 0 && (
          <div className="flex flex-col items-center justify-center h-48 gap-3 text-gray-400">
            <TrendingUp size={36} className="text-gray-200" />
            <p className="text-sm">{soloPorPagar ? 'Haz clic en' : 'Selecciona el período y haz clic en'} <strong>Buscar</strong> para generar el reporte.</p>
          </div>
        )}
        </>}
      </div>
    </div>
  )
}
