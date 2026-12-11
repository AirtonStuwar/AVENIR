import { useCallback, useEffect, useState } from 'react'
import { Loader2, Plus, Star, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { BANCOS, esCuentaRecaudadora, labelNumeroCuenta, maxLengthNumeroCuenta, placeholderNumeroCuenta } from '../../solicitud/constants/bancos'
import {
  addCuentaUsuario, asignarCuentaAFondo, deleteCuentaUsuario, getCuentasUsuario, getFondosCajaChica,
  idsDeFondo, marcarCuentaPrincipal, valorFondo,
  type CuentaUsuario, type FondoCajaChica,
} from '../services/usuarioCuentaService'

const INPUT = 'w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#003D7D]/20 focus:border-[#003D7D]/50 focus:bg-white transition-all disabled:text-gray-400'
const LABEL = 'block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1'

export default function CuentasUsuarioEditor({ usuarioId }: { usuarioId: string }) {
  const [cuentas, setCuentas] = useState<CuentaUsuario[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [banco, setBanco] = useState('')
  const [numero, setNumero] = useState('')
  const [moneda, setMoneda] = useState<'PEN' | 'USD'>('PEN')
  const [fondo, setFondo] = useState('')
  const [fondos, setFondos] = useState<FondoCajaChica[]>([])

  useEffect(() => { getFondosCajaChica().then(setFondos).catch(() => {}) }, [])

  const cargar = useCallback(() =>
    getCuentasUsuario(usuarioId)
      .then(setCuentas)
      .catch(() => { toast.error('No se pudieron cargar las cuentas') })
      .finally(() => setLoading(false)),
  [usuarioId])

  useEffect(() => { cargar() }, [cargar])

  async function ejecutar(accion: () => Promise<void>, ok: string) {
    setSaving(true)
    try {
      await accion()
      await cargar()
      toast.success(ok)
      return true
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar')
      return false
    } finally {
      setSaving(false)
    }
  }

  async function agregar() {
    const largo = banco ? maxLengthNumeroCuenta(banco) : 0
    if (!banco) { toast.error('Selecciona el banco'); return }
    if (numero.length !== largo) { toast.error(`El número debe tener ${largo} dígitos (tiene ${numero.length})`); return }
    const ok = await ejecutar(
      () => addCuentaUsuario({
        usuario_id: usuarioId, banco, numero_cuenta: numero, moneda, principal: false,
        ...idsDeFondo(moneda === 'PEN' ? fondo : ''),
      }),
      'Cuenta agregada',
    )
    if (ok) { setBanco(''); setNumero(''); setFondo('') }
  }

  return (
    <div className="space-y-4">
      {loading ? (
        <div className="flex justify-center py-4"><Loader2 size={18} className="animate-spin text-[#003D7D]" /></div>
      ) : cuentas.length === 0 ? (
        <p className="text-xs text-gray-400 text-center py-2">Sin cuentas registradas</p>
      ) : (
        <ul className="space-y-2">
          {cuentas.map(c => (
            <li key={c.id} className="flex items-center gap-2 rounded-xl border border-gray-200 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-gray-700">
                  {c.banco} · {c.moneda === 'USD' ? 'Dólares' : 'Soles'}
                  {c.principal && <span className="ml-2 text-[10px] font-semibold text-amber-600">PRINCIPAL</span>}
                </p>
                <p className="text-xs text-gray-500 break-all">{c.numero_cuenta}</p>
                {c.moneda === 'PEN' && (
                  <label className="mt-1 flex items-center gap-1.5 text-[11px] text-gray-400">
                    Caja chica de
                    <select value={valorFondo(c.proyecto_id, c.proyecto_partida_id)} disabled={saving}
                      onChange={e => ejecutar(() => asignarCuentaAFondo(c.id, e.target.value), 'Cuenta actualizada')}
                      className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-1.5 py-1 text-[11px] text-gray-700 disabled:opacity-50">
                      <option value="">— Ninguna —</option>
                      {fondos.map(f => <option key={f.valor} value={f.valor}>{f.nombre}</option>)}
                    </select>
                  </label>
                )}
              </div>
              {!c.principal && (
                <button type="button" title="Marcar como principal" disabled={saving}
                  onClick={() => ejecutar(() => marcarCuentaPrincipal(c.id), 'Cuenta principal actualizada')}
                  className="p-1.5 rounded-lg text-gray-400 hover:text-amber-600 hover:bg-amber-50 disabled:opacity-50">
                  <Star size={14} />
                </button>
              )}
              <button type="button" title="Eliminar" disabled={saving}
                onClick={() => ejecutar(() => deleteCuentaUsuario(c.id), 'Cuenta eliminada')}
                className="p-1.5 rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-50 disabled:opacity-50">
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="rounded-xl border border-dashed border-gray-200 p-3 space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={LABEL}>Banco</label>
            <select className={INPUT} value={banco} onChange={e => { setBanco(e.target.value); setNumero('') }}>
              <option value="">Seleccionar</option>
              {BANCOS.filter(b => !esCuentaRecaudadora(b)).map(b => <option key={b} value={b}>{b}</option>)}
            </select>
          </div>
          <div>
            <label className={LABEL}>Moneda</label>
            <select className={INPUT} value={moneda} onChange={e => setMoneda(e.target.value as 'PEN' | 'USD')}>
              <option value="PEN">Soles</option>
              <option value="USD">Dólares</option>
            </select>
          </div>
        </div>
        <div>
          <label className={LABEL}>{banco ? labelNumeroCuenta(banco) : 'Número de cuenta / CCI'}</label>
          <input className={INPUT} value={numero} disabled={!banco}
            maxLength={banco ? maxLengthNumeroCuenta(banco) : 20}
            placeholder={banco ? placeholderNumeroCuenta(banco) : 'Elige primero el banco'}
            onChange={e => setNumero(e.target.value.replace(/\D/g, ''))} />
        </div>
        {moneda === 'PEN' && (
          <div>
            <label className={LABEL}>Caja chica de (opcional)</label>
            <select className={INPUT} value={fondo} onChange={e => setFondo(e.target.value)}>
              <option value="">— Ninguna —</option>
              {fondos.map(f => <option key={f.valor} value={f.valor}>{f.nombre}</option>)}
            </select>
          </div>
        )}
        <button type="button" onClick={agregar} disabled={saving || !banco || !numero}
          className="w-full h-9 rounded-xl bg-[#003D7D] text-white text-sm font-medium flex items-center justify-center gap-2 hover:bg-[#002D5C] disabled:opacity-40">
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Agregar cuenta
        </button>
      </div>
    </div>
  )
}
