import { useState, useCallback, useEffect } from 'react'
import toast from 'react-hot-toast'
import { getSolicitudes, createSolicitud, updateSolicitud, deleteSolicitud } from '../services/solicitudService'
import type { Solicitud, SolicitudInsert, SolicitudUpdate, SolicitudFiltros, SolicitudPaginado } from '../types/solicitud'
import { useAuthStore } from '../../../store/authStore'

const DEFAULT_PAGE_SIZE = 10

export function useSolicitudes(filtrosIniciales: SolicitudFiltros = {}) {
  const { userRole, user } = useAuthStore()

  const [result, setResult] = useState<SolicitudPaginado>({
    data: [], total: 0, page: 1, pageSize: DEFAULT_PAGE_SIZE, totalPages: 0,
  })
  const [filtros, setFiltros] = useState<SolicitudFiltros>({
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
    role:   userRole,
    userId: user?.id ?? null,
    ...filtrosIniciales,
  })
  const [loading, setLoading] = useState(false)

  // Sync role/userId when auth store changes
  useEffect(() => {
    setFiltros(f => ({ ...f, role: userRole, userId: user?.id ?? null }))
  }, [userRole, user?.id])

  const fetchData = useCallback(async (f: SolicitudFiltros) => {
    setLoading(true)
    try {
      const res = await getSolicitudes(f)
      setResult(res)
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Error al cargar solicitudes.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { fetchData(filtros) }, [filtros, fetchData])

  const refresh = () => fetchData(filtros)
  const setPage = (page: number) => setFiltros((f) => ({ ...f, page }))
  const setSearch = (search: string) => setFiltros((f) => ({ ...f, search, page: 1 }))
  const setProyectoFilter = (proyecto_id: number | null) =>
    setFiltros((f) => ({ ...f, proyecto_id: proyecto_id ?? undefined, page: 1 }))
  const setMesAprobacion = (mes: number | null) =>
    setFiltros((f) => ({ ...f, mes_aprobacion: mes ?? undefined, page: 1 }))
  const setPagoFilter = (pago: 'pendiente' | 'pagado' | 'retencion' | null) =>
    setFiltros((f) => ({ ...f, pagoFilter: pago ?? undefined, page: 1 }))
  const setMonedaFilter = (moneda: 'PEN' | 'USD' | null) =>
    setFiltros((f) => ({ ...f, monedaFilter: moneda ?? undefined, page: 1 }))
  const setAreaFilter = (areaId: number | null) =>
    setFiltros((f) => ({ ...f, areaId: areaId ?? undefined, page: 1 }))
  const setEstadoNombre = (estadoNombre: string | null) =>
    setFiltros((f) => ({ ...f, estadoNombre: estadoNombre ?? undefined, page: 1 }))
  const setOrdenVencimiento = (activo: boolean) =>
    setFiltros((f) => ({ ...f, ordenVencimiento: activo || undefined, page: 1 }))

  const create = async (payload: SolicitudInsert): Promise<Solicitud | null> => {
    try {
      const nuevo = await createSolicitud(payload)
      toast.success('Solicitud creada.')
      refresh()
      return nuevo
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Error al crear solicitud.')
      return null
    }
  }

  const update = async (id: number, payload: SolicitudUpdate): Promise<Solicitud | null> => {
    try {
      const actualizado = await updateSolicitud(id, payload)
      toast.success('Solicitud actualizada.')
      refresh()
      return actualizado
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Error al actualizar.')
      return null
    }
  }

  const remove = async (id: number): Promise<boolean> => {
    try {
      await deleteSolicitud(id)
      toast.success('Solicitud eliminada.')
      refresh()
      return true
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Error al eliminar.')
      return false
    }
  }

  return { ...result, loading, filtros, setPage, setSearch, setProyectoFilter, setMesAprobacion, setPagoFilter, setMonedaFilter, setAreaFilter, setOrdenVencimiento, setEstadoNombre, refresh, create, update, remove }
}