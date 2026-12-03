import { useCallback, useEffect, useState } from 'react';
import { Search, Download, CreditCard, Wallet, CheckCircle2, XCircle, CalendarDays, X } from 'lucide-react';
import api from '../services/api';
import Modal from '../components/Modal';
import { useToast } from '../components/UIProvider';
import { PageHead, Empty, Loading, ErrorBox, errMsg } from '../components/common';
import { inr, fmtDateTime, TX_STATUS, StatusBadge, downloadCsv, KV } from '../components/payments';

const limit = 10;
const METHODS = ['upi', 'card', 'netbanking', 'wallet', 'emi', 'mock'];

export default function Transactions() {
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [method, setMethod] = useState('');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], total: 0 });
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const filters = useCallback(() => {
    const f = {};
    if (status) f.status = status;
    if (method) f.method = method;
    if (debounced) f.search = debounced;
    if (from) f.from = from;
    if (to) f.to = to;
    return f;
  }, [status, method, debounced, from, to]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.get('/panel/transactions', { params: { ...filters(), page, limit } });
      setData(r.data.data);
      setError('');
    } catch (e) { setError(errMsg(e)); } finally { setLoading(false); }
  }, [filters, page]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.get('/panel/payments/summary').then((r) => setSummary(r.data.data)).catch(() => {}); }, []);

  const openDetail = async (t) => {
    setDetail(t);
    setDetailLoading(true);
    try {
      const r = await api.get(`/panel/transactions/${t._id}`);
      setDetail(r.data.data);
    } catch (e) { toast(errMsg(e), 'error'); setDetail(null); } finally { setDetailLoading(false); }
  };

  const clear = () => { setStatus(''); setMethod(''); setSearch(''); setDebounced(''); setFrom(''); setTo(''); setPage(1); };
  const pages = Math.max(1, Math.ceil(data.total / limit));
  const hasFilter = !!(status || method || debounced || from || to);

  return (
    <div>
      <PageHead title="Transactions" subtitle="Razorpay payments (successful and failed), including customer data.">
        <button className="btn" onClick={() => downloadCsv('/panel/transactions/export', filters(), 'transactions.csv', toast)}><Download size={16} />Export CSV</button>
      </PageHead>

      {summary && (
        <div className="stats">
          <div className="card stat"><div className="ico c3"><Wallet size={22} /></div><div><b>{inr(summary.collected)}</b><span>Total collected</span></div></div>
          <div className="card stat"><div className="ico c1"><CalendarDays size={22} /></div><div><b>{inr(summary.today)}</b><span>Today</span></div></div>
          <div className="card stat"><div className="ico c2"><CheckCircle2 size={22} /></div><div><b>{summary.successfulPayments}</b><span>Successful</span></div></div>
          <div className="card stat"><div className="ico c5"><XCircle size={22} /></div><div><b>{summary.failedPayments}</b><span>Failed</span></div></div>
        </div>
      )}

      <ErrorBox>{error}</ErrorBox>

      <div className="card">
        <div className="toolbar">
          <div className="input-icon">
            <Search size={17} />
            <input className="input" placeholder="Search payment id, email, contact, name, mobile" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select className="select" style={{ width: 140 }} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All status</option>
            {Object.entries(TX_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          <select className="select" style={{ width: 140 }} value={method} onChange={(e) => { setMethod(e.target.value); setPage(1); }}>
            <option value="">All methods</option>
            {METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <label className="date-f">From <input className="input" type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></label>
          <label className="date-f">To <input className="input" type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPage(1); }} /></label>
          {hasFilter && <button className="btn" onClick={clear}><X size={15} />Clear</button>}
          <span className="muted" style={{ marginLeft: 'auto' }}>{data.total} transaction{data.total === 1 ? '' : 's'}</span>
        </div>

        {loading ? <Loading /> : !data.items.length ? (
          <Empty icon={CreditCard} title="No transactions found" text={hasFilter ? 'Try changing the filters.' : 'Payments will appear here once they are made.'} />
        ) : (
          <div className="table-wrap">
            <table className="table clickable">
              <thead><tr><th>Payment</th><th>User</th><th>Razorpay customer</th><th>Amount</th><th>Status</th><th>Date</th></tr></thead>
              <tbody>
                {data.items.map((t) => (
                  <tr key={t._id} onClick={() => openDetail(t)}>
                    <td><span className="mono">{t.gatewayPaymentId}</span><div className="path">{t.method ? <span className="badge purple">{t.method}</span> : null} {t.source}</div></td>
                    <td><b>{t.user?.name || '—'}</b><div className="path">+91 {t.user?.mobile}</div></td>
                    <td>{t.email || <span className="muted">—</span>}<div className="path">{t.contact}</div></td>
                    <td><b>{inr(t.amount)}</b></td>
                    <td><StatusBadge map={TX_STATUS} value={t.status} />{t.errorCode && <div className="path">{t.errorCode}</div>}</td>
                    <td className="muted">{fmtDateTime(t.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data.total > limit && (
          <div className="pager">
            <span>Page {page} of {pages}</span>
            <div className="btns">
              <button className="btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
              <button className="btn" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          </div>
        )}
      </div>

      {detail && (
        <Modal wide title="Transaction details" onClose={() => setDetail(null)} footer={<button className="btn primary" onClick={() => setDetail(null)}>Close</button>}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 14, flexWrap: 'wrap' }}>
            <StatusBadge map={TX_STATUS} value={detail.status} />
            <b style={{ fontSize: 18 }}>{inr(detail.amount)}</b>
            <span className="muted mono">{detail.gatewayPaymentId}</span>
          </div>
          {detail.errorCode && <div className="alert error"><XCircle size={18} /><span>{detail.errorCode} — {detail.errorDescription}</span></div>}
          <div className="kv-grid">
            <KV label="User">{detail.user?.name}</KV>
            <KV label="Mobile">+91 {detail.user?.mobile}</KV>
            <KV label="Email (Razorpay)">{detail.email}</KV>
            <KV label="Contact (Razorpay)">{detail.contact}</KV>
            <KV label="Method">{detail.method}</KV>
            <KV label="Source">{detail.source}</KV>
            <KV label="Razorpay order"><span className="mono">{detail.gatewayOrderId}</span></KV>
            <KV label="Gateway">{detail.gateway}</KV>
            <KV label="Child">{detail.order?.child || '—'}</KV>
            <KV label="Subject">{[detail.order?.subject, detail.order?.standard, detail.order?.medium].filter(Boolean).join(' · ')}</KV>
            <KV label="Date">{fmtDateTime(detail.createdAt)}</KV>
          </div>
          <div className="section-label" style={{ marginTop: 18 }}>Raw Razorpay payload</div>
          {detailLoading ? <Loading /> : <pre className="json">{JSON.stringify(detail.raw ?? {}, null, 2)}</pre>}
        </Modal>
      )}
    </div>
  );
}
