import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { INDICADORES, PROYECTOS, type Indicador, type RegistroMes } from '../services/marketingService'
import { Barra, Panel, Tarjeta } from './Piezas'
import { colorMeta, descargarCsv, fmt, pct, selector, td, th } from '../utils/formato'

const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Set', 'Oct', 'Nov', 'Dic']
const GRUPOS: Record<string, string> = {
  META: 'Digital', GOOGLE: 'Digital', NEXO: 'Digital', WEB: 'Digital', 'ASISTENTE IA': 'Digital',
  CERCO: 'Tradicional', PANELES: 'Tradicional', ACTIVACIONES: 'Tradicional', FERIA: 'Tradicional',
  CORREDORES: 'Otros', REFERIDOS: 'Otros', OTROS: 'Otros',
}
const COLORES: Record<string, string> = { Digital: '#003D7D', Tradicional: '#609dc5', Otros: '#9ba8b7' }

const clave = (r: RegistroMes) => r.y * 100 + r.m
const etiqueta = (k: number) => `${MESES[k % 100 - 1]} ${String(Math.floor(k / 100)).slice(2)}`
const real = (rs: RegistroMes[], k: Indicador) => rs.reduce((s, r) => s + (r.real[k] ?? 0), 0)
const meta = (rs: RegistroMes[], k: Indicador) => rs.reduce((s, r) => s + (r.goal[k] ?? 0), 0)

