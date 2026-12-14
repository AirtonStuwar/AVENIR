import { useState } from 'react'
import datos from '../data/minutas.json'
import { PROYECTOS, type Minuta } from '../services/marketingService'
import { Barra, Panel, Tarjeta } from './Piezas'
import { descargarCsv, fmt, pct, selector, td, th } from '../utils/formato'

// Departamentos en minuta del archivo "minuta avenir.xlsx" (28/05 al 23/11 de 2026), sin MIXXO ni cocheras sueltas.
// Desde diciembre 2026 se agregan las de Mobysuite (prop nuevas).
const ARCHIVO = datos as Minuta[]
const CON_MINUTAS = PROYECTOS.filter(p => p !== 'MIXXO')
function ranking(rs: Minuta[], campo: 'media' | 'campaign') {
  const m = new Map<string, number>()
  for (const r of rs) m.set(r[campo], (m.get(r[campo]) ?? 0) + 1)
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

export default function MinutasTab({ nuevas }: { nuevas: Minuta[] }) {
  const minutas = [...ARCHIVO, ...nuevas]
  const fechas = minutas.map(r => r.date).sort()
  const MEDIOS = [...new Set(minutas.map(r => r.media))].sort()
  const [proyecto, setProyecto] = useState('')
  const [medio, setMedio] = useState('')
  // Vacío = todo el rango disponible
  const [desdeElegido, setDesde] = useState('')
  const [hastaElegido, setHasta] = useState('')
  const desde = desdeElegido || fechas[0]
  const hasta = hastaElegido || fechas[fechas.length - 1]

  const todos = minutas.filter(r => r.date >= desde && r.date <= hasta && (!medio || r.media === medio))
  const sel = proyecto ? todos.filter(r => r.p === proyecto) : todos
  const medios = ranking(sel, 'media')
  const conCampana = sel.filter(r => r.campaign)
  const campanas = ranking(conCampana, 'campaign')

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <select className={selector} value={proyecto} onChange={e => setProyecto(e.target.value)} aria-label="Proyecto">
          <option value="">Todos los proyectos</option>
          {CON_MINUTAS.map(p => <option key={p}>{p}</option>)}
        </select>
        <input type="date" className={selector} value={desde} onChange={e => setDesde(e.target.value)} aria-label="Desde" />
        <input type="date" className={selector} value={hasta} onChange={e => setHasta(e.target.value)} aria-label="Hasta" />
        <select className={selector} value={medio} onChange={e => setMedio(e.target.value)} aria-label="Medio">
          <option value="">Todos los medios</option>
          {MEDIOS.map(m => <option key={m}>{m}</option>)}
        </select>
        <button className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-sm font-medium"
          onClick={() => descargarCsv('Avenir_Minutas.csv', [
            ['Tipo', 'Nombre', 'Minutas', 'Participación'],
            ...medios.map(([n, v]) => ['Medio', n, v, pct(v, sel.length)]),
            ...campanas.map(([n, v]) => ['Campaña', n, v, pct(v, sel.length)]),
            ['Campaña', 'Sin campaña registrada', sel.length - conCampana.length, pct(sel.length - conCampana.length, sel.length)],
          ])}>Exportar CSV</button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tarjeta titulo="Departamentos en minuta" valor={fmt(sel.length)} detalle="Unidades registradas" />
        <Tarjeta titulo="Principal medio" valor={medios[0]?.[0] ?? '—'} detalle={medios[0] ? `${fmt(medios[0][1])} minutas · ${pct(medios[0][1], sel.length)}` : 'Sin registros'} />
        <Tarjeta titulo="Minutas con campaña" valor={fmt(conCampana.length)} detalle={`${pct(conCampana.length, sel.length)} del total`} />
        <Tarjeta titulo="Campaña líder" valor={campanas.length > 1 && campanas[0][1] === campanas[1][1] ? 'Empate' : campanas[0]?.[0] ?? '—'} detalle={campanas[0] ? `${fmt(campanas[0][1])} minutas` : 'Sin campaña identificada'} />
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Panel titulo="Medios que generan minutas" nota="META agrupa Facebook e Instagram; debajo va su desglose.">
          {medios.map(([n, v]) => (
            <div key={n}>
              <Barra nombre={n} valor={v} max={medios[0][1]} texto={`${fmt(v)} · ${pct(v, sel.length)}`} />
              {n === 'META' && ['FACEBOOK', 'INSTAGRAM'].map(pl => {
                const c = sel.filter(r => r.media === 'META' && r.platform === pl).length
                return <Barra key={pl} nombre={`↳ ${pl}`} valor={c} max={medios[0][1]} color="#609dc5" texto={`${fmt(c)} · ${pct(c, sel.length)}`} />
              })}
            </div>
          ))}
          {!medios.length && <p className="text-sm text-gray-400">Sin minutas para esta selección.</p>}
        </Panel>
        <Panel titulo="Principal medio por proyecto" nota="Responde a los filtros de fecha y medio.">
          <table className="w-full">
            <thead><tr><th className={th}>Proyecto</th><th className={th}>Principal medio</th><th className={th}>Minutas</th><th className={th}>Participación</th></tr></thead>
            <tbody>{CON_MINUTAS.map(p => {
              const rr = todos.filter(r => r.p === p)
              const v = ranking(rr, 'media')
              const lideres = v.filter(x => x[1] === v[0][1])
              return (
                <tr key={p}>
                  <td className={td}>{p}</td>
                  <td className={`${td} !whitespace-normal`}>{lideres.map(x => x[0]).join(' / ') || '—'}</td>
                  <td className={td}>{v[0] ? fmt(v[0][1]) : '—'} / {fmt(rr.length)}</td>
                  <td className={td}>{v[0] ? pct(v[0][1], rr.length) : '—'}</td>
                </tr>
              )
            })}</tbody>
          </table>
        </Panel>
      </div>

      <Panel titulo="Campañas que generan ventas" nota="Las minutas sin campaña no se atribuyen a ninguna.">
        <table className="w-full">
          <thead><tr><th className={th}>Campaña</th><th className={th}>Proyecto</th><th className={th}>Medio</th><th className={th}>Minutas</th><th className={th}>% del total</th></tr></thead>
          <tbody>{campanas.map(([n, v]) => {
            const rr = conCampana.filter(r => r.campaign === n)
            return (
              <tr key={n}>
                <td className={td}>{n}</td>
                <td className={td}>{[...new Set(rr.map(r => r.p))].join(' / ')}</td>
                <td className={td}>{[...new Set(rr.map(r => r.platform ? `${r.media} (${r.platform})` : r.media))].join(' / ')}</td>
                <td className={td}>{fmt(v)}</td>
                <td className={td}>{pct(v, sel.length)}</td>
              </tr>
            )
          })}</tbody>
        </table>
        {!campanas.length && <p className="text-sm text-gray-400 mt-2">No hay campañas identificadas para esta selección.</p>}
      </Panel>
    </div>
  )
}
