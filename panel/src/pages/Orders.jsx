import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../store/AuthContext';
import { Search, Download, ReceiptText, Wallet, CalendarDays, AlertTriangle, TrendingUp, X, RotateCcw } from 'lucide-react';
import api from '../services/api';
import Modal from '../components/Modal';
import { useToast, useConfirm } from '../components/UIProvider';
import { PageHead, Empty, Loading, ErrorBox, errMsg, initials } from '../components/common';
import { inr, fmtDateTime, fmtDate, ORDER_STATUS, TX_STATUS, StatusBadge, downloadCsv, KV } from '../components/payments';

const limit = 10;

export default function Orders() {
  const toast = useToast();
  const confirm = useConfirm();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState(params.get('status') || '');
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
  const [refundNote, setRefundNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const filters = useCallback(() => {
    const f = {};
    if (status) f.status = status;
    if (debounced) f.search = debounced;
    if (from) f.from = from;
    if (to) f.to = to;
    return f;
  }, [status, debounced, from, to]);

  const loadSummary = useCallback(() => {
    api.get('/panel/payments/summary').then((r) => setSummary(r.data.data)).catch(() => {});
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.get('/panel/orders', { params: { ...filters(), page, limit } });
      setData(r.data.data);
      setError('');
    } catch (e) { setError(errMsg(e)); } finally { setLoading(false); }
  }, [filters, page]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadSummary(); }, [loadSummary]);

  const changeStatus = (v) => {
    setStatus(v); setPage(1);
    setParams(v ? { status: v } : {}, { replace: true });
  };
  const clearFilters = () => { setSearch(''); setDebounced(''); setFrom(''); setTo(''); changeStatus(''); };

  const openDetail = async (o) => {
    setDetail({ ...o, transactions: [] });
    setDetailLoading(true);
    setRefundNote('');
    try {
      const r = await api.get(`/panel/orders/${o._id}`);
      setDetail(r.data.data);
    } catch (e) { toast(errMsg(e), 'error'); setDetail(null); } finally { setDetailLoading(false); }
  };

  const markRefunded = async () => {
    const ok = await confirm({
      title: 'Mark as refunded?',
      message: 'This is for record keeping only - this panel does not send any money back. Refund the payment in the Razorpay dashboard first, then mark it here.',
      confirmText: 'Yes, mark refunded',
      danger: false,
    });
    if (!ok) return;
    setBusy(true);
    try {
      await api.patch(`/panel/orders/${detail._id}/mark-refunded`, { note: refundNote.trim() });
      toast('Marked as refunded');
      setDetail(null);
      load(); loadSummary();
    } catch (e) { toast(errMsg(e), 'error'); } finally { setBusy(false); }
  };

  const pages = Math.max(1, Math.ceil(data.total / limit));
  const hasFilter = !!(status || debounced || from || to);

  return (
    <div>
      <PageHead title="Orders" subtitle="Subscription orders and payment status, including Razorpay customer data.">
        <button className="btn" onClick={() => downloadCsv('/panel/orders/export', filters(), 'orders.csv', toast)}><Download size={16} />Export CSV</button>
      </PageHead>

      {summary && (
        <div className="stats">
          <div className="card stat"><div className="ico c3"><Wallet size={22} /></div><div><b>{inr(summary.net)}</b><span>Net collected</span></div></div>
          <div className="card stat"><div className="ico c1"><CalendarDays size={22} /></div><div><b>{inr(summary.thisMonth)}</b><span>This month</span></div></div>
          <div className="card stat"><div className="ico c2"><TrendingUp size={22} /></div><div><b>{summary.orders.paid}</b><span>Active paid orders</span></div></div>
          <button className="card stat stat-btn" onClick={() => changeStatus('PAID_UNFULFILLED')} title="View orders that need a refund">
            <div className="ico c5"><AlertTriangle size={22} /></div>
            <div><b>{summary.orders.refundRequired}</b><span>Refund required{summary.orders.refundRequired ? ` · ${inr(summary.orders.refundRequiredAmount)}` : ''}</span></div>
          </button>
        </div>
      )}

      <ErrorBox>{error}</ErrorBox>

      <div className="card">
        <div className="toolbar">
          <div className="input-icon">
            <Search size={17} />
            <input className="input" placeholder="Search parent, child, mobile, subject, order id" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select className="select" style={{ width: 170 }} value={status} onChange={(e) => changeStatus(e.target.value)}>
            <option value="">All statuses</option>
            {Object.entries(ORDER_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          <label className="date-f">From <input className="input" type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></label>
          <label className="date-f">To <input className="input" type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPage(1); }} /></label>
          {hasFilter && <button className="btn" onClick={clearFilters}><X size={15} />Clear</button>}
          <span className="muted" style={{ marginLeft: 'auto' }}>{data.total} order{data.total === 1 ? '' : 's'}</span>
        </div>

        {loading ? <Loading /> : !data.items.length ? (
          <Empty icon={ReceiptText} title="No orders found" text={hasFilter ? 'Try changing the filters.' : 'Orders will appear here when students buy a subscription.'} />
        ) : (
          <div className="table-wrap">
            <table className="table clickable">
              <thead><tr><th>Parent</th><th>Child</th><th>Subject</th><th>Amount</th><th>Status</th><th>Payment</th><th>Date</th></tr></thead>
              <tbody>
                {data.items.map((o) => (
                  <tr key={o._id} onClick={() => openDetail(o)}>
                    <td>
                      <div className="cell-user">
                        <div className="avatar sm">{initials(o.user?.name)}</div>
                        <div><b>{o.user?.name || '—'}</b><small>+91 {o.user?.mobile}</small></div>
                      </div>
                    </td>
                    <td>{o.child || <span className="muted">—</span>}</td>
                    <td><b>{o.subject}</b><div className="path">{[o.standard, o.medium].filter(Boolean).join(' · ')}</div><div className="path">{o.monthsCharged} month{o.monthsCharged > 1 ? 's' : ''} · till {fmtDate(o.cycleEnd)}</div></td>
                    <td><b>{inr(o.amount)}</b></td>
                    <td><StatusBadge map={ORDER_STATUS} value={o.status} /></td>
                    <td>
                      {o.payment ? (<>
                        <span className="badge purple">{o.payment.method || '—'}</span>
                        <div className="path">{o.payment.email || o.payment.contact || ''}</div>
                      </>) : <span className="muted">—</span>}
                    </td>
                    <td className="muted">{fmtDateTime(o.createdAt)}<div className="path mono">{o.gatewayOrderId}</div></td>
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
        <Modal
          wide
          title="Order details"
          onClose={() => setDetail(null)}
          footer={<button className="btn primary" onClick={() => setDetail(null)}>Close</button>}
        >
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 14, flexWrap: 'wrap' }}>
            <StatusBadge map={ORDER_STATUS} value={detail.status} />
            <span className="muted mono">{detail.gatewayOrderId}</span>
            <span className="badge gray">{detail.gateway}</span>
          </div>

          {detail.status === 'PAID_UNFULFILLED' && (
            <div className="alert error" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div style={{ display: 'flex', gap: 10 }}>
                <AlertTriangle size={18} />
                <span><b>Refund required.</b> {detail.note} Refund it in the Razorpay dashboard, then mark it below.</span>
              </div>
              {can('orders.refund') && <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
                <input className="input" placeholder="Refund note (e.g. Razorpay refund id)" maxLength={300} value={refundNote} onChange={(e) => setRefundNote(e.target.value)} />
                <button className="btn primary nowrap" disabled={busy} onClick={markRefunded}><RotateCcw size={15} />Mark refunded</button>
              </div>}
            </div>
          )}
          {detail.status === 'REFUNDED' && (
            <div className="alert info"><RotateCcw size={18} /><span>Refunded on {fmtDateTime(detail.refundedAt)}{detail.refundNote ? ` — ${detail.refundNote}` : ''}</span></div>
          )}

          <div className="kv-grid">
            <KV label="User">{detail.user?.name} ({detail.user?.role === 'PARENT' ? 'Parent' : 'Child'})</KV>
            <KV label="Mobile">+91 {detail.user?.mobile}</KV>
            <KV label="Child">{detail.child || '—'}</KV>
            <KV label="Subject">{detail.subject}</KV>
            <KV label="Standard">{detail.standard || '—'}</KV>
            <KV label="Medium">{detail.medium || '—'}</KV>
            <KV label="Board">{detail.board || '—'}</KV>
            <KV label="Yearly price">{inr(detail.yearlyPrice)}</KV>
            <KV label="Months charged">{detail.monthsCharged} of 12</KV>
            <KV label="Amount">{inr(detail.amount)}</KV>
            <KV label="Created">{fmtDateTime(detail.createdAt)}</KV>
            <KV label="Paid at">{fmtDateTime(detail.paidAt)}</KV>
            <KV label="Valid till">{fmtDate(detail.cycleEnd)}</KV>
            <KV label="Receipt"><span className="mono">{detail.receipt}</span></KV>
          </div>

          <div className="section-label" style={{ marginTop: 18 }}>Payments (Razorpay)</div>
          {detailLoading ? <Loading /> : !detail.transactions?.length ? (
            <p className="muted">No payment attempts yet.</p>
          ) : detail.transactions.map((t) => (
            <div className="pay-card" key={t._id}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <StatusBadge map={TX_STATUS} value={t.status} />
                <b>{inr(t.amount)}</b>
                <span className="muted mono">{t.gatewayPaymentId}</span>
                <span className="muted" style={{ marginLeft: 'auto' }}>{fmtDateTime(t.createdAt)}</span>
              </div>
              <div className="kv-grid" style={{ marginTop: 10 }}>
                <KV label="Method">{t.method}</KV>
                <KV label="Email">{t.email}</KV>
                <KV label="Contact">{t.contact}</KV>
                <KV label="Source">{t.source}</KV>
                {t.errorCode && <KV label="Error">{t.errorCode} — {t.errorDescription}</KV>}
              </div>
            </div>
          ))}

          {!detailLoading && (
            <>
              <div className="section-label" style={{ marginTop: 18 }}>Subscription</div>
              {detail.subscription ? (
                <p>
                  <span className={`badge ${detail.subscription.status === 'ACTIVE' ? 'green' : 'gray'}`}>{detail.subscription.status}</span>
                  <span className="muted" style={{ marginLeft: 10 }}>{fmtDate(detail.subscription.startsAt)} → {fmtDate(detail.subscription.endsAt)}</span>
                </p>
              ) : <p className="muted">The subscription was not activated.</p>}
            </>
          )}
        </Modal>
      )}
    </div>
  );
}
