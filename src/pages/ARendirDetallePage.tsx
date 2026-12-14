import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { useDocumentoDuplicado } from '../features/solicitud/services/documentoDuplicadoService'
import AlertaDocumentoDuplicado from '../features/solicitud/components/AlertaDocumentoDuplicado'
import { pdf } from '@react-pdf/renderer'
import ExcelJS from 'exceljs'
import {
  ChevronLeft, Loader2, CheckCircle2, Download, ExternalLink,
  Plus, Trash2, Pencil, Upload, Send, ShieldAlert,
} from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { ROLES } from '../features/solicitud/types/solicitud'
import PagoModal from '../features/solicitud/components/PagoModal'
import ConfirmModal from '../features/solicitud/components/ConfirmModal'
import CorreccionModal from '../features/solicitud/components/CorreccionModal'
import EditarDatosARendirModal from '../features/arendir/components/EditarDatosARendirModal'
import { registrarCorreccion } from '../features/solicitud/services/correccionService'
import type { CategoriaCorreccion } from '../features/solicitud/services/correccionService'
import {
  getARendirById,
  cancelarARendir,
  enviarARevisionARendir,
  marcarEvaluadoARendir,
  devolverDesdeEvaluacionARendir,
  reenviarDesdeDevueltoARendir,
  aprobarARendir,
  rechazarARendir,
  devolverARendir,
  reenviarContabilidadARendir,
  marcarPagadoARendir,
  enviarRendicion,
  devolverRendicion,
  cerrarRendicion,
  getArchivoUrl,
  uploadFirmaARendir,
  addDetalle,
  updateDetalle,
  deleteDetalle,
  uploadDetalleArchivo,
  uploadSustento,
  updateARendir,
  registrarSustentoARendir,
} from '../features/arendir/services/arendirService'
import type { SolicitudARendir, ARendirDetalle } from '../features/arendir/types/arendir'
import CuentaContableSelect from '../features/solicitud/components/CuentaContableSelect'
import { getPlanContable } from '../features/solicitud/services/solicitudService'
import type { PlanContable } from '../features/solicitud/types/solicitud'
import { tipoDocBeneficiario } from '../features/arendir/utils/documento'
import { ARendirPDF } from '../features/arendir/components/ARendirPDF'
import FirmaModal from '../features/solicitud/components/FirmaModal'
import BitacoraEventos from '../features/solicitud/components/BitacoraEventos'
import { fmtDateHora } from '../features/solicitud/components/Bitacora'
import type { PasoBitacora } from '../features/solicitud/components/Bitacora'
import { getUserFirmaBlob } from '../features/usuario/services/usuarioService'
import logoUrl from '../assets/avenir-logo.png'

// ── Helpers ────────────────────────────────────────────────────
function fmtMoney(val: number | null, moneda = 'PEN') {
  if (val == null) return '—'
  const sym = moneda === 'USD' ? '$ ' : 'S/ '
  const loc = moneda === 'USD' ? 'en-US' : 'es-PE'
  return `${sym}${val.toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function fmtDate(val: string | null) {
  if (!val) return '—'
  return new Date(val.includes('T') ? val : val + 'T00:00:00').toLocaleDateString('es-PE')
}

// Etiquetas visibles distintas al valor guardado en BD — el valor interno no cambia,
// sigue siendo 'En Revision'/'En Evaluación' en filtros y queries.
function estadoLabelARendir(estado: string) {
  if (estado === 'En Revision') return 'En Rendición'
  if (estado === 'En Evaluación') return 'En Revision'
  return estado
}

function EstadoBadge({ estado }: { estado: SolicitudARendir['estado'] }) {
  const map: Record<string, string> = {
    'Pendiente':     'bg-yellow-100 text-yellow-800',
    'En Evaluación': 'bg-blue-100 text-blue-800',
    'Evaluado':      'bg-purple-100 text-purple-800',
    'Devuelto':      'bg-orange-100 text-orange-800',
    'Aprobado':      'bg-emerald-100 text-emerald-800',
    'Rechazado':     'bg-red-100 text-red-800',
    'Pagado':        'bg-blue-100 text-blue-800',
    'En Revision':   'bg-purple-100 text-purple-800',
    'Cerrado':       'bg-green-100 text-green-800',
    'Observado':     'bg-amber-100 text-amber-800',
    'Cancelado':     'bg-gray-100 text-gray-500',
  }
  return (
    <span className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold ${map[estado] ?? 'bg-gray-100 text-gray-700'}`}>
      {estadoLabelARendir(estado)}
    </span>
  )
}

