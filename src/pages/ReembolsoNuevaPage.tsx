import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { buscarDocumentoDuplicado, textoDocumentoDuplicado } from '../features/solicitud/services/documentoDuplicadoService'
import { pdf } from '@react-pdf/renderer'
import {
  ChevronLeft, ChevronRight, Plus, Trash2, Upload, Loader2, Send,
} from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { getProyectos, getPartidasByProyecto, getConsumoByProyectos } from '../features/proyecto/services/proyectoService'
import type { ProyectoPartida } from '../features/proyecto/types/proyecto'
import type { Consumo } from '../features/proyecto/services/proyectoService'
import { BANCOS, labelNumeroCuenta, maxLengthNumeroCuenta, placeholderNumeroCuenta, esCuentaRecaudadora } from '../features/solicitud/constants/bancos'
import type { Proyecto } from '../features/proyecto/types/proyecto'
import {
  createReembolso,
  enviarReembolso,
  addDetalleReembolso,
  uploadSustentoReembolso,
  uploadFirmaReembolso,
  getArchivoUrlReembolso,
  recalcTotalReembolso,
  updateReembolso,
} from '../features/reembolso/services/reembolsoService'
import type { SolicitudReembolso, ReembolsoDetalle } from '../features/reembolso/types/reembolso'
import { getUltimaCuentaBancariaPersonal } from '../features/solicitud/services/cuentaBancariaService'
import { useCuentaGuardada } from '../features/usuario/hooks/useCuentaGuardada'
import MisCuentas from '../features/usuario/components/MisCuentas'
import { ReembolsoPDF } from '../features/reembolso/components/ReembolsoPDF'
import FirmaModal from '../features/solicitud/components/FirmaModal'
import { getUserFirmaBlob } from '../features/usuario/services/usuarioService'
import CuentaContableSelect from '../features/solicitud/components/CuentaContableSelect'
import { getPlanContable } from '../features/solicitud/services/solicitudService'
import type { PlanContable } from '../features/solicitud/types/solicitud'
import { supabase } from '../api/supabase'
import logoUrl from '../assets/avenir-logo.png'

interface DetalleRow {
  tempId: number
  fecha_documento: string
  proveedor: string
  tipo_documento: string
  numero_documento: string
  concepto: string
  importe: string
  savedId: number | null
  archivo_path: string | null
  cuenta_referencia_id: number | null   // solo de referencia, no afecta ningún cálculo ni reporte
}

const TIPOS_DOC = ['RECIBO', 'FACTURA', 'BOLETA', 'RXH', 'PLLA-MOV', 'TICKET', 'OTRO']
let nextTempId = 1

function localToday() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function newRow(): DetalleRow {
  return {
    tempId: nextTempId++,
    fecha_documento: localToday(), proveedor: '', tipo_documento: '',
    numero_documento: '', concepto: '', importe: '',
    savedId: null, archivo_path: null, cuenta_referencia_id: null,
  }
}

