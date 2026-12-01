import { lazy, Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { Layout as DashboardLayout } from './layouts/dashboard/layout';
import { PrivateRoute } from './components/private-route';
import { RoleRoute } from './components/role-route';
import { LoadingScreen } from './components/loading-screen';

// Carga diferida: cada pagina genera su propio chunk en vez de un bundle unico
const LoginPage = lazy(() => import('./pages/login'));
const SignupPage = lazy(() => import('./pages/signup'));
const GraficasPage = lazy(() => import('./pages/graficas'));
const ResumenPage = lazy(() => import('./pages/resumen'));
const TablaPage = lazy(() => import('./pages/tabla'));
const SettingsPage = lazy(() => import('./pages/settings'));
const DatabaseIUSASOLPage = lazy(() => import('./pages/databaseiusasol'));
const ThemePage = lazy(() => import('./pages/theme'));
const MedidoresPage = lazy(() => import('./pages/medidores'));
const PorteoPage = lazy(() => import('./pages/porteo'));
const CincoMinutalPage = lazy(() => import('./pages/cincominutal'));
const ContratosPage = lazy(() => import('./pages/contratos'));
const ReportesPage = lazy(() => import('./pages/reportes'));
const ListadoSFVPage = lazy(() => import('./pages/listadoSFV'));
const FacturacionPage = lazy(() => import('./pages/facturacion'));
const IconsPage = lazy(() => import('./pages/icons'));
const NotFoundPage = lazy(() => import('./pages/404'));

// Fallback mientras el chunk de la ruta se descarga
const PageFallback = () => <LoadingScreen />;

const lazyPage = (Component) => (
  <Suspense fallback={<PageFallback />}>
    <Component />
  </Suspense>
);

export const routes = [
  {
    path: '/login',
    element: lazyPage(LoginPage)
  },
  {
    path: '/signup',
    element: lazyPage(SignupPage)
  },
  {
    element: (
      <PrivateRoute>
        <DashboardLayout>
          <Outlet />
        </DashboardLayout>
      </PrivateRoute>
    ),
    children: [
      {
        index: true,
        element: lazyPage(GraficasPage)
      },
      {
        path: 'resumen',
        element: lazyPage(ResumenPage)
      },
      {
        path: 'tabla21m',
        element: lazyPage(TablaPage)
      },
      {
        path: 'settings',
        element: lazyPage(SettingsPage)
      },
      {
        path: 'databaseiusasol',
        element: lazyPage(DatabaseIUSASOLPage)
      },
      {
        path: 'theme',
        element: lazyPage(ThemePage)
      },
      {
        path: 'cincominutal',
        element: lazyPage(CincoMinutalPage)
      },
      {
        path: 'porteo',
        element: lazyPage(PorteoPage)
      },
      {
        path: 'reportes',
        element: lazyPage(ReportesPage)
      },
      {
        // Solo administradores: la pagina y su archivo datos/listadoSFV.xlsx
        path: 'listadoSFV',
        element: (
          <RoleRoute>
            <Suspense fallback={<PageFallback />}>
              <ListadoSFVPage />
            </Suspense>
          </RoleRoute>
        )
      },
      {
        path: 'contratos',
        element: lazyPage(ContratosPage)
      },
      {
        path: 'medidores',
        element: lazyPage(MedidoresPage)
      },
      {
        // Alias sin acento: la URL original se conserva por compatibilidad
        path: 'facturacion',
        element: lazyPage(FacturacionPage)
      },
      {
        path: 'Facturación',
        element: lazyPage(FacturacionPage)
      },
      {
        path: 'icons',
        element: lazyPage(IconsPage)
      }
    ]
  },
  {
    path: '404',
    element: lazyPage(NotFoundPage)
  },
  {
    path: '*',
    element: lazyPage(NotFoundPage)
  }
];