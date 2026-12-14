import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { supabase } from './api/supabase';
import { useAuthStore } from './store/authStore';

// Components
import { ProtectedRoute } from './components/layout/ProtectedRoute';

// Pages
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { MainLayout } from './components/layout/MainLayout';
import ProyectosPage from './pages/ProyectosPage';
import SolicitudesPage from './pages/SolicitudesPage';
import SolicitudNuevaPage from './pages/SolicitudNuevaPage';
import SolicitudDetallePage from './pages/SolicitudDetallePage';
import ProveedoresPage from './pages/ProveedoresPage';
import ARendirPage from './pages/ARendirPage';
import ARendirNuevaPage from './pages/ARendirNuevaPage';
import ARendirDetallePage from './pages/ARendirDetallePage';
import ReembolsoPage from './pages/ReembolsoPage';
import ReembolsoNuevaPage from './pages/ReembolsoNuevaPage';
import ReembolsoDetallePage from './pages/ReembolsoDetallePage'
import ReportesPage from './pages/ReportesPage';
import PlanContableGastoPage from './pages/PlanContableGastoPage';
import DevolucionPage from './pages/DevolucionPage';
import DevolucionNuevaPage from './pages/DevolucionNuevaPage';
import DevolucionDetallePage from './pages/DevolucionDetallePage';
import AreasConsumoPage from './pages/AreasConsumoPage';
import FinanzasEgresosPage from './pages/FinanzasEgresosPage';
import CajaChicaPage from './pages/CajaChicaPage';
import CajaChicaNuevaPage from './pages/CajaChicaNuevaPage';
import CajaChicaDetallePage from './pages/CajaChicaDetallePage';
import UsuariosPage from './pages/UsuariosPage';
import ConciliacionBancariaPage from './pages/ConciliacionBancariaPage';
import IngresoPage from './pages/IngresoPage';
import StatusProyectoPage from './pages/StatusProyectoPage';
import LeadsPage from './pages/LeadsPage';
import MarketingPage from './pages/MarketingPage';
import DashboardSondaPage from './pages/DashboardSondaPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import ResetPasswordPage from './pages/ResetPasswordPage';

// Capturado ANTES de que el cliente de Supabase consuma el hash de la URL:
// si el enlace del correo (invitación o recuperación) aterriza en cualquier ruta,
// redirigimos a /reset-password aunque Supabase haya usado la Site URL raíz como fallback.
const isAuthEmailLink = /type=(recovery|invite)/.test(window.location.hash);

function App() {
  const setSession = useAuthStore((state) => state.setSession);
  const isLoading = useAuthStore((state) => state.isLoading);

  useEffect(() => {
    // 1. Definimos una función asíncrona para inicializar
    const initializeAuth = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      setSession(session);
    };

    initializeAuth();

    // 2. Escuchar cambios de auth (Login, Logout, Token Refresh)
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      console.log("Cambio de Auth detectado:", event);
      setSession(session);
    });

    return () => subscription.unsubscribe();
  }, [setSession]);

  // Mientras está verificando si hay un token en el navegador, no mostramos nada
  // Esto evita que el ProtectedRoute crea que no hay usuario y te mande al login
  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-50">
        <div className="text-blue-600 font-semibold animate-pulse">
          Verificando sesión...
        </div>
      </div>
    );
  }

  return (
    <BrowserRouter>
      <Toaster position="top-right" toastOptions={{ duration: 4000 }} />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />

        <Route element={<ProtectedRoute />}>
          {/* El MainLayout contiene el Sidebar y el Outlet para las páginas */}
          <Route element={<MainLayout />}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/solicitudes" element={<SolicitudesPage />} />
            <Route path="/solicitudes/nueva" element={<SolicitudNuevaPage />} />
            <Route path="/solicitudes/:id" element={<SolicitudDetallePage />} />
            <Route path="/proveedores" element={<ProveedoresPage />} />
            <Route path="/proyectos" element={<ProyectosPage/>} />
            <Route path="/arendir"           element={<ARendirPage />} />
            <Route path="/arendir/nueva"   element={<ARendirNuevaPage />} />
            <Route path="/arendir/:id"     element={<ARendirDetallePage />} />
            <Route path="/reembolso"       element={<ReembolsoPage />} />
            <Route path="/reembolso/nueva" element={<ReembolsoNuevaPage />} />
            <Route path="/reembolso/:id"   element={<ReembolsoDetallePage />} />
            <Route path="/reportes"        element={<ReportesPage />} />
            <Route path="/conciliacion"    element={<ConciliacionBancariaPage />} />
            <Route path="/ingreso"         element={<IngresoPage />} />
            <Route path="/status-proyecto" element={<StatusProyectoPage />} />
            <Route path="/leads"           element={<LeadsPage />} />
            <Route path="/marketing"       element={<MarketingPage />} />
            <Route path="/dashboard-sonda" element={<DashboardSondaPage />} />
            <Route path="/plan-contable"   element={<PlanContableGastoPage />} />
            <Route path="/areas"           element={<AreasConsumoPage />} />
            <Route path="/finanzas"        element={<FinanzasEgresosPage />} />
            <Route path="/devolucion"        element={<DevolucionPage />} />
            <Route path="/devolucion/nueva"  element={<DevolucionNuevaPage />} />
            <Route path="/devolucion/:id"    element={<DevolucionDetallePage />} />
            <Route path="/caja-chica"       element={<CajaChicaPage />} />
            <Route path="/caja-chica/nueva" element={<CajaChicaNuevaPage />} />
            <Route path="/caja-chica/:id"   element={<CajaChicaDetallePage />} />
            <Route path="/usuarios"        element={<UsuariosPage />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to={isAuthEmailLink ? '/reset-password' : '/dashboard'} replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;