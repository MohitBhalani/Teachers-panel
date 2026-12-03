import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import api from '../services/api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(!!localStorage.getItem('token'));

  useEffect(() => {
    if (!localStorage.getItem('token')) return;
    api
      .get('/panel/auth/me')
      .then((r) => setUser(r.data.data))
      .catch(() => localStorage.removeItem('token'))
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (email, password) => {
    const r = await api.post('/panel/auth/login', { email, password });
    localStorage.setItem('token', r.data.data.token);
    setUser(r.data.data.user);
  }, []);

  // Reload the latest user data (admin may have changed permissions)
  const refreshUser = useCallback(async () => {
    try {
      const r = await api.get('/panel/auth/me');
      setUser(r.data.data);
    } catch { /* the 401 interceptor handles this */ }
  }, []);

  // Permission check (Super Admin can do everything). Fully role-based in module M13.
  const can = useCallback(
    (perm) => !!user && (user.role === 'SUPER_ADMIN' || (Array.isArray(user.permissions) && user.permissions.includes(perm))),
    [user],
  );

  const logout = useCallback(() => {
    localStorage.removeItem('token');
    setUser(null);
  }, []);

  return <AuthContext.Provider value={{ user, loading, login, logout, refreshUser, can }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