export default function ReembolsoNuevaPage() {
  const navigate = useNavigate()
  const { user, usuarioProfile, userRole } = useAuthStore()
  const canVerConsumo = userRole === 1 || userRole === 9

  const [step, setStep] = useState<1 | 2>(1)
  const [proyectos, setProyectos] = useState<Proyecto[]>([])
  const [saving, setSaving] = useState(false)
  const [solicitudCreada, setSolicitudCreada] = useState<SolicitudReembolso | null>(null)

  // Step 1
  const [dniEdit,       setDniEdit]       = useState(usuarioProfile?.dni ?? '')
  const [proyectoId,    setProyectoId]    = useState<string>('')
  const [partidaId,     setPartidaId]     = useState<string>('')
  const [partidas,      setPartidas]      = useState<ProyectoPartida[]>([])
  const [moneda,        setMoneda]        = useState<'PEN' | 'USD'>('PEN')
  const [fechaRequerida, setFechaRequerida] = useState(localToday())
  const [banco,         setBanco]         = useState('')
  const [numeroCuenta,  setNumeroCuenta]  = useState('')
  const [sustentoFile,  setSustentoFile]  = useState<File | null>(null)

  // Step 2
  const [rows, setRows] = useState<DetalleRow[]>([newRow()])
  const [planOpciones, setPlanOpciones] = useState<PlanContable[]>([])
  useEffect(() => { getPlanContable().then(setPlanOpciones).catch(() => {}) }, [])

  // Firma
  const [firmaOpen, setFirmaOpen] = useState(false)
  const [firmaBlob, setFirmaBlob] = useState<Blob | null>(null)

  useEffect(() => {
    getProyectos({ pageSize: 100 })
      .then(r => setProyectos(r.data))
      .catch(() => toast.error('No se pudieron cargar los proyectos'))
  }, [])

  const misCuentas = useCuentaGuardada({
    userId: user?.id, moneda, activo: true,
    banco, numero: numeroCuenta, setBanco, setNumero: setNumeroCuenta,
    getUltima: id => getUltimaCuentaBancariaPersonal(id).then(c => c && { banco: c.banco, numero: c.numero_cuenta }),
  })

  const [consumoPartidas, setConsumoPartidas] = useState<Record<number, Consumo>>({})

  useEffect(() => {
    setPartidaId('')
    setPartidas([])
    setConsumoPartidas({})
    if (!proyectoId) return
    const pid = Number(proyectoId)
    Promise.all([
      getPartidasByProyecto(pid),
      canVerConsumo ? getConsumoByProyectos([pid]) : Promise.resolve(null),
    ])
      .then(([parts, c]) => {
        setPartidas(parts as ProyectoPartida[])
        if (c) setConsumoPartidas((c as { porPartida: Record<number, Consumo> }).porPartida)
      })
      .catch(() => {})
  }, [proyectoId, canVerConsumo])

  // ── Step 1 ────────────────────────────────────────────────────
  async function handleStep1() {
    if (!user?.id) return
    if (partidas.length > 0 && !partidaId) {
      toast.error('Selecciona un centro de costo de la empresa')
      return
    }
    setSaving(true)
    try {
      if (dniEdit !== (usuarioProfile?.dni ?? '')) {
        await supabase.from('usuario').update({ dni: dniEdit || null }).eq('id', user.id)
      }

      const payload = {
        proyecto_id: proyectoId ? Number(proyectoId) : null,
        proyecto_partida_id: partidaId ? Number(partidaId) : null,
        moneda,
        fecha_requerida: fechaRequerida || null,
        banco: banco || null,
        numero_cuenta: numeroCuenta || null,
      }

      let sol: SolicitudReembolso

      if (solicitudCreada) {
        // Ya existe — solo actualizar, no duplicar
        await updateReembolso(solicitudCreada.id, payload)
        sol = { ...solicitudCreada, ...payload }
      } else {
        sol = await createReembolso({
          ...payload,
          beneficiario_id: user.id,
          estado: 'Pendiente',
          documento_sustento_path: null,
        })
      }

      if (sustentoFile) {
        const path = await uploadSustentoReembolso(sustentoFile, sol.id)
        await updateReembolso(sol.id, { documento_sustento_path: path })
        sol.documento_sustento_path = path
      }

      sol.beneficiario_nombre = usuarioProfile?.nombre_completo ?? null
      sol.beneficiario_dni    = dniEdit || null
      sol.beneficiario_cargo  = usuarioProfile?.cargo ?? null
      setSolicitudCreada(sol)
      setStep(2)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al guardar')
    } finally {
      setSaving(false)
    }
  }

  // ── Step 2 ────────────────────────────────────────────────────
  // Aviso (no bloquea) si el N° de documento ya está registrado en otro lugar del sistema
  async function avisarDocDuplicado(numero: string, savedId: number | null, proveedor?: string) {
    try {
      const d = await buscarDocumentoDuplicado(numero, 'reembolso', savedId, solicitudCreada?.codigo, proveedor)
      if (d.length) toast('⚠ Este N° ya está registrado: ' + d.map(textoDocumentoDuplicado).join(' · '), { duration: 9000 })
    } catch { /* es solo un aviso */ }
  }

  function updateRow(tempId: number, field: keyof DetalleRow, value: string | File | null) {
    setRows(prev => prev.map(r => r.tempId === tempId ? { ...r, [field]: value } : r))
  }
  function setCuentaRow(tempId: number, id: number | null) {
    setRows(prev => prev.map(r => r.tempId === tempId ? { ...r, cuenta_referencia_id: id } : r))
  }
  function addRow() { setRows(prev => [...prev, newRow()]) }
  function removeRow(tempId: number) {
    setRows(prev => prev.length > 1 ? prev.filter(r => r.tempId !== tempId) : prev)
  }

  const totalDetalle = rows.reduce((acc, r) => acc + (parseFloat(r.importe) || 0), 0)

  async function handleEnviar() {
    if (!solicitudCreada || !user?.id) return

    let blob: Blob | null = firmaBlob
    if (!blob && usuarioProfile?.firma_path) {
      try { blob = await getUserFirmaBlob(usuarioProfile.firma_path) } catch { /* sin firma previa */ }
    }
    if (!blob) { setFirmaOpen(true); return }
    await doEnviar(blob)
  }

  async function doEnviar(blob: Blob) {
    if (!solicitudCreada || !user?.id) return
    setSaving(true)
    try {
      const savedDetalles: ReembolsoDetalle[] = []
      for (const row of rows) {
        if (!row.concepto && !row.importe) continue
        const det = await addDetalleReembolso({
          solicitud_reembolso_id: solicitudCreada.id,
          fecha_documento: row.fecha_documento || null,
          proveedor: row.proveedor || null,
          tipo_documento: row.tipo_documento || null,
          numero_documento: row.numero_documento || null,
          concepto: row.concepto || null,
          importe: parseFloat(row.importe) || 0,
          archivo_path: null,
          cuenta_referencia_id: row.cuenta_referencia_id,
        })
        savedDetalles.push(det)
      }

      await recalcTotalReembolso(solicitudCreada.id)

      const firmaPath = await uploadFirmaReembolso(blob, solicitudCreada.id, 'firma_usuario')
      let firmaUsuarioSrc: string | null = null
      try { firmaUsuarioSrc = await getArchivoUrlReembolso(firmaPath) } catch { /* noop */ }

      const enrichedSol: SolicitudReembolso = {
        ...solicitudCreada,
        total_reembolso: totalDetalle,
        beneficiario_nombre: usuarioProfile?.nombre_completo ?? null,
        beneficiario_dni:    usuarioProfile?.dni ?? null,
        beneficiario_cargo:  usuarioProfile?.cargo ?? null,
      }

      const pdfBlob = await pdf(
        <ReembolsoPDF
          solicitud={enrichedSol}
          detalles={savedDetalles}
          logoSrc={logoUrl}
          firmaUsuarioSrc={firmaUsuarioSrc}
          firmaAprobadorSrc={null}
        />
      ).toBlob()

      const url = URL.createObjectURL(pdfBlob)
      const a   = document.createElement('a')
      a.href    = url
      a.download = `${solicitudCreada.codigo ?? `RMB-${solicitudCreada.id}`}.pdf`
      a.click()
      URL.revokeObjectURL(url)

      await enviarReembolso(solicitudCreada.id)

      toast.success('Solicitud enviada a revisión')
      navigate('/reembolso')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al enviar')
    } finally {
      setSaving(false)
    }
  }

  const sym = moneda === 'USD' ? '$' : 'S/'
  const loc = moneda === 'USD' ? 'en-US' : 'es-PE'

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">

      {/* Header */}
      <div className="flex items-center gap-3">
        <button
          onClick={() => step === 1 ? navigate('/reembolso') : setStep(1)}
          className="p-2 rounded-xl hover:bg-gray-100 transition-colors"
        >
          <ChevronLeft size={20} className="text-gray-600" />
        </button>
        <div>
          <h1 className="text-xl font-bold text-gray-900">Nueva solicitud de Reembolso</h1>
          <p className="text-sm text-gray-500">Paso {step} de 2</p>
        </div>
      </div>

      {/* Step indicator */}
      <div className="flex items-center gap-2">
        {[1, 2].map(n => (
          <div key={n} className="flex items-center gap-2">
            <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold transition-colors ${
              step === n ? 'bg-[#003D7D] text-white' :
              step > n   ? 'bg-green-500 text-white' :
                           'bg-gray-200 text-gray-500'
            }`}>{n}</div>
            {n < 2 && <div className="w-12 h-0.5 bg-gray-200" />}
          </div>
        ))}
        <span className="ml-2 text-sm text-gray-500">
          {step === 1 ? 'Datos generales' : 'Detalle de gastos'}
        </span>
      </div>

      {/* ── STEP 1 ── */}
      {step === 1 && (
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 space-y-5">
          <h2 className="text-base font-semibold text-gray-900">Datos generales</h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Beneficiario */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Beneficiario</label>
              <input
                readOnly
                value={usuarioProfile?.nombre_completo ?? usuarioProfile?.correo ?? ''}
                className="w-full h-10 px-3 rounded-xl border border-gray-200 bg-gray-50 text-sm text-gray-600 cursor-not-allowed"
              />
            </div>

            {/* DNI */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">DNI</label>
              <input
                type="text"
                value={dniEdit}
                onChange={e => setDniEdit(e.target.value)}
                maxLength={8}
                placeholder="12345678"
                className="w-full h-10 px-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/30 focus:border-[#003D7D]"
              />
            </div>

            {/* Proyecto */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Empresa</label>
              <select
                value={proyectoId}
                onChange={e => setProyectoId(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/30 focus:border-[#003D7D] bg-white"
              >
                <option value="">— Sin empresa —</option>
                {proyectos.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </select>
            </div>

            {/* Partida */}
            {partidas.length > 0 && (
            <div className="space-y-1">
              <label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Centro de costo *</label>
              <select
                value={partidaId}
                onChange={e => setPartidaId(e.target.value)}
                className={`w-full h-10 px-3 rounded-xl border text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/30 focus:border-[#003D7D] bg-white ${!partidaId ? 'border-orange-300' : 'border-gray-200'}`}
              >
                <option value="">Seleccionar centro de costo</option>
                {partidas.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </select>
              {!partidaId && <p className="text-xs text-orange-500">Selecciona un centro de costo para continuar</p>}
              {canVerConsumo && (() => {
                if (!partidaId) return null
                const sel = partidas.find(p => p.id === Number(partidaId))
                const c = consumoPartidas[Number(partidaId)]
                if (!sel || !c) return null
                const pres = moneda === 'USD' ? sel.presupuesto_usd : sel.presupuesto_pen
                const cons = moneda === 'USD' ? c.usd : c.pen
                if (pres <= 0) return null
                const pct = (cons / pres) * 100
                const sym = moneda === 'USD' ? '$' : 'S/'
                const saldo = pres - cons
                if (pct <= 80) return (
                  <p className="text-[11px] text-emerald-600">
                    Saldo disponible: {sym} {saldo.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ({(100 - pct).toFixed(0)}%)
                  </p>
                )
                return (
                  <div className={`flex items-start gap-1.5 px-3 py-2 rounded-lg text-xs ${pct >= 100 ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>
                    <span className="shrink-0 mt-0.5">⚠️</span>
                    <span>{pct >= 100
                      ? `Presupuesto agotado — consumido ${sym} ${cons.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} de ${sym} ${pres.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                      : `Presupuesto al ${pct.toFixed(0)}% — saldo: ${sym} ${saldo.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    </span>
                  </div>
                )
              })()}
            </div>
            )}

            {/* Moneda */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Moneda</label>
              <select
                value={moneda}
                onChange={e => setMoneda(e.target.value as 'PEN' | 'USD')}
                className="w-full h-10 px-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/30 focus:border-[#003D7D] bg-white"
              >
                <option value="PEN">S/ Soles (PEN)</option>
                <option value="USD">$ Dólares (USD)</option>
              </select>
            </div>

            {/* Fecha requerida */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Fecha requerida</label>
              <input
                type="date"
                value={fechaRequerida}
                onChange={e => setFechaRequerida(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/30 focus:border-[#003D7D]"
              />
            </div>

            {misCuentas.cuentas.length > 0 && (
              <div className="md:col-span-2">
                <MisCuentas cuentas={misCuentas.cuentas} seleccionada={misCuentas.seleccionada} elegir={misCuentas.elegir} />
              </div>
            )}

            {/* Banco */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Banco</label>
              <select
                value={banco}
                onChange={e => { setBanco(e.target.value); setNumeroCuenta(''); misCuentas.manual() }}
                className="w-full h-10 px-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/30 focus:border-[#003D7D] bg-white"
              >
                <option value="">— Seleccionar banco —</option>
                {BANCOS.map(b => <option key={b} value={b}>{b}</option>)}
              </select>
            </div>

            {/* Número cuenta */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">
                {banco ? labelNumeroCuenta(banco) : 'Número de cuenta / CCI'}
              </label>
              <input
                type="text"
                value={numeroCuenta}
                onChange={e => {
                  setNumeroCuenta(esCuentaRecaudadora(banco) ? e.target.value : e.target.value.replace(/\D/g, ''))
                  misCuentas.manual()
                }}
                maxLength={banco ? maxLengthNumeroCuenta(banco) : 20}
                placeholder={banco ? placeholderNumeroCuenta(banco) : '—'}
                disabled={!banco}
                className="w-full h-10 px-3 rounded-xl border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/30 focus:border-[#003D7D] disabled:bg-gray-50 disabled:text-gray-400"
              />
              {misCuentas.origen === 'ultima' && (
                <p className="text-xs text-gray-400">Autocompletado de tu última solicitud — puedes cambiarlo</p>
              )}
            </div>

            {/* Sustento */}
            <div className="space-y-1">
              <label className="text-xs font-semibold text-gray-600 uppercase tracking-wide">Documento sustento</label>
              <label className="flex items-center gap-2 h-10 px-3 rounded-xl border border-dashed border-gray-300 cursor-pointer hover:border-[#003D7D] hover:bg-[#003D7D]/[0.02] transition-colors">
                <Upload size={14} className="text-gray-400" />
                <span className="text-sm text-gray-500 truncate">
                  {sustentoFile ? sustentoFile.name : 'Seleccionar archivo…'}
                </span>
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  className="hidden"
                  onChange={e => setSustentoFile(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              onClick={handleStep1}
              disabled={saving}
              className="flex items-center gap-2 h-10 px-6 rounded-xl bg-[#003D7D] text-white text-sm font-semibold hover:bg-[#002D5C] disabled:opacity-50 transition-colors"
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <ChevronRight size={16} />}
              Siguiente
            </button>
          </div>
        </div>
      )}

      {/* ── STEP 2 ── */}
      {step === 2 && solicitudCreada && (
        <div className="space-y-4">
          {/* Info card */}
          <div className="bg-[#003D7D]/[0.04] border border-[#003D7D]/20 rounded-2xl px-5 py-3 flex items-center gap-4 text-sm">
            <span className="font-mono font-bold text-[#003D7D]">{solicitudCreada.codigo}</span>
            <span className="text-gray-600">Reembolso en <strong>{moneda}</strong></span>
          </div>

          {/* Detail table */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
              <h2 className="text-base font-semibold text-gray-900">Detalle de gastos</h2>
              <button
                onClick={addRow}
                className="flex items-center gap-1.5 h-8 px-3 rounded-xl border border-[#003D7D]/30 text-xs font-semibold text-[#003D7D] hover:bg-[#003D7D]/[0.04] transition-colors"
              >
                <Plus size={13} /> Agregar fila
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100">
                    <th className="text-left px-3 py-2.5 font-semibold text-gray-500 uppercase tracking-wide w-28">Fecha Doc.</th>
                    <th className="text-left px-3 py-2.5 font-semibold text-gray-500 uppercase tracking-wide">Proveedor</th>
                    <th className="text-left px-3 py-2.5 font-semibold text-gray-500 uppercase tracking-wide w-32">Tipo Doc.</th>
                    <th className="text-left px-3 py-2.5 font-semibold text-gray-500 uppercase tracking-wide w-28">N° Doc.</th>
                    <th className="text-left px-3 py-2.5 font-semibold text-gray-500 uppercase tracking-wide">Concepto</th>
                    <th className="text-left px-3 py-2.5 font-semibold text-gray-500 uppercase tracking-wide w-52" title="Opcional, solo de referencia para tu Excel">Cuenta contable (ref.)</th>
                    <th className="text-right px-3 py-2.5 font-semibold text-gray-500 uppercase tracking-wide w-24">Importe</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {rows.map(row => (
                    <tr key={row.tempId} className="hover:bg-gray-50">
                      <td className="px-2 py-1.5">
                        <input type="date" value={row.fecha_documento}
                          onChange={e => updateRow(row.tempId, 'fecha_documento', e.target.value)}
                          className="w-full h-8 px-2 rounded-lg border border-gray-200 text-xs focus:outline-none focus:ring-1 focus:ring-[#003D7D]/40"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input type="text" value={row.proveedor} placeholder="Proveedor"
                          onChange={e => updateRow(row.tempId, 'proveedor', e.target.value)}
                          className="w-full h-8 px-2 rounded-lg border border-gray-200 text-xs focus:outline-none focus:ring-1 focus:ring-[#003D7D]/40"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input list={`tipos-${row.tempId}`} value={row.tipo_documento} placeholder="Tipo"
                          onChange={e => updateRow(row.tempId, 'tipo_documento', e.target.value)}
                          className="w-full h-8 px-2 rounded-lg border border-gray-200 text-xs focus:outline-none focus:ring-1 focus:ring-[#003D7D]/40"
                        />
                        <datalist id={`tipos-${row.tempId}`}>
                          {TIPOS_DOC.map(t => <option key={t} value={t} />)}
                        </datalist>
                      </td>
                      <td className="px-2 py-1.5">
                        <input type="text" value={row.numero_documento} placeholder="N° doc"
                          onChange={e => updateRow(row.tempId, 'numero_documento', e.target.value)}
                          onBlur={e => { if (e.target.value.trim()) avisarDocDuplicado(e.target.value, row.savedId, row.proveedor) }}
                          className="w-full h-8 px-2 rounded-lg border border-gray-200 text-xs focus:outline-none focus:ring-1 focus:ring-[#003D7D]/40"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input type="text" value={row.concepto} placeholder="Concepto / descripción"
                          onChange={e => updateRow(row.tempId, 'concepto', e.target.value)}
                          className="w-full h-8 px-2 rounded-lg border border-gray-200 text-xs focus:outline-none focus:ring-1 focus:ring-[#003D7D]/40"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <CuentaContableSelect
                          compact
                          value={row.cuenta_referencia_id}
                          onChange={id => setCuentaRow(row.tempId, id)}
                          opciones={planOpciones}
                          placeholder="Buscar cuenta…"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input type="number" value={row.importe} placeholder="0.00" min="0" step="0.01"
                          onChange={e => updateRow(row.tempId, 'importe', e.target.value)}
                          className="w-full h-8 px-2 rounded-lg border border-gray-200 text-xs text-right focus:outline-none focus:ring-1 focus:ring-[#003D7D]/40"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <button onClick={() => removeRow(row.tempId)} disabled={rows.length <= 1}
                          className="p-1.5 rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-50 disabled:opacity-30 transition-colors"
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-[#003D7D]/[0.04] border-t-2 border-[#003D7D]/20">
                    <td colSpan={6} className="px-3 py-2.5 text-xs font-bold text-gray-700 text-right uppercase">
                      Total a reembolsar:
                    </td>
                    <td className="px-3 py-2.5 text-right font-bold text-[#003D7D] text-sm">
                      {sym} {totalDetalle.toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-between">
            <button
              onClick={() => setStep(1)}
              disabled={saving}
              className="flex items-center gap-2 h-10 px-5 rounded-xl border border-gray-200 text-sm font-semibold text-gray-600 hover:bg-gray-50 disabled:opacity-50 transition-colors"
            >
              <ChevronLeft size={16} /> Anterior
            </button>
            <button
              onClick={handleEnviar}
              disabled={saving}
              className="flex items-center gap-2 h-10 px-6 rounded-xl bg-[#003D7D] text-white text-sm font-semibold hover:bg-[#002D5C] disabled:opacity-50 transition-colors"
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
              Enviar a revisión
            </button>
          </div>
        </div>
      )}

      <FirmaModal
        open={firmaOpen}
        title="Firma del solicitante"
        onClose={() => setFirmaOpen(false)}
        onConfirm={async (blob) => {
          setFirmaBlob(blob)
          setFirmaOpen(false)
          await doEnviar(blob)
        }}
      />
    </div>
  )
}
