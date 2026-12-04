import { create } from 'zustand'

interface SolicitudFiltrosState {
  proyectoFilter: number | null
  areaFilter: number | null
  mesAprobacion: number | null
  pagoFilter: 'pendiente' | 'pagado' | 'retencion' | null
  monedaFilter: 'PEN' | 'USD' | null
  ordenVencimiento: boolean
  estadoNombre: string | null
  searchQuery: string
  setProyectoFilter: (v: number | null) => void
  setAreaFilter: (v: number | null) => void
  setMesAprobacion: (v: number | null) => void
  setPagoFilter: (v: 'pendiente' | 'pagado' | 'retencion' | null) => void
  setMonedaFilter: (v: 'PEN' | 'USD' | null) => void
  setOrdenVencimiento: (v: boolean) => void
  setEstadoNombre: (v: string | null) => void
  setSearchQuery: (v: string) => void
  clear: () => void
}

export const useSolicitudFiltrosStore = create<SolicitudFiltrosState>((set) => ({
  proyectoFilter: null,
  areaFilter: null,
  mesAprobacion: null,
  pagoFilter: null,
  monedaFilter: null,
  ordenVencimiento: false,
  estadoNombre: null,
  searchQuery: '',
  setProyectoFilter: (v) => set({ proyectoFilter: v }),
  setAreaFilter: (v) => set({ areaFilter: v }),
  setMesAprobacion: (v) => set({ mesAprobacion: v }),
  setPagoFilter: (v) => set({ pagoFilter: v }),
  setMonedaFilter: (v) => set({ monedaFilter: v }),
  setOrdenVencimiento: (v) => set({ ordenVencimiento: v }),
  setEstadoNombre: (v) => set({ estadoNombre: v }),
  setSearchQuery: (v) => set({ searchQuery: v }),
  clear: () => set({ proyectoFilter: null, areaFilter: null, mesAprobacion: null, pagoFilter: null, monedaFilter: null, ordenVencimiento: false, estadoNombre: null, searchQuery: '' }),
}))
