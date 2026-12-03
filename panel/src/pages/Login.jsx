import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Mail, Lock, Eye, EyeOff, GraduationCap, BookOpenCheck, ShieldCheck, FileSpreadsheet } from 'lucide-react';
import { useAuth } from '../store/AuthContext';
import { ErrorBox, errMsg } from '../components/common';

export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ email: '', password: '' });
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await login(form.email.trim(), form.password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <section className="login-hero">
        <div className="orb" style={{ width: 320, height: 320, right: -90, top: 80 }} />
        <div className="orb" style={{ width: 180, height: 180, left: 40, bottom: -60 }} />
        <div className="brand" style={{ padding: 0 }}>
          <div className="logo"><GraduationCap size={22} /></div>
          <div><b>Teachers</b><small>Admin Panel</small></div>
        </div>
        <div style={{ position: 'relative' }}>
          <h2>Manage questions, teachers & subjects in one place.</h2>
          <p>Build your question bank chapter by chapter and keep every teacher and student app in sync.</p>
          <div className="feat">
            <div><span className="i"><BookOpenCheck size={18} /></span>MCQ, Fill in the blanks & True/False</div>
            <div><span className="i"><FileSpreadsheet size={18} /></span>Bulk import with Excel</div>
            <div><span className="i"><ShieldCheck size={18} /></span>Role & permission based access</div>
          </div>
        </div>
        <small style={{ color: '#6f76b8', position: 'relative' }}>© Teachers Panel</small>
      </section>

      <section className="login-form-wrap">
        <form className="login-form" onSubmit={submit}>
          <h1>Welcome back 👋</h1>
          <p className="sub">Sign in with your email and password.</p>
          <ErrorBox>{error}</ErrorBox>

          <div className="field">
            <label>Email</label>
            <div className="input-icon">
              <Mail size={17} />
              <input className="input" type="email" required autoFocus placeholder="you@example.com"
                value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
          </div>
          <div className="field">
            <label>Password</label>
            <div className="input-icon">
              <Lock size={17} />
              <input className="input" type={show ? 'text' : 'password'} required placeholder="Enter your password"
                value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              <button type="button" className="eye" onClick={() => setShow(!show)} aria-label="Show password">
                {show ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>
          <button className="btn primary block lg" disabled={busy}>
            {busy ? <><span className="spinner" style={{ width: 16, height: 16, borderColor: 'rgba(255,255,255,.4)', borderTopColor: '#fff' }} /> Signing in...</> : 'Sign in'}
          </button>
        </form>
      </section>
    </div>
  );
}
