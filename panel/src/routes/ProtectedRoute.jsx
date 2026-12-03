import { Navigate } from 'react-router-dom';
import { useAuth } from '../store/AuthContext';
import { Loading } from '../components/common';

/**
 * roles: ['SUPER_ADMIN'] = Super Admin only.
 * perm : a permission key or a list - the user needs ANY of them (Super Admin always passes).
 */
export default function ProtectedRoute({ children, roles, perm }) {
  const { user, loading, can } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  if (perm && ![].concat(perm).some((p) => can(p))) return <Navigate to="/" replace />;
  return children;
}
