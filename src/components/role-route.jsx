import { useEffect, useRef } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from 'src/contexts/auth-context';
import { useNotify } from './notify';
import { AuthLoading } from './auth-loading';

/**
 * Protege una ruta que requiere rol de administrador
 * (por ejemplo /listadoSFV).
 *
 * Mientras carga la sesión o el rol muestra carga; si no es admin,
 * regresa al dashboard. Se usa POR DENTRO de PrivateRoute.
 */
export const RoleRoute = ({ children }) => {
  const { isAuthenticated, isAdmin, isLoading, isRoleLoading, role } = useAuth();
  const notify = useNotify();

  // Hooks SIEMPRE al inicio (nunca despues de un return condicional)
  const avisoEnviado = useRef(false);
  useEffect(() => {
    if (!isLoading && isAuthenticated && !isAdmin && !avisoEnviado.current) {
      avisoEnviado.current = true;
      notify('Esta seccion es solo para administradores.', 'warning');
    }
  }, [isLoading, isAuthenticated, isAdmin, notify]);

  // Solo espera la PRIMERA carga del rol: si el rol ya se conoce, no se
  // interrumpe la pagina aunque se revalide la sesion (evita desmontar y
  // perder los datos en pantalla, p. ej. durante una consulta larga).
  if (isLoading || (isRoleLoading && !role)) {
    return <AuthLoading message="Verificando permisos..." />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  // Regresa al dashboard con aviso previo (evita la redireccion "silenciosa")
  if (!isAdmin) {
    return <Navigate to="/" replace />;
  }

  return children;
};