export default function EmbudoTab({ filas }: { filas: RegistroMes[] }) {
  const periodos = [...new Set(filas.map(clave))].sort((a, b) => a - b)
  const ultimo = periodos[periodos.length - 1] ?? 0
  const inicio = periodos.find(k => Math.floor(k / 100) === Math.floor(ultimo / 100)) ?? ultimo
  const [proyecto, setProyecto] = useState('')
  const [desde, setDesde] = useState(inicio)
  const [hasta, setHasta] = useState(ultimo)
  const [indicador, setIndicador] = useState<Indicador>('Captaciones')

  const todos = filas.filter(r => clave(r) >= desde && clave(r) <= hasta)
  const sel = proyecto ? todos.filter(r => r.p === proyecto) : todos
  const t = Object.fromEntries(INDICADORES.map(k => [k, real(sel, k)])) as Record<Indicador, number>
  const meses = [...new Set(sel.map(clave))].sort((a, b) => a - b)

  const serie = (k: Indicador) => meses.map(p => {
    const rr = sel.filter(r => clave(r) === p)
    return { mes: etiqueta(p), Real: real(rr, k), Meta: meta(rr, k) }
  })

  const medios = Object.keys(GRUPOS)
    .map(c => ({ c, v: sel.reduce((s, r) => s + (r.channels[c] ?? 0), 0) }))
    .sort((a, b) => b.v - a.v)
  const totalMedios = medios.reduce((s, x) => s + x.v, 0)

  const porProyecto = PROYECTOS.map(p => ({ p, rr: todos.filter(r => r.p === p) }))

  function exportar() {
    const canales = Object.keys(GRUPOS)
    descargarCsv('Avenir_Marketing.csv', [
      ['Proyecto', 'Año', 'Mes', ...INDICADORES.flatMap(k => (k === 'Caídas' ? [`${k} real`] : [`${k} real`, `${k} meta`])), ...canales],
      ...sel.map(r => [
        r.p, r.y, r.m,
        ...INDICADORES.flatMap(k => (k === 'Caídas' ? [r.real[k] ?? ''] : [r.real[k] ?? '', r.goal[k] ?? ''])),
        ...canales.map(c => r.channels[c] ?? ''),
      ]),
    ])
  }

  const grafico = (k: Indicador) => (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={serie(k)}>
        <CartesianGrid vertical={false} stroke="#e5e7eb" />
        <XAxis dataKey="mes" tick={{ fontSize: 11 }} />
        <YAxis tick={{ fontSize: 11 }} width={40} allowDecimals={false} />
        <Tooltip />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar dataKey="Real" fill="#003D7D" radius={[3, 3, 0, 0]} maxBarSize={20} />
        {k !== 'Caídas' && <Bar dataKey="Meta" fill="#9fb6ce" radius={[3, 3, 0, 0]} maxBarSize={20} />}
      </BarChart>
    </ResponsiveContainer>
  )

  const opciones = periodos.map(k => <option key={k} value={k}>{etiqueta(k)}</option>)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <select className={selector} value={proyecto} onChange={e => setProyecto(e.target.value)} aria-label="Proyecto">
          <option value="">Todos los proyectos</option>
          {PROYECTOS.map(p => <option key={p}>{p}</option>)}
        </select>
        <select className={selector} value={desde} aria-label="Desde"
          onChange={e => { const v = Number(e.target.value); setDesde(v); if (v > hasta) setHasta(v) }}>{opciones}</select>
        <select className={selector} value={hasta} aria-label="Hasta"
          onChange={e => { const v = Number(e.target.value); setHasta(v); if (v < desde) setDesde(v) }}>{opciones}</select>
        <button onClick={exportar} className="px-4 py-2 rounded-xl border border-gray-200 bg-white text-sm font-medium">Exportar CSV</button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {INDICADORES.map(k => k === 'Caídas'
          ? <Tarjeta key={k} titulo={k} valor={fmt(t[k])} detalle={<>Tasa: <b>{pct(t[k], t.Separaciones)}</b> de separaciones</>} />
          : <Tarjeta key={k} titulo={k} valor={fmt(t[k])} avance={meta(sel, k) ? t[k] / meta(sel, k) : 0}
              detalle={<>Meta: {fmt(meta(sel, k))}<br /><span className={colorMeta(t[k], meta(sel, k))}>{pct(t[k], meta(sel, k))} de cumplimiento</span></>} />)}
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Panel titulo="Embudo de ventas" nota="Volúmenes del periodo por etapa; las caídas van aparte.">
          {INDICADORES.filter(k => k !== 'Caídas').map(k =>
            <Barra key={k} nombre={k} valor={t[k]} max={t.Captaciones} texto={fmt(t[k])} />)}
          <div className="grid grid-cols-3 gap-2 mt-3">
            {([
              [pct(t.Proformas, t.Captaciones), 'Captaciones → proformas'],
              [pct(t.Visitas, t.Proformas), 'Proformas → visitas'],
              [pct(t.Separaciones, t.Visitas), 'Visitas → separaciones'],
              [pct(t.Ventas, t.Separaciones), 'Separaciones → ventas'],
              [pct(t['Caídas'], t.Separaciones), 'Tasa de caídas'],
              [pct(t.Ventas, t.Captaciones), 'Conversión global'],
            ]).map(([v, n]) => (
              <div key={n} className="bg-gray-50 rounded-xl p-2">
                <p className="text-sm font-bold text-gray-800">{v}</p>
                <p className="text-[11px] text-gray-500">{n}</p>
              </div>
            ))}
          </div>
        </Panel>
        <Panel titulo="Evolución de indicadores" nota="Real contra meta, por mes.">
          <select className={`${selector} mb-2`} value={indicador} onChange={e => setIndicador(e.target.value as Indicador)} aria-label="Indicador">
            {INDICADORES.map(k => <option key={k}>{k}</option>)}
          </select>
          {grafico(indicador)}
        </Panel>
        <Panel titulo="Evolución de ventas" nota="Ventas reales contra meta.">{grafico('Ventas')}</Panel>
        <Panel titulo="Ventas por proyecto" nota="Solo responde al filtro de periodo.">
          {porProyecto.map(({ p, rr }) => {
            const max = Math.max(1, ...porProyecto.flatMap(x => [real(x.rr, 'Ventas'), meta(x.rr, 'Ventas')]))
            return (
              <div key={p} className="mb-2">
                <Barra nombre={p} valor={real(rr, 'Ventas')} max={max} texto={`${fmt(real(rr, 'Ventas'))} real`} />
                <Barra nombre="" valor={meta(rr, 'Ventas')} max={max} texto={`${fmt(meta(rr, 'Ventas'))} meta`} color="#9fb6ce" />
              </div>
            )
          })}
        </Panel>
        <Panel titulo="Medios de captación" nota="Cantidad y participación del periodo.">
          {medios.map(x => <Barra key={x.c} nombre={x.c} valor={x.v} max={medios[0].v} color={COLORES[GRUPOS[x.c]]} texto={`${fmt(x.v)} · ${pct(x.v, totalMedios)}`} />)}
        </Panel>
        <Panel titulo="Composición de la captación" nota="Digital, tradicional y otros medios.">
          {Object.keys(COLORES).map(g => {
            const v = medios.filter(x => GRUPOS[x.c] === g).reduce((s, x) => s + x.v, 0)
            return <Barra key={g} nombre={g} valor={v} max={totalMedios} color={COLORES[g]} texto={`${fmt(v)} · ${pct(v, totalMedios)}`} />
          })}
          <h3 className="text-sm font-semibold text-gray-800 mt-4 mb-1">Captaciones por proyecto</h3>
          {porProyecto.map(({ p, rr }) =>
            <Barra key={p} nombre={p} valor={real(rr, 'Captaciones')} max={Math.max(1, ...porProyecto.map(x => real(x.rr, 'Captaciones')))} texto={fmt(real(rr, 'Captaciones'))} />)}
        </Panel>
      </div>

      <Panel titulo="Desempeño por proyecto" nota="Resultado y cumplimiento de la meta. Solo responde al filtro de periodo.">
        <table className="w-full">
          <thead><tr><th className={th}>Proyecto</th>{INDICADORES.map(k => <th key={k} className={th}>{k}</th>)}<th className={th}>Conv. global</th></tr></thead>
          <tbody>
            {[...porProyecto, { p: 'TOTAL', rr: todos }].map(({ p, rr }) => (
              <tr key={p} className={p === 'TOTAL' ? 'font-bold bg-gray-50' : ''}>
                <td className={td}>{p}</td>
                {INDICADORES.map(k => (
                  <td key={k} className={td}>
                    {rr.length ? fmt(real(rr, k)) : '—'}
                    <span className={`block text-[11px] ${k === 'Caídas' ? 'text-gray-400' : colorMeta(real(rr, k), meta(rr, k))}`}>
                      {k === 'Caídas' ? pct(real(rr, k), real(rr, 'Separaciones')) : pct(real(rr, k), meta(rr, k))}
                    </span>
                  </td>
                ))}
                <td className={td}>{pct(real(rr, 'Ventas'), real(rr, 'Captaciones'))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <Panel titulo="Detalle de ventas por periodo y proyecto" nota="Ventas reales, meta y cumplimiento. Solo responde al filtro de periodo.">
        <table className="w-full">
          <thead><tr><th className={th}>Periodo</th>{PROYECTOS.map(p => <th key={p} className={th}>{p}</th>)}<th className={th}>TOTAL</th></tr></thead>
          <tbody>
            {[...[...new Set(todos.map(clave))].sort((a, b) => a - b).map(k => ({ l: etiqueta(k), rr: todos.filter(r => clave(r) === k) })), { l: 'TOTAL', rr: todos }].map(({ l, rr }) => (
              <tr key={l} className={l === 'TOTAL' ? 'font-bold bg-gray-50' : ''}>
                <td className={td}>{l}</td>
                {[...PROYECTOS.map(p => rr.filter(r => r.p === p)), rr].map((x, i) => (
                  <td key={i} className={td}>
                    {x.length ? <>{fmt(real(x, 'Ventas'))}<span className="block text-[11px] text-gray-400">Meta {fmt(meta(x, 'Ventas'))} · <span className={colorMeta(real(x, 'Ventas'), meta(x, 'Ventas'))}>{pct(real(x, 'Ventas'), meta(x, 'Ventas'))}</span></span></> : '—'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </div>
  )
}
