import { AlertCircle } from 'lucide-react';

export const errMsg = (err) => err?.response?.data?.message || err?.message || 'Something went wrong';

export function PageHead({ title, subtitle, children }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      <div className="head-actions">{children}</div>
    </div>
  );
}

export function Empty({ icon: Icon, title, text, children }) {
  return (
    <div className="empty">
      <div className="ico"><Icon size={28} /></div>
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {children && <div style={{ marginTop: 14 }}>{children}</div>}
    </div>
  );
}

export const Loading = () => <div className="loading"><span className="spinner" /></div>;

export const ErrorBox = ({ children }) =>
  children ? <div className="alert error"><AlertCircle size={18} /><span>{children}</span></div> : null;

export const initials = (name = '?') =>
  name.split(' ').filter(Boolean).slice(0, 2).map((s) => s[0]).join('') || '?';

export function Switch({ checked, onChange, title, desc }) {
  return (
    <label className="switch">
      <div className="t"><b>{title}</b>{desc && <small>{desc}</small>}</div>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
    </label>
  );
}