// ── Page ───────────────────────────────────────────────────────
export default function ARendirDetallePage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { user, userRole, usuarioProfile } = useAuthStore()

  const [solicitud,     setSolicitud]     = useState<SolicitudARendir | null>(null)
  const [detalles,      setDetalles]      = useState<ARendirDetalle[]>([])
  const [avisoSustentoOpen, setAvisoSustentoOpen] = useState(false)
  const [loading,       setLoading]       = useState(true)
  const [actionLoading, setActionLoading] = useState(false)

  // Detalle form
  const [detFormOpen, setDetFormOpen] = useState(false)
  const [detEditId,   setDetEditId]   = useState<number | null>(null)
  const [detFecha,    setDetFecha]    = useState('')
  const [detProv,     setDetProv]     = useState('')
  const [detTipoDoc,  setDetTipoDoc]  = useState('FACTURA')
  const [detNumDoc,   setDetNumDoc]   = useState('')
  // N° de documento ya registrado en otro lugar (solo aviso)
  const docDuplicado = useDocumentoDuplicado(detFormOpen ? detNumDoc : '', 'arendir', detEditId, solicitud?.codigo, detProv)
  const [detConcepto, setDetConcepto] = useState('')
  const [detImporte,  setDetImporte]  = useState('')
  const [detArchivo,  setDetArchivo]  = useState<File | null>(null)
  const [detSaving,   setDetSaving]   = useState(false)
  const [detCuentaRef, setDetCuentaRef] = useState<number | null>(null)
  const [planOpciones, setPlanOpciones] = useState<PlanContable[]>([])
  const [uploadingSustento, setUploadingSustento] = useState(false)

  const TIPOS_DOC = ['FACTURA', 'RECIBO', 'BOLETA', 'PLLA-MOV', 'TICKET', 'OTRO']

  const resetDetForm = () => {
    setDetFormOpen(false); setDetEditId(null); setDetFecha(''); setDetProv('')
    setDetTipoDoc('FACTURA'); setDetNumDoc(''); setDetConcepto(''); setDetImporte(''); setDetArchivo(null); setDetCuentaRef(null)
  }
  const openDetAdd = () => { resetDetForm(); setDetFormOpen(true) }
  const openDetEdit = (d: ARendirDetalle) => {
    setDetEditId(d.id); setDetFecha(d.fecha_documento ?? ''); setDetProv(d.proveedor ?? '')
    setDetTipoDoc(d.tipo_documento ?? 'FACTURA'); setDetNumDoc(d.numero_documento ?? '')
    setDetConcepto(d.concepto ?? ''); setDetImporte(String(d.importe)); setDetArchivo(null); setDetCuentaRef(d.cuenta_referencia_id ?? null); setDetFormOpen(true)
  }

  const handleDetSave = async () => {
    if (!solicitud || !id) return
    if (!detFecha || !detProv.trim() || !detConcepto.trim() || !detImporte) {
      toast.error('Completa fecha, proveedor, concepto e importe'); return
    }
    setDetSaving(true)
    try {
      let archivoPath: string | null = null
      if (detArchivo) {
        archivoPath = await uploadDetalleArchivo(detArchivo, solicitud.id, detEditId ?? 0)
      }
      if (detEditId) {
        await updateDetalle(detEditId, {
          fecha_documento: detFecha, proveedor: detProv.trim(), tipo_documento: detTipoDoc,
          numero_documento: detNumDoc.trim() || null, concepto: detConcepto.trim(),
          importe: parseFloat(detImporte), cuenta_referencia_id: detCuentaRef, ...(archivoPath ? { archivo_path: archivoPath } : {}),
        })
        toast.success('Gasto actualizado')
      } else {
        const nuevo = await addDetalle({
          solicitud_arendir_id: solicitud.id, fecha_documento: detFecha,
          proveedor: detProv.trim(), tipo_documento: detTipoDoc,
          numero_documento: detNumDoc.trim() || null, concepto: detConcepto.trim(),
          importe: parseFloat(detImporte), archivo_path: archivoPath, cuenta_referencia_id: detCuentaRef,
        })
        if (detArchivo && !archivoPath) {
          const path = await uploadDetalleArchivo(detArchivo, solicitud.id, nuevo.id)
          await updateDetalle(nuevo.id, { archivo_path: path })
        }
        toast.success('Gasto agregado')
      }
      resetDetForm()
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } catch {
      toast.error('Error al guardar')
    } finally {
      setDetSaving(false)
    }
  }

  const handleDetDelete = async (det: ARendirDetalle) => {
    if (!id) return
    try {
      await deleteDetalle(det.id, det.archivo_path)
      toast.success('Gasto eliminado')
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } catch { toast.error('Error al eliminar') }
  }

  // Modales
  const [pagoOpen,      setPagoOpen]      = useState(false)
  const [firmaOpen,     setFirmaOpen]     = useState(false)
  const [aprobarOpen,   setAprobarOpen]   = useState(false)
  const [aprobarComent, setAprobarComent] = useState('')
  const [aprobarLoading, setAprobarLoading] = useState(false)
  const [devolverOpen,   setDevolverOpen]   = useState(false)
  const [devolverComent, setDevolverComent] = useState('')
  const [rechazarOpen,   setRechazarOpen]   = useState(false)
  const [rechazarComent, setRechazarComent] = useState('')
  const [cerrarOpen,         setCerrarOpen]         = useState(false)
  const [cerrarFallbackOpen, setCerrarFallbackOpen] = useState(false)
  const [envioCuentaOpen,    setEnvioCuentaOpen]    = useState(false)
  const [cuentaDevolucionSel, setCuentaDevolucionSel] = useState<number | null>(null)
  const [fechaDevolucionSel,  setFechaDevolucionSel]  = useState<string | null>(null)
  const [correccionOpen, setCorreccionOpen] = useState(false)
  const [editarDatosOpen, setEditarDatosOpen] = useState(false)
  const [cancelarOpen, setCancelarOpen] = useState(false)

  // Catalogo de cuentas contables (solo de referencia por gasto)
  useEffect(() => { getPlanContable().then(setPlanOpciones).catch(() => {}) }, [])

  useEffect(() => {
    if (!id) return
    setLoading(true)
    getARendirById(Number(id))
      .then(sol => {
        setSolicitud(sol)
        setDetalles(sol.detalles ?? [])
      })
      .catch(() => toast.error('No se pudo cargar la solicitud'))
      .finally(() => setLoading(false))
  }, [id])

  // ── Acciones ───────────────────────────────────────────────────

  async function handleAprobar() {
    if (!solicitud || !user?.id) return
    setAprobarLoading(true)
    try {
      await aprobarARendir(solicitud.id, user.id, aprobarComent.trim() || undefined)
      toast.success('Adelanto aprobado')
      setAprobarOpen(false)
      setAprobarComent('')
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } catch {
      toast.error('Error al aprobar')
    } finally {
      setAprobarLoading(false)
    }
  }

  async function handleDevolver() {
    if (!solicitud || !devolverComent.trim()) return
    setActionLoading(true)
    try {
      if (solicitud.estado === 'En Evaluación') {
        await devolverDesdeEvaluacionARendir(solicitud.id, devolverComent.trim())
        toast.success('Devuelto al solicitante para que corrija')
      } else if (solicitud.estado === 'En Revision') {
        await devolverRendicion(solicitud.id, devolverComent.trim())
        toast.success('Rendición devuelta al usuario para que la complete')
      } else {
        await devolverARendir(solicitud.id, devolverComent.trim())
        toast.success('Observado — el solicitante puede corregir y reenviar')
      }
      setDevolverOpen(false); setDevolverComent('')
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } catch (err) {
      toast.error(err instanceof Error && err.message.includes('ya no está') ? err.message : 'Error al devolver')
    } finally {
      setActionLoading(false)
    }
  }

  async function handleEnviarEvaluacion() {
    if (!solicitud) return
    setActionLoading(true)
    try {
      await enviarARevisionARendir(solicitud.id)
      toast.success('Enviado a evaluación')
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } catch {
      toast.error('Error al enviar a evaluación')
    } finally {
      setActionLoading(false)
    }
  }

  async function handleReenviarDevuelto() {
    if (!solicitud) return
    setActionLoading(true)
    try {
      await reenviarDesdeDevueltoARendir(solicitud.id)
      toast.success('Reenviado a evaluación')
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } catch {
      toast.error('Error al reenviar')
    } finally {
      setActionLoading(false)
    }
  }

  async function handleMarcarEvaluado() {
    if (!solicitud || !user?.id) return
    setActionLoading(true)
    try {
      await marcarEvaluadoARendir(solicitud.id, user.id)
      toast.success('Marcado como evaluado — pasa al aprobador')
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al evaluar')
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } finally {
      setActionLoading(false)
    }
  }

  async function handleRechazar() {
    if (!solicitud || !user?.id || !rechazarComent.trim()) return
    setActionLoading(true)
    try {
      await rechazarARendir(solicitud.id, user.id, rechazarComent.trim())
      toast.success('Adelanto rechazado')
      setRechazarOpen(false); setRechazarComent('')
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } catch {
      toast.error('Error al rechazar')
    } finally {
      setActionLoading(false)
    }
  }

  async function handleReenviarContabilidad() {
    if (!solicitud) return
    setActionLoading(true)
    try {
      await reenviarContabilidadARendir(solicitud.id)
      toast.success('Reenviado a contabilidad')
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } catch {
      toast.error('Error al reenviar')
    } finally {
      setActionLoading(false)
    }
  }

  async function handleConfirmPago(cuentaId: number, fechaPago: string) {
    if (!solicitud?.id || !user?.id) return
    try {
      await marcarPagadoARendir(solicitud.id, cuentaId, fechaPago, user.id)
      toast.success('Marcado como pagado — el usuario puede ahora registrar sus gastos')
      setPagoOpen(false)
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } catch (err) {
      console.error('Error al marcar pagado:', err)
      toast.error('Error al guardar — revisa la consola para más detalles')
    }
  }

  async function handleCorreccion(campo: string, valorAnterior: string | null, valorNuevo: string, categoria: CategoriaCorreccion, motivo: string) {
    if (!solicitud?.id || !user?.id) return
    try {
      await registrarCorreccion('solicitud_arendir', solicitud.id, campo, valorAnterior, valorNuevo, categoria, motivo, user.id)
      toast.success('Corrección guardada')
      setCorreccionOpen(false)
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } catch {
      toast.error('Error al guardar la corrección')
    }
  }

  async function handleCancelar() {
    if (!solicitud?.id) return
    try {
      await cancelarARendir(solicitud.id)
      toast.success('Adelanto cancelado')
      setCancelarOpen(false)
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } catch {
      toast.error('Error al cancelar')
    }
  }

  async function handleEnviarRendicion(blob: Blob, cuentaOverride?: number, fechaOverride?: string) {
    if (!solicitud || !user?.id) return
    setActionLoading(true)
    try {
      const firmaPath = await uploadFirmaARendir(blob, solicitud.id, 'firma_usuario')
      let firmaUsuarioSrc: string | null = null
      try { firmaUsuarioSrc = await getArchivoUrl(firmaPath) } catch { /* noop */ }

      const sobranteActual = solicitud.importe - solicitud.total_reembolso
      const cuentaFinal = cuentaOverride ?? cuentaDevolucionSel ?? undefined
      const fechaFinal  = fechaOverride ?? fechaDevolucionSel ?? undefined
      await enviarRendicion(
        solicitud.id,
        sobranteActual > 0 ? cuentaFinal : undefined,
        sobranteActual > 0 ? fechaFinal : undefined,
        sobranteActual > 0 ? sobranteActual : undefined,
      )

      // Generar y descargar PDF
      const pdfBlob = await pdf(
        <ARendirPDF
          solicitud={{ ...solicitud, beneficiario_nombre: usuarioProfile?.nombre_completo ?? solicitud.beneficiario_nombre }}
          detalles={detalles}
          logoSrc={logoUrl}
          firmaUsuarioSrc={firmaUsuarioSrc}
          firmaAprobadorSrc={null}
        />
      ).toBlob()
      const url = URL.createObjectURL(pdfBlob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${solicitud.codigo ?? `AR-${solicitud.id}`}_rendicion.pdf`
      a.click()
      URL.revokeObjectURL(url)

      toast.success('Rendición enviada a revisión')
      setSolicitud(prev => prev ? { ...prev, estado: 'En Revision' } : prev)
      setFirmaOpen(false)
    } catch {
      toast.error('Error al enviar rendición')
    } finally {
      setActionLoading(false)
    }
  }

  async function handleIniciarEnvioRendicion(cuentaOverride?: number, fechaOverride?: string) {
    if (!solicitud) return
    const sobranteActual = solicitud.importe - solicitud.total_reembolso
    const cuentaActual = cuentaOverride ?? cuentaDevolucionSel
    if (sobranteActual > 0 && !cuentaActual) {
      setEnvioCuentaOpen(true)
      return
    }
    // Intentar usar firma de perfil del usuario
    if (usuarioProfile?.firma_path) {
      try {
        const blob = await getUserFirmaBlob(usuarioProfile.firma_path)
        await handleEnviarRendicion(blob, cuentaOverride, fechaOverride)
        return
      } catch { /* no hay firma en perfil, abrir modal */ }
    }
    setFirmaOpen(true)
  }

  async function handleCerrar(montoDevuelto?: number, fechaDevolucion?: string, cuentaDevolucionId?: number) {
    if (!solicitud || !user?.id) return
    setActionLoading(true)
    try {
      await cerrarRendicion(solicitud.id, user.id, montoDevuelto, fechaDevolucion, cuentaDevolucionId)
      toast.success('Rendición cerrada')
      setCerrarOpen(false)
      setCerrarFallbackOpen(false)
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } catch {
      toast.error('Error al cerrar')
    } finally {
      setActionLoading(false)
    }
  }

  const sobrante = solicitud ? solicitud.importe - solicitud.total_reembolso : 0

  function handleIniciarCerrar() {
    if (sobrante > 0) {
      // Caso normal: el usuario ya eligió la cuenta al enviar la rendición — solo se confirma.
      // Fallback (rendiciones enviadas antes de este cambio, sin cuenta guardada): el evaluador la elige aquí.
      if (solicitud?.cuenta_devolucion_id) {
        setCerrarOpen(true)
      } else {
        setCerrarFallbackOpen(true)
      }
    } else {
      handleCerrar()
    }
  }

  async function handleDownloadPDF() {
    if (!solicitud) return
    const pdfBlob = await pdf(
      <ARendirPDF
        solicitud={solicitud}
        detalles={detalles}
        logoSrc={logoUrl}
        firmaUsuarioSrc={null}
        firmaAprobadorSrc={null}
      />
    ).toBlob()
    const url = URL.createObjectURL(pdfBlob)
    const a   = document.createElement('a')
    a.href    = url
    a.download = `${solicitud.codigo ?? `AR-${solicitud.id}`}.pdf`
    a.click()
    URL.revokeObjectURL(url)
  }

  async function handleDownloadExcel() {
    if (!solicitud) return
    let catalogo = planOpciones
    if (!catalogo.length && detalles.some(d => d.cuenta_referencia_id)) {
      try { catalogo = await getPlanContable(); setPlanOpciones(catalogo) } catch { toast.error('No se pudo cargar el catálogo de cuentas; las cuentas saldrán vacías') }
    }
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('A Rendir')
    const sym = solicitud.moneda === 'USD' ? '$ ' : 'S/ '

    ws.addRow(['Código', solicitud.codigo ?? ''])
    ws.addRow(['Empresa', solicitud.proyecto?.nombre ?? ''])
    ws.addRow(['Beneficiario', solicitud.beneficiario_nombre ?? ''])
    ws.addRow([tipoDocBeneficiario(solicitud.beneficiario_dni), solicitud.beneficiario_dni ?? ''])
    ws.addRow(['Banco', solicitud.banco ?? ''])
    ws.addRow(['Cuenta', solicitud.numero_cuenta ?? ''])
    ws.addRow(['Importe a rendir', `${sym}${solicitud.importe.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`])
    ws.addRow(['Fecha rendición', fmtDate(solicitud.fecha_rendicion)])
    ws.addRow(['Total gastado', `${sym}${solicitud.total_reembolso.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`])
    ws.getColumn(1).font = { bold: true }
    ws.addRow([])

    const headerRow = ws.addRow(['Fecha', 'Proveedor', 'Tipo Doc', 'N° Doc', 'Concepto', 'Cuenta contable', 'Nombre de la cuenta', 'Partida presupuestal', sym.trim()])
    headerRow.font = { bold: true }
    headerRow.eachCell(cell => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F497D' } }
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    })

    detalles.forEach(d => {
      const cuenta = d.cuenta_referencia_id ? catalogo.find(p => p.id === d.cuenta_referencia_id) : undefined
      ws.addRow([
        fmtDate(d.fecha_documento),
        d.proveedor ?? '',
        d.tipo_documento ?? '',
        d.numero_documento ?? '',
        d.concepto ?? '',
        cuenta?.codigo_starsoft ?? '',
        cuenta?.nombre_cuenta_contable ?? '',
        cuenta?.partida_presupuestal ?? '',
        d.importe,
      ])
    })

    ws.columns.forEach(col => { col.width = 22 })

    const buffer = await wb.xlsx.writeBuffer()
    const blob   = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const url    = URL.createObjectURL(blob)
    const a      = document.createElement('a')
    a.href       = url
    a.download   = `${solicitud.codigo ?? `AR-${solicitud.id}`}.xlsx`
    a.click()
    URL.revokeObjectURL(url)
  }

  async function handleVerSustento() {
    if (!solicitud?.documento_sustento_path) return
    try {
      const url = await getArchivoUrl(solicitud.documento_sustento_path)
      window.open(url, '_blank')
    } catch {
      toast.error('No se pudo abrir el archivo')
    }
  }

  async function handleUploadSustento(file: File) {
    if (!solicitud) return
    setUploadingSustento(true)
    try {
      const path = await uploadSustento(file, solicitud.id)
      if (solicitud.estado === 'Evaluado') await registrarSustentoARendir(solicitud.id, path)
      else await updateARendir(solicitud.id, { documento_sustento_path: path })
      toast.success('Documento sustento actualizado')
      const sol = await getARendirById(Number(id))
      setSolicitud(sol); setDetalles(sol.detalles ?? [])
    } catch {
      toast.error('Error al subir el documento sustento')
    } finally {
      setUploadingSustento(false)
    }
  }

  // ── Role flags ─────────────────────────────────────────────────
  const isAdmin        = userRole === ROLES.ADMIN
  const isAprobador    = userRole === ROLES.APROBADOR
  const isEvaluador    = userRole === ROLES.EVALUADOR
  const isVisualizador = userRole === ROLES.VISUALIZADOR
  const isOwner        = solicitud?.beneficiario_id === user?.id

  const canEnviarEvaluacion = solicitud?.estado === 'Pendiente' && (isAdmin || ((userRole === ROLES.USUARIO) && isOwner))
  const canCancelar         = solicitud?.estado === 'Pendiente' && (isAdmin || ((userRole === ROLES.USUARIO) && isOwner))
  const canEvaluar          = solicitud?.estado === 'En Evaluación' && (isEvaluador || isAdmin)
  const canReenviarDevuelto = solicitud?.estado === 'Devuelto' && (isAdmin || ((userRole === ROLES.USUARIO) && isOwner))
  const canAprobar        = solicitud?.estado === 'Evaluado' && (isAprobador || isAdmin)
  const canRechazar       = solicitud?.estado === 'Evaluado' && (isAprobador || isAdmin)
  const canEditDet        = (isAdmin || ((userRole === ROLES.USUARIO) && isOwner)) &&
    ['Devuelto', 'Aprobado', 'Pagado', 'Observado'].includes(solicitud?.estado ?? '')
  // Datos generales: el dueño (o ADMIN) puede corregirlos mientras nadie la ha evaluado todavía
  const canEditarDatos    = (isAdmin || ((userRole === ROLES.USUARIO) && isOwner)) &&
    ['Pendiente', 'Devuelto'].includes(solicitud?.estado ?? '')
  const canEditSustento   = (isAdmin || ((userRole === ROLES.USUARIO) && isOwner)) &&
    ['Pendiente', 'Devuelto', 'Evaluado', 'Aprobado', 'Pagado', 'Observado'].includes(solicitud?.estado ?? '')
  const canReenviarConta  = solicitud?.estado === 'Observado' && (isAdmin || ((userRole === ROLES.USUARIO) && isOwner))
  const canMarcarPagado   = solicitud?.estado === 'Aprobado' && (isVisualizador || isAdmin)
  const canEnviarRendicion = solicitud?.estado === 'Pagado' && (isAdmin || ((userRole === ROLES.USUARIO) && isOwner))
  const canCerrar         = solicitud?.estado === 'En Revision' && (isVisualizador || isEvaluador || isAdmin)
  // Solo advierte (el sustento sigue siendo opcional): no hay sustento general y algún gasto va sin comprobante
  const gastosSinArchivo = detalles.filter(d => !d.archivo_path).length
  const faltaSustento = !solicitud?.documento_sustento_path && (detalles.length === 0 || gastosSinArchivo > 0)
  const textoFaltaSustento = 'No has subido el documento sustento' +
    (gastosSinArchivo > 0 ? ` y ${gastosSinArchivo} de ${detalles.length} gastos no tienen comprobante adjunto.` : '.')
  // Mismos roles que pueden cerrar: si pueden dar por buena la rendición, también pueden decir "le falta algo"
  const canDevolverRendicion = canCerrar

  // ── Bitácora (timeline de solo lectura) ─────────────────────────
  const bitacoraPasos: PasoBitacora[] = (() => {
    if (!solicitud) return []
    const isPend        = solicitud.estado === 'Pendiente'
    const isEnEval       = solicitud.estado === 'En Evaluación'
    const isDevueltoSt   = solicitud.estado === 'Devuelto'
    const isEvaluadoSt   = solicitud.estado === 'Evaluado'
    const isAprobadoSt   = solicitud.estado === 'Aprobado'
    const isRechazadoSt  = solicitud.estado === 'Rechazado'
    const isPagadoSt     = solicitud.estado === 'Pagado'
    const isEnRevisionSt = solicitud.estado === 'En Revision'
    const isCerradoSt    = solicitud.estado === 'Cerrado'
    const isObservadoSt  = solicitud.estado === 'Observado'
    const isCanceladoSt  = solicitud.estado === 'Cancelado'

    const pasos: PasoBitacora[] = [{
      titulo: 'Adelanto creado',
      fecha: fmtDateHora(solicitud.fecha_creacion),
      detalle: solicitud.beneficiario_nombre ? `Por ${solicitud.beneficiario_nombre}` : null,
      estado: 'done',
    }]

    if (isDevueltoSt) {
      pasos.push({
        titulo: 'Devuelto por el evaluador',
        fecha: (solicitud.fecha_devolucion_evaluador ? fmtDateHora(solicitud.fecha_devolucion_evaluador) : null),
        detalle: `${solicitud.evaluador_nombre ? `${solicitud.evaluador_nombre} — ` : ''}${solicitud.comentario ?? ''}`,
        estado: 'warn',
      })
    } else if (isEnEval) {
      pasos.push({ titulo: 'En evaluación — pendiente de revisión', estado: 'current' })
    } else if (!isPend && !isCanceladoSt) {
      pasos.push({
        titulo: 'Evaluado',
        fecha: (solicitud.fecha_evaluacion ? fmtDateHora(solicitud.fecha_evaluacion) : null),
        detalle: solicitud.evaluador_nombre ? `Por ${solicitud.evaluador_nombre}` : null,
        estado: 'done',
      })
    }

    if (isEvaluadoSt) {
      pasos.push({ titulo: 'Evaluado — pendiente de aprobación', estado: 'current' })
    }

    if (isAprobadoSt || isRechazadoSt || isPagadoSt || isEnRevisionSt) {
      pasos.push({
        titulo: isRechazadoSt ? 'Rechazado' : 'Aprobado',
        fecha: fmtDateHora(solicitud.fecha_aprobacion),
        detalle: [
          solicitud.aprobador_nombre ? `Por ${solicitud.aprobador_nombre}` : null,
          isRechazadoSt ? solicitud.comentario : null,
        ].filter(Boolean).join(' — ') || null,
        estado: isRechazadoSt ? 'warn' : 'done',
      })
    }

    if (isObservadoSt) {
      pasos.push({ titulo: 'Observado por Contabilidad', detalle: solicitud.comentario, estado: 'warn' })
    }

    if (isCanceladoSt) {
      pasos.push({ titulo: 'Cancelado por el creador', estado: 'warn' })
    }

    if (solicitud.fecha_pago) {
      pasos.push({
        titulo: 'Dinero entregado',
        fecha: fmtDate(solicitud.fecha_pago),
        detalle: solicitud.pago_usuario_nombre ? `Marcado por ${solicitud.pago_usuario_nombre}` : null,
        estado: 'done',
      })
    }

    if (isPagadoSt && solicitud.comentario_rendicion) {
      pasos.push({
        titulo: 'Rendición devuelta — el usuario debe completarla',
        detalle: solicitud.comentario_rendicion,
        estado: 'warn',
      })
    }

    if (isEnRevisionSt) {
      pasos.push({ titulo: 'Rendición enviada — pendiente de cierre', estado: 'current' })
    }

    // Nota: al cerrar, cerrarRendicion() sobrescribe usuario_aprobador/fecha_aprobacion con quien
    // cerró (mismo patrón de "último gana" que usuario_evaluador en Solicitudes) — por eso el paso
    // "Aprobado" de arriba deja de mostrarse aquí (ya no refleja al aprobador original).
    if (isCerradoSt) {
      pasos.push({
        titulo: 'Rendición cerrada',
        fecha: fmtDateHora(solicitud.fecha_aprobacion),
        detalle: solicitud.aprobador_nombre ? `Por ${solicitud.aprobador_nombre}` : null,
        estado: 'done',
      })
    }

    return pasos
  })()

  // ── Render ─────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="flex items-center justify-center h-64 text-gray-400">
        <Loader2 size={24} className="animate-spin mr-2" />
        Cargando...
      </div>
    )
  }

  if (!solicitud) {
    return <div className="p-6 text-center text-gray-500">Solicitud no encontrada.</div>
  }

  const sym = solicitud.moneda === 'USD' ? '$ ' : 'S/ '

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">

      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/arendir')}
            className="p-2 rounded-xl hover:bg-gray-100 transition-colors"
          >
            <ChevronLeft size={20} className="text-gray-600" />
          </button>
          <div>
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-xl font-bold text-gray-900">{solicitud.codigo ?? `#${solicitud.id}`}</h1>
              <EstadoBadge estado={solicitud.estado} />
              {solicitud.moneda === 'USD' && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                  USD $
                </span>
              )}
            </div>
            <p className="text-sm text-gray-500 mt-0.5">A Rendir de Gastos</p>
          </div>
        </div>

        {/* Acciones por rol y estado */}
        <div className="flex items-center gap-2 flex-wrap">

          {/* PDF — visible desde Pagado en adelante */}
          {['Pagado', 'En Revision', 'Cerrado'].includes(solicitud.estado) && (
            <button
              onClick={handleDownloadPDF}
              className="flex items-center gap-1.5 h-9 px-3.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50 transition-colors"
            >
              <Download size={13} /> PDF
            </button>
          )}
          {['Pagado', 'En Revision', 'Cerrado'].includes(solicitud.estado) && (
            <button
              onClick={handleDownloadExcel}
              className="flex items-center gap-1.5 h-9 px-3.5 rounded-xl border border-gray-200 text-xs font-semibold text-gray-600 hover:bg-gray-50 transition-colors"
            >
              <Download size={13} /> Excel
            </button>
          )}

          {/* Badge pagado (fecha en que se entregó el dinero) */}
          {solicitud.fecha_pago && (
            <span className="flex items-center gap-1 h-9 px-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-semibold border border-emerald-200">
              Dinero entregado {fmtDate(solicitud.fecha_pago)}
            </span>
          )}

          {/* USUARIO/ADMIN: Enviar el adelanto a evaluación (Pendiente) */}
          {canEnviarEvaluacion && (
            <button onClick={handleEnviarEvaluacion} disabled={actionLoading}
              className="flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#003D7D] text-white text-xs font-semibold hover:bg-[#002D5C] disabled:opacity-50 transition-colors">
              {actionLoading ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
              Enviar a evaluación
            </button>
          )}

          {/* USUARIO (dueño)/ADMIN: cancelar si lo crearon por error (Pendiente) */}
          {canCancelar && (
            <button onClick={() => setCancelarOpen(true)}
              className="flex items-center gap-1.5 h-9 px-4 rounded-xl border border-gray-200 text-gray-600 text-xs font-semibold hover:bg-gray-50 transition-colors">
              Cancelar
            </button>
          )}

          {/* USUARIO/ADMIN: Reenviar tras ser devuelto por el evaluador (Devuelto) */}
          {canReenviarDevuelto && (
            <button onClick={handleReenviarDevuelto} disabled={actionLoading}
              className="flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#003D7D] text-white text-xs font-semibold hover:bg-[#002D5C] disabled:opacity-50 transition-colors">
              {actionLoading ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
              Reenviar a evaluación
            </button>
          )}

          {/* EVALUADOR/ADMIN: Evaluar el adelanto (En Evaluación) */}
          {canEvaluar && (
            <>
              <button onClick={handleMarcarEvaluado} disabled={actionLoading}
                className="flex items-center gap-1.5 h-9 px-4 rounded-xl bg-purple-600 text-white text-xs font-semibold hover:bg-purple-700 disabled:opacity-50 transition-colors">
                {actionLoading ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                Marcar evaluado
              </button>
              <button onClick={() => { setDevolverComent(''); setDevolverOpen(true) }} disabled={actionLoading}
                className="flex items-center gap-1.5 h-9 px-4 rounded-xl bg-amber-500 text-white text-xs font-semibold hover:bg-amber-600 disabled:opacity-50 transition-colors">
                Devolver
              </button>
            </>
          )}

          {/* APROBADOR/ADMIN: Aprobar o rechazar el adelanto (Evaluado) */}
          {canAprobar && (
            <button onClick={() => setAprobarOpen(true)} disabled={actionLoading}
              className="flex items-center gap-1.5 h-9 px-4 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50 transition-colors">
              <CheckCircle2 size={13} /> Aprobar adelanto
            </button>
          )}
          {canRechazar && (
            <button onClick={() => { setRechazarComent(''); setRechazarOpen(true) }} disabled={actionLoading}
              className="flex items-center gap-1.5 h-9 px-4 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50 transition-colors">
              Rechazar
            </button>
          )}

          {/* VISUALIZADOR/ADMIN: Marcar que el dinero fue entregado (Aprobado) */}
          {canMarcarPagado && (
            <>
              <button onClick={() => setPagoOpen(true)} disabled={actionLoading}
                className="flex items-center gap-1.5 h-9 px-4 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors">
                Marcar dinero entregado
              </button>
              <button onClick={() => { setDevolverComent(''); setDevolverOpen(true) }} disabled={actionLoading}
                className="flex items-center gap-1.5 h-9 px-4 rounded-xl bg-amber-500 text-white text-xs font-semibold hover:bg-amber-600 disabled:opacity-50 transition-colors">
                Devolver
              </button>
            </>
          )}

          {/* USUARIO/ADMIN: Reenviar a contabilidad tras corregir (Observado) */}
          {canReenviarConta && (
            <button onClick={handleReenviarContabilidad} disabled={actionLoading}
              className="flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#003D7D] text-white text-xs font-semibold hover:bg-[#002D5C] disabled:opacity-50 transition-colors">
              {actionLoading ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
              Reenviar a contabilidad
            </button>
          )}

          {/* USUARIO/ADMIN: Enviar rendición con firma (Pagado) */}
          {canEnviarRendicion && (
            <button
              onClick={() => faltaSustento ? setAvisoSustentoOpen(true) : handleIniciarEnvioRendicion()}
              disabled={actionLoading}
              className="flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#003D7D] text-white text-xs font-semibold hover:bg-[#002D5C] disabled:opacity-50 transition-colors"
            >
              {actionLoading ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
              Enviar rendición
            </button>
          )}

          {/* VISUALIZADOR/EVALUADOR/ADMIN: la rendición está incompleta (ej. falta el sustento) → devolver al usuario */}
          {canDevolverRendicion && (
            <button
              onClick={() => { setDevolverComent(''); setDevolverOpen(true) }}
              disabled={actionLoading}
              className="flex items-center gap-1.5 h-9 px-4 rounded-xl bg-amber-500 text-white text-xs font-semibold hover:bg-amber-600 disabled:opacity-50 transition-colors"
            >
              Devolver al usuario
            </button>
          )}

          {/* VISUALIZADOR/EVALUADOR/ADMIN: Cerrar rendición (En Revision) */}
          {canCerrar && (
            <button
              onClick={handleIniciarCerrar}
              disabled={actionLoading}
              className="flex items-center gap-1.5 h-9 px-4 rounded-xl bg-green-600 text-white text-xs font-semibold hover:bg-green-700 disabled:opacity-50 transition-colors"
            >
              {actionLoading ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
              Cerrar rendición
            </button>
          )}

        </div>
      </div>

      {/* Alerta de devuelto — el evaluador encontró un error */}
      {solicitud.estado === 'Devuelto' && solicitud.comentario && (
        <div className="bg-orange-50 border border-orange-200 rounded-2xl px-5 py-4">
          <p className="text-xs font-semibold text-orange-700 uppercase mb-1">Devuelto por el evaluador</p>
          <p className="text-sm text-orange-800">{solicitud.comentario}</p>
          {canReenviarDevuelto && (
            <p className="text-xs text-orange-600 mt-1">Corrige lo indicado y haz clic en "Reenviar a evaluación".</p>
          )}
        </div>
      )}

      {/* Alerta de rechazado */}
      {solicitud.estado === 'Rechazado' && solicitud.comentario && (
        <div className="bg-red-50 border border-red-200 rounded-2xl px-5 py-4">
          <p className="text-xs font-semibold text-red-700 uppercase mb-1">Rechazado</p>
          <p className="text-sm text-red-800">{solicitud.comentario}</p>
        </div>
      )}

      {/* Alerta de observación — contabilidad encontró un error */}
      {solicitud.estado === 'Observado' && solicitud.comentario && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl px-5 py-4">
          <p className="text-xs font-semibold text-amber-700 uppercase mb-1">Observado por contabilidad</p>
          <p className="text-sm text-amber-800">{solicitud.comentario}</p>
          {canReenviarConta && (
            <p className="text-xs text-amber-600 mt-1">Corrige lo indicado y haz clic en "Reenviar a contabilidad" — no pasa de nuevo por aprobación.</p>
          )}
        </div>
      )}

      {/* Alerta de rendición devuelta — quien revisó vio que faltaba algo (ej. el sustento) */}
      {solicitud.estado === 'Pagado' && solicitud.comentario_rendicion && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl px-5 py-4">
          <p className="text-xs font-semibold text-amber-700 uppercase mb-1">Rendición devuelta</p>
          <p className="text-sm text-amber-800">{solicitud.comentario_rendicion}</p>
          {canEnviarRendicion && (
            <p className="text-xs text-amber-600 mt-1">Completa lo indicado (por ejemplo, sube el sustento) y vuelve a hacer clic en "Enviar rendición".</p>
          )}
        </div>
      )}

      {/* Info de estado Aprobado — aviso a contabilidad */}
      {solicitud.estado === 'Aprobado' && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-5 py-4">
          <p className="text-xs font-semibold text-emerald-700 uppercase mb-1">Adelanto aprobado</p>
          <p className="text-sm text-emerald-800">
            El adelanto fue aprobado por {solicitud.aprobador_nombre ?? 'el aprobador'}.
            {(isVisualizador || isAdmin) ? ' Cuando entregues el dinero, haz clic en "Marcar dinero entregado".' : ' Contabilidad realizará el desembolso pronto.'}
          </p>
        </div>
      )}

      {/* Info de estado Pagado — aviso al usuario */}
      {solicitud.estado === 'Pagado' && (isAdmin || ((userRole === ROLES.USUARIO) && isOwner)) && (
        <div className="bg-blue-50 border border-blue-200 rounded-2xl px-5 py-4">
          <p className="text-xs font-semibold text-blue-700 uppercase mb-1">Dinero recibido</p>
          <p className="text-sm text-blue-800">El adelanto fue entregado. Agrega los gastos realizados y luego haz clic en "Enviar rendición".</p>
        </div>
      )}

      {/* Advertencia mientras rinden: falta el sustento */}
      {canEnviarRendicion && faltaSustento && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl px-5 py-4">
          <p className="text-xs font-semibold text-amber-700 uppercase mb-1">Falta el sustento</p>
          <p className="text-sm text-amber-800">{textoFaltaSustento} Súbelo antes de enviar la rendición.</p>
        </div>
      )}

      {/* Datos generales */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
        <div className="flex items-center gap-2 mb-4">
          <h2 className="text-sm font-semibold text-gray-900">Datos generales</h2>
          {canEditarDatos && (
            <button
              onClick={() => setEditarDatosOpen(true)}
              className="ml-auto flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-gray-200 bg-white text-[#003D7D] text-xs font-semibold hover:bg-gray-50 transition-colors"
            >
              <Pencil size={12} /> Editar datos
            </button>
          )}
          {isAdmin && (
            <button
              onClick={() => setCorreccionOpen(true)}
              className="ml-auto flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-700 text-xs font-semibold hover:bg-amber-100 transition-colors"
            >
              <ShieldAlert size={12} /> Corregir
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
          {[
            { label: 'Beneficiario',     value: solicitud.beneficiario_nombre },
            { label: tipoDocBeneficiario(solicitud.beneficiario_dni), value: solicitud.beneficiario_dni },
            { label: 'Cargo',            value: solicitud.beneficiario_cargo },
            { label: 'Empresa',          value: solicitud.proyecto?.nombre },
            { label: 'Moneda',           value: solicitud.moneda === 'USD' ? 'Dólares (USD)' : 'Soles (PEN)' },
            { label: 'Importe a rendir', value: fmtMoney(solicitud.importe, solicitud.moneda) },
            { label: 'Motivo',           value: solicitud.motivo },
            { label: 'Total rendido',  value: fmtMoney(solicitud.total_reembolso, solicitud.moneda) },
            { label: 'Fecha requerida',  value: fmtDate(solicitud.fecha_rendicion) },
            { label: 'Fecha solicitud',  value: fmtDate(solicitud.fecha_creacion) },
            { label: 'Banco',            value: solicitud.banco },
            { label: solicitud.banco === 'BBVA' ? 'Número de cuenta' : 'Número CCI', value: solicitud.numero_cuenta },
            ...(solicitud.estado === 'Cerrado' && solicitud.aprobador_nombre ? [{ label: 'Cerrado por', value: solicitud.aprobador_nombre }] : []),
            ...(solicitud.monto_devuelto != null ? [
              { label: 'Devuelto a la empresa', value: fmtMoney(solicitud.monto_devuelto, solicitud.moneda) },
              { label: 'Fecha de devolución', value: fmtDate(solicitud.fecha_devolucion) },
              ...(solicitud.cuenta_devolucion ? [{
                label: 'Cuenta de devolución',
                value: `${solicitud.cuenta_devolucion.banco} · ${solicitud.cuenta_devolucion.numero_cuenta}`,
              }] : []),
            ] : []),
          ].map(({ label, value }) => (
            <div key={label}>
              <p className="text-xs text-gray-400 uppercase font-semibold mb-0.5">{label}</p>
              <p className="text-sm text-gray-900 font-medium">{value ?? '—'}</p>
            </div>
          ))}
        </div>

        {/* Sustento */}
        {(solicitud.documento_sustento_path || canEditSustento) && (
          <div className="mt-4 pt-4 border-t border-gray-100">
            <p className="text-xs text-gray-400 uppercase font-semibold mb-1">Documento sustento</p>
            <div className="flex items-center gap-3">
              {solicitud.documento_sustento_path && (
                <button
                  onClick={handleVerSustento}
                  className="flex items-center gap-1.5 text-sm text-[#003D7D] font-semibold hover:underline"
                >
                  <ExternalLink size={13} /> Ver sustento
                </button>
              )}
              {canEditSustento && (
                <label className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-[#003D7D] cursor-pointer">
                  {uploadingSustento
                    ? <Loader2 size={13} className="animate-spin" />
                    : <Upload size={13} />}
                  {solicitud.documento_sustento_path ? 'Reemplazar' : 'Subir documento sustento'}
                  <input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png"
                    onChange={e => { const f = e.target.files?.[0]; if (f) handleUploadSustento(f); e.target.value = '' }} />
                </label>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Tabla detalle */}
      <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-900">
            Detalle de gastos <span className="text-gray-400 font-normal">({detalles.length} ítems)</span>
          </h2>
          {canEditDet && (
            <button onClick={openDetAdd}
              className="flex items-center gap-1.5 h-8 px-3 rounded-xl bg-[#003D7D] text-white text-xs font-medium hover:bg-[#002D5C] transition-all">
              <Plus size={13} /> Agregar gasto
            </button>
          )}
        </div>

        {/* Form inline */}
        {detFormOpen && (
          <div className="px-5 py-4 bg-blue-50 border-b border-blue-200 space-y-3">
            <p className="text-xs font-semibold text-[#003D7D] uppercase">{detEditId ? 'Editar gasto' : 'Nuevo gasto'}</p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <label className="text-[10px] font-semibold text-gray-500 uppercase">Fecha *</label>
                <input type="date" className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/20"
                  value={detFecha} onChange={e => setDetFecha(e.target.value)} />
              </div>
              <div>
                <label className="text-[10px] font-semibold text-gray-500 uppercase">Proveedor *</label>
                <input className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/20"
                  value={detProv} onChange={e => setDetProv(e.target.value)} />
              </div>
              <div>
                <label className="text-[10px] font-semibold text-gray-500 uppercase">Tipo doc</label>
                <select className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/20"
                  value={detTipoDoc} onChange={e => setDetTipoDoc(e.target.value)}>
                  {TIPOS_DOC.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-semibold text-gray-500 uppercase">N° Doc</label>
                <input className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/20"
                  value={detNumDoc} onChange={e => setDetNumDoc(e.target.value)} />
                <AlertaDocumentoDuplicado duplicados={docDuplicado} />
              </div>
              <div className="col-span-2">
                <label className="text-[10px] font-semibold text-gray-500 uppercase">Concepto *</label>
                <input className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/20"
                  value={detConcepto} onChange={e => setDetConcepto(e.target.value)} placeholder="Descripción del gasto" />
              </div>
              <div>
                <label className="text-[10px] font-semibold text-gray-500 uppercase">Importe *</label>
                <input type="number" step="0.01" min="0" className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/20"
                  value={detImporte} onChange={e => setDetImporte(e.target.value)} placeholder="0.00" />
              </div>
              <div>
                <label className="text-[10px] font-semibold text-gray-500 uppercase">Comprobante</label>
                <label className="flex items-center gap-2 mt-1 cursor-pointer">
                  <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 bg-white text-xs text-gray-600 hover:bg-gray-50">
                    <Upload size={12} /> {detArchivo ? detArchivo.name : 'Subir archivo'}
                  </span>
                  <input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png"
                    onChange={e => setDetArchivo(e.target.files?.[0] ?? null)} />
                </label>
              </div>
              <div className="col-span-2 md:col-span-4">
                <label className="text-[10px] font-semibold text-gray-500 uppercase">Cuenta contable (referencia)</label>
                <CuentaContableSelect value={detCuentaRef} onChange={setDetCuentaRef} opciones={planOpciones} />
                <p className="text-[10px] text-gray-400 mt-1">Opcional. Solo de referencia para tu Excel; no afecta ningún cálculo ni reporte.</p>
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={handleDetSave} disabled={detSaving}
                className="px-4 py-2 rounded-xl bg-[#003D7D] text-white text-sm font-medium disabled:opacity-50 transition-all">
                {detSaving ? 'Guardando…' : detEditId ? 'Actualizar' : 'Agregar'}
              </button>
              <button onClick={resetDetForm}
                className="px-4 py-2 rounded-xl border border-gray-200 text-sm text-gray-600 hover:bg-gray-50 transition-all">
                Cancelar
              </button>
            </div>
          </div>
        )}

        {detalles.length === 0 ? (
          <p className="px-5 py-8 text-sm text-center text-gray-400">Sin detalles registrados</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-100">
                  <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">Fecha</th>
                  <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">Proveedor</th>
                  <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">Tipo Doc.</th>
                  <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">N° Doc.</th>
                  <th className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">Concepto</th>
                  <th className="text-right px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase tracking-wide">Importe</th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {detalles.map(d => (
                  <tr key={d.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 text-gray-600 text-xs">{fmtDate(d.fecha_documento)}</td>
                    <td className="px-4 py-3 text-gray-900">{d.proveedor ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-600">{d.tipo_documento ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-600 font-mono text-xs">{d.numero_documento ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-900">
                      {d.concepto ?? '—'}
                      {(() => {
                        const c = d.cuenta_referencia_id ? planOpciones.find(p => p.id === d.cuenta_referencia_id) : null
                        return c ? <span className="block text-[11px] text-gray-400 mt-0.5">Cuenta: {[c.codigo_starsoft, c.nombre_cuenta_contable].filter(Boolean).join(' — ')}</span> : null
                      })()}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-900">
                      {sym}{d.importe.toLocaleString(solicitud.moneda === 'USD' ? 'en-US' : 'es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1 justify-end">
                        {d.archivo_path && <DetalleArchivoBtn path={d.archivo_path} />}
                        {canEditDet && (
                          <>
                            <button onClick={() => openDetEdit(d)} className="p-1 rounded hover:bg-[#003D7D]/10 text-gray-400 hover:text-[#003D7D]">
                              <Pencil size={13} />
                            </button>
                            <button onClick={() => handleDetDelete(d)} className="p-1 rounded hover:bg-red-50 text-gray-400 hover:text-red-500">
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-[#003D7D]/[0.04] border-t-2 border-[#003D7D]/20">
                  <td colSpan={5} className="px-4 py-3 text-xs font-bold text-gray-700 uppercase text-right">
                    Total rendido:
                  </td>
                  <td className="px-4 py-3 text-right font-bold text-[#003D7D]">
                    {fmtMoney(solicitud.total_reembolso, solicitud.moneda)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Plan Contable — visible cuando fue asignado */}
      {solicitud.plan_contable && (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
          <h2 className="text-sm font-semibold text-gray-900 mb-4">Plan Contable</h2>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            {[
              { label: 'Tipo gasto/costo',    value: solicitud.plan_contable.tipo_gasto_costo },
              { label: 'Código Starsoft',      value: solicitud.plan_contable.codigo_starsoft },
              { label: 'Cuenta contable',      value: solicitud.plan_contable.nombre_cuenta_contable },
              { label: 'Partida presupuestal', value: solicitud.plan_contable.partida_presupuestal },
              { label: 'Evaluador',            value: solicitud.evaluador_nombre },
            ].map(({ label, value }) => (
              <div key={label}>
                <p className="text-xs text-gray-400 uppercase font-semibold mb-0.5">{label}</p>
                <p className="text-sm text-gray-900 font-medium">{value ?? '—'}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Bitácora */}
      <BitacoraEventos modulo="arendir" registroId={solicitud.id} marker={`${solicitud.estado}|${solicitud.fecha_pago}|${solicitud.comentario_rendicion}`} fallback={bitacoraPasos} />

      {/* Modal aprobar adelanto */}
      {aprobarOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <h2 className="text-base font-semibold text-gray-900">Aprobar adelanto</h2>
            <p className="text-sm text-gray-600">
              Monto solicitado: <span className="font-semibold">{fmtMoney(solicitud.importe, solicitud.moneda)}</span>
            </p>
            <div>
              <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">Comentario (opcional)</label>
              <textarea
                value={aprobarComent}
                onChange={e => setAprobarComent(e.target.value)}
                rows={3}
                placeholder="Ej: Aprobado con cargo al proyecto X..."
                className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 resize-none"
              />
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => { setAprobarOpen(false); setAprobarComent('') }}
                disabled={aprobarLoading}
                className="flex-1 h-10 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                onClick={handleAprobar}
                disabled={aprobarLoading}
                className="flex-1 h-10 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {aprobarLoading ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                Aprobar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal devolver */}
      {devolverOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <h2 className="text-base font-semibold text-gray-900">Devolver A Rendir</h2>
            <p className="text-sm text-gray-600">
              {solicitud.estado === 'En Evaluación'
                ? 'Quedará Devuelto para que el solicitante corrija y lo reenvíe a evaluación.'
                : solicitud.estado === 'En Revision'
                  ? 'Volverá a Pagado para que el solicitante complete lo que falta (por ejemplo el sustento) y vuelva a enviar la rendición.'
                  : 'Quedará Observado para que el solicitante corrija y lo reenvíe directo a contabilidad (sin re-aprobación).'}
            </p>
            <div>
              <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">Motivo *</label>
              <textarea value={devolverComent} onChange={e => setDevolverComent(e.target.value)} rows={3}
                placeholder={solicitud.estado === 'En Revision' ? 'Indica qué falta, por ejemplo: falta adjuntar el sustento...' : 'Describe el error encontrado...'}
                className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/30 resize-none" />
            </div>
            <div className="flex gap-3">
              <button onClick={() => setDevolverOpen(false)} disabled={actionLoading}
                className="flex-1 h-10 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-50">
                Cancelar
              </button>
              <button onClick={handleDevolver} disabled={actionLoading || !devolverComent.trim()}
                className="flex-1 h-10 rounded-xl bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 disabled:opacity-50 flex items-center justify-center gap-2">
                {actionLoading ? <Loader2 size={14} className="animate-spin" /> : null}
                Devolver
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal rechazar */}
      {rechazarOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <h2 className="text-base font-semibold text-gray-900">Rechazar adelanto</h2>
            <p className="text-sm text-gray-600">El adelanto quedará Rechazado — estado final.</p>
            <div>
              <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">Motivo *</label>
              <textarea value={rechazarComent} onChange={e => setRechazarComent(e.target.value)} rows={3}
                placeholder="Describe el motivo del rechazo..."
                className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500/30 resize-none" />
            </div>
            <div className="flex gap-3">
              <button onClick={() => setRechazarOpen(false)} disabled={actionLoading}
                className="flex-1 h-10 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-50">
                Cancelar
              </button>
              <button onClick={handleRechazar} disabled={actionLoading || !rechazarComent.trim()}
                className="flex-1 h-10 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-50 flex items-center justify-center gap-2">
                {actionLoading ? <Loader2 size={14} className="animate-spin" /> : null}
                Rechazar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* USUARIO: al enviar rendición con sobrante, elige la cuenta donde depositó la diferencia */}
      <PagoModal
        open={envioCuentaOpen}
        proyectoId={solicitud?.proyecto_id ?? null}
        title="Cuenta de devolución del sobrante"
        description={`Monto TOTAL a devolver: ${fmtMoney(sobrante, solicitud?.moneda)}. Selecciona la cuenta de la empresa donde depositaste/transferiste la diferencia.`}
        onConfirm={async (cuentaId, fecha) => {
          setCuentaDevolucionSel(cuentaId)
          setFechaDevolucionSel(fecha)
          setEnvioCuentaOpen(false)
          await handleIniciarEnvioRendicion(cuentaId, fecha)
        }}
        onCancel={() => setEnvioCuentaOpen(false)}
      />

      {/* EVALUADOR/VISUALIZADOR/ADMIN: solo confirma la cuenta que ya eligió el usuario */}
      <ConfirmModal
        open={cerrarOpen}
        title="Cerrar rendición"
        message={`Monto TOTAL devuelto: ${fmtMoney(sobrante, solicitud?.moneda)}. Cuenta: ${solicitud?.cuenta_devolucion ? `${solicitud.cuenta_devolucion.banco} · ${solicitud.cuenta_devolucion.numero_cuenta}` : '—'}. Fecha: ${fmtDate(solicitud?.fecha_devolucion ?? null)}. Verifica que el depósito corresponda antes de confirmar.`}
        confirmLabel="Confirmar y cerrar"
        onConfirm={() => handleCerrar()}
        onCancel={() => setCerrarOpen(false)}
      />

      {/* Fallback: rendiciones enviadas antes de este cambio, sin cuenta guardada por el usuario */}
      <PagoModal
        open={cerrarFallbackOpen}
        proyectoId={solicitud?.proyecto_id ?? null}
        title="Devolución de sobrante"
        description={`Esta rendición no tiene cuenta de devolución registrada por el usuario. Monto TOTAL a devolver: ${fmtMoney(sobrante, solicitud?.moneda)}. Selecciona la cuenta a la que se transfirió.`}
        onConfirm={async (cuentaId, fecha) => { await handleCerrar(sobrante, fecha, cuentaId) }}
        onCancel={() => setCerrarFallbackOpen(false)}
      />

      {/* Modales */}
      <PagoModal
        open={pagoOpen}
        proyectoId={solicitud?.proyecto_id ?? null}
        onConfirm={handleConfirmPago}
        onCancel={() => setPagoOpen(false)}
      />

      <ConfirmModal
        open={avisoSustentoOpen}
        title="Falta el sustento"
        message={`${textoFaltaSustento} Si la envías así, te la pueden devolver. Pulsa "Cancelar" para subirlo primero.`}
        confirmLabel="Enviar de todas formas"
        variant="red"
        onConfirm={() => { setAvisoSustentoOpen(false); handleIniciarEnvioRendicion() }}
        onCancel={() => setAvisoSustentoOpen(false)}
      />

      <FirmaModal
        open={firmaOpen}
        title="Firma del beneficiario"
        onClose={() => setFirmaOpen(false)}
        onConfirm={handleEnviarRendicion}
      />

      <ConfirmModal
        open={cancelarOpen}
        title="Cancelar adelanto"
        message="¿Cancelar este adelanto? Esta acción no se puede deshacer."
        confirmLabel="Sí, cancelar"
        variant="red"
        onConfirm={handleCancelar}
        onCancel={() => setCancelarOpen(false)}
      />

      <EditarDatosARendirModal
        solicitud={editarDatosOpen ? solicitud : null}
        onCancel={() => setEditarDatosOpen(false)}
        onSaved={async () => {
          setEditarDatosOpen(false)
          const sol = await getARendirById(Number(id))
          setSolicitud(sol); setDetalles(sol.detalles ?? [])
        }}
      />

      <CorreccionModal
        open={correccionOpen}
        campos={[
          { campo: 'beneficiario_nombre', label: 'Beneficiario', valorActual: solicitud?.beneficiario_nombre ?? null },
          { campo: 'beneficiario_dni',    label: 'DNI / RUC',    valorActual: solicitud?.beneficiario_dni ?? null },
          { campo: 'banco',               label: 'Banco',        valorActual: solicitud?.banco ?? null },
          { campo: 'numero_cuenta',       label: 'Número de cuenta / CCI', valorActual: solicitud?.numero_cuenta ?? null },
        ]}
        onConfirm={handleCorreccion}
        onCancel={() => setCorreccionOpen(false)}
      />
    </div>
  )
}

// ── Sub-component ──────────────────────────────────────────────
function DetalleArchivoBtn({ path }: { path: string }) {
  const [loading, setLoading] = useState(false)

  async function handleClick() {
    setLoading(true)
    try {
      const url = await getArchivoUrl(path)
      window.open(url, '_blank')
    } catch {
      toast.error('No se pudo abrir el archivo')
    } finally {
      setLoading(false)
    }
  }

  return (
    <button
      onClick={handleClick}
      disabled={loading}
      className="flex items-center gap-1 text-xs text-[#003D7D] font-semibold hover:underline disabled:opacity-50"
    >
      {loading ? <Loader2 size={11} className="animate-spin" /> : <ExternalLink size={11} />}
      Ver
    </button>
  )
}
