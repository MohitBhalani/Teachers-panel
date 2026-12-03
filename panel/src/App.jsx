import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './store/AuthContext';
import { UIProvider } from './components/UIProvider';
import ProtectedRoute from './routes/ProtectedRoute';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Teachers from './pages/Teachers';
import Selection from './pages/Selection';
import Questions from './pages/Questions';
import Plans from './pages/Plans';
import Roles from './pages/Roles';
import Orders from './pages/Orders';
import Transactions from './pages/Transactions';

export default function App() {
  return (
    <BrowserRouter>
      <UIProvider>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<ProtectedRoute><Layout /></ProtectedRoute>}>
              <Route path="/" element={<Dashboard />} />
              <Route path="/teachers" element={<ProtectedRoute roles={['SUPER_ADMIN']}><Teachers /></ProtectedRoute>} />
              <Route path="/roles" element={<ProtectedRoute roles={['SUPER_ADMIN']}><Roles /></ProtectedRoute>} />
              <Route path="/selection" element={<ProtectedRoute perm="selection.view"><Selection /></ProtectedRoute>} />
              <Route path="/questions" element={<Questions />} />
              <Route path="/orders" element={<ProtectedRoute perm="orders.view"><Orders /></ProtectedRoute>} />
              <Route path="/transactions" element={<ProtectedRoute perm="transactions.view"><Transactions /></ProtectedRoute>} />
              <Route path="/plans" element={<ProtectedRoute perm="plans.view"><Plans /></ProtectedRoute>} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthProvider>
      </UIProvider>
    </BrowserRouter>
  );
}
