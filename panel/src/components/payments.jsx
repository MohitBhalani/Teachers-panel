import api from '../services/api';
import { errMsg } from './common';

export const inr = (n) =>
  `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 })}`;

// All dates are shown in India time (IST)
export const fmtDateTime = (d) =>
  d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
export const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }) : '—';

export const ORDER_STATUS = {
  CREATED: { label: 'Pending', cls: 'gray' },
  PAID: { label: 'Paid', cls: 'green' },
  PAID_UNFULFILLED: { label: 'Refund required', cls: 'red' },
  REFUNDED: { label: 'Refunded', cls: 'blue' },
};
export const TX_STATUS = {
  CAPTURED: { label: 'Success', cls: 'green' },
  FAILED: { label: 'Failed', cls: 'red' },
};

export function StatusBadge({ map, value }) {
  const s = map[value] || { label: value, cls: 'gray' };
  return <span className={`badge ${s.cls}`}><i className="dot" />{s.label}</span>;
}

// CSV download with the auth header (blob)
export async function downloadCsv(path, params, filename, toast) {
  try {
    const r = await api.get(path, { params, responseType: 'blob' });
    const url = URL.createObjectURL(r.data);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  } catch (e) {
    // read the error message from the blob body
    let msg = errMsg(e);
    try { msg = JSON.parse(await e.response.data.text()).message || msg; } catch { /* ignore */ }
    toast(msg, 'error');
  }
}

export function KV({ label, children }) {
  return (
    <div className="kv">
      <span>{label}</span>
      <b>{children ?? '—'}</b>
    </div>
  );
}
