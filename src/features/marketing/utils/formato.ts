export const fmt = (n: number) => n.toLocaleString('es-PE')
export const pct = (a: number, b: number) =>
  b > 0 ? `${(a / b * 100).toLocaleString('es-PE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : '—'
export const colorMeta = (a: number, b: number) => (b > 0 ? (a >= b ? 'text-emerald-600' : 'text-red-600') : 'text-gray-400')

export const th = 'px-2 py-2 text-left text-xs font-semibold text-gray-500 bg-gray-50 whitespace-nowrap'
export const td = 'px-2 py-1.5 text-xs text-gray-800 border-t border-gray-100 whitespace-nowrap'
export const selector = 'border border-gray-200 rounded-xl px-3 py-2 text-sm bg-white'

export function descargarCsv(nombre: string, filas: (string | number)[][]) {
  const texto = filas.map(f => f.map(v => `"${String(v).replaceAll('"', '""')}"`).join(';')).join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['﻿' + texto], { type: 'text/csv;charset=utf-8' }))
  a.download = nombre
  a.click()
  URL.revokeObjectURL(a.href)
}
