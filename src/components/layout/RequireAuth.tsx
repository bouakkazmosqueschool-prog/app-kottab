import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';
import { CLOCK_PATH } from '../../lib/teacherClock';

export function RequireAuth() {
  const session = useAuthStore((s) => s.session);
  const kioskSession = useAuthStore((s) => s.kioskSession);
  const location = useLocation();
  if (kioskSession) return <Navigate to={CLOCK_PATH} replace />;
  if (!session) {
    return <Navigate to="/login" state={{ returnTo: location.pathname }} replace />;
  }
  return <Outlet />;
}
