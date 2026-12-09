import { useCallback, useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, Power, BadgeIndianRupee, CalendarClock, Info, Layers, X } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../store/AuthContext';
import Modal from '../components/Modal';
import CascadeSelect from '../components/CascadeSelect';
import { useToast, useConfirm } from '../components/UIProvider';
import { PageHead, Empty, Loading, ErrorBox, errMsg, Switch } from '../components/common';

const inr = (n) => `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const emptyForm = { description: '', yearlyPrice: '', isActive: true };
const emptySel = { board: '', standard: '', medium: '', subject: '' };
const limit = 20;

export default function Plans() {
  const toast = useToast();
  const confirm = useConfirm();
  const { can } = useAuth();
  const canManage = can('plans.manage');

  const [sel, setSel] = useState(emptySel); // list filters
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [modal, setModal] = useState(null); // { mode: 'create' | 'edit' | 'bulk', plan? }
  const [form, setForm] = useState(emptyForm);
  const [formSel, setFormSel] = useState(emptySel);
  const [overwrite, setOverwrite] = useState(false);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [schedule, setSchedule] = useState(null); // { plan, rows }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page, limit };
      ['board', 'standard', 'medium', 'subject'].forEach((k) => { if (sel[k]) params[k] = sel[k]; });
      if (status) params.isActive = status === 'active';
      const r = await api.get('/panel/plans', { params });
      setData(r.data.data);
      setError('');
    } catch (e) { setError(errMsg(e)); } finally { setLoading(false); }
  }, [sel, status, page]);
  useEffect(() => { load(); }, [load]);

  const changeSel = (next) => { setSel(next); setPage(1); };
  const hasFilter = !!(sel.standard || sel.medium || sel.subject || status);
  const clearFilters = () => { setSel({ ...emptySel, board: sel.board }); setStatus(''); setPage(1); };

  const openCreate = () => { setForm(emptyForm); setFormSel({ ...emptySel, board: sel.board }); setFormError(''); setModal({ mode: 'create' }); };
  const openBulk = () => { setForm({ ...emptyForm }); setFormSel({ ...emptySel, board: sel.board }); setOverwrite(false); setFormError(''); setModal({ mode: 'bulk' }); };
  const openEdit = (p) => {
    setForm({ description: p.description || '', yearlyPrice: String(p.yearlyPrice), isActive: p.isActive });
    setFormError('');
    setModal({ mode: 'edit', plan: p });
  };

  const priceOf = () => {
    const price = Number(form.yearlyPrice);
    if (!Number.isFinite(price) || price < 1) { setFormError('Yearly price must be at least ₹1'); return null; }
    return Math.round(price * 100) / 100;
  };

  const save = async (e) => {
    e.preventDefault();
    setFormError('');
    const yearlyPrice = priceOf();
    if (yearlyPrice === null) return;
    setBusy(true);
    try {
      if (modal.mode === 'create') {
        await api.post('/panel/plans', { subject: formSel.subject, yearlyPrice, description: form.description.trim(), isActive: form.isActive });
        toast('Plan created');
      } else if (modal.mode === 'edit') {
        await api.put(`/panel/plans/${modal.plan._id}`, { yearlyPrice, description: form.description.trim(), isActive: form.isActive });
        toast('Plan updated');
      } else {
        const r = await api.post('/panel/plans/bulk', { board: formSel.board, standard: formSel.standard, ...(formSel.medium ? { medium: formSel.medium } : {}), yearlyPrice, overwrite });
        toast(r.data.message);
      }
      setModal(null);
      load();
    } catch (err) { setFormError(errMsg(err)); } finally { setBusy(false); }
  };

  const toggle = async (p) => {
    try { await api.put(`/panel/plans/${p._id}`, { isActive: !p.isActive }); toast(p.isActive ? 'Plan deactivated' : 'Plan activated'); load(); } catch (err) { toast(errMsg(err), 'error'); }
  };

  const remove = async (p) => {
    const ok = await confirm({ title: `Delete the plan of "${p.subject?.name || 'this subject'}"?`, message: 'A plan that has orders cannot be deleted (deactivate it instead).', confirmText: 'Delete' });
    if (!ok) return;
    try { await api.delete(`/panel/plans/${p._id}`); toast('Plan deleted'); load(); } catch (err) { toast(errMsg(err), 'error'); }
  };

  const showSchedule = async (p) => {
    try {
      const r = await api.get(`/panel/plans/${p._id}`);
      setSchedule({ plan: p, rows: r.data.data.schedule });
    } catch (err) { toast(errMsg(err), 'error'); }
  };

  const pages = Math.max(1, Math.ceil(data.total / limit));
  const title = modal?.mode === 'create' ? 'Add plan' : modal?.mode === 'edit' ? 'Edit plan' : 'Set one price for a standard';

  return (
    <div>
      <PageHead title="Subscription plans" subtitle="Each subject has its own yearly price. A parent buys a subject for one child; the price is pro-rata by the month of purchase.">
        {canManage && <>
          <button className="btn" onClick={openBulk}><Layers size={16} />Price for a standard</button>
          <button className="btn primary" onClick={openCreate}><Plus size={17} />Add plan</button>
        </>}
      </PageHead>

      <div className="alert info">
        <Info size={18} />
        <span>
          <b>Rule:</b> All subscriptions expire on <b>31 May</b>. Price = yearly price × (remaining months ÷ 12), counting the month of purchase
          (June = 12 months, January = 5 months, May = 1 month). A subject belongs to one standard and one medium.
        </span>
      </div>
      <ErrorBox>{error}</ErrorBox>

      <div className="card">
        <div className="filters">
          <CascadeSelect value={sel} onChange={changeSel} levels={['board', 'medium', 'standard', 'subject']} optionalLevels={['standard', 'medium', 'subject']} />
          <div className="field">
            <label>Status</label>
            <select className="select" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="">All</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
          {hasFilter && <button className="btn" style={{ alignSelf: 'flex-end' }} onClick={clearFilters}><X size={15} />Clear</button>}
        </div>

        {loading ? <Loading /> : !data.items.length ? (
          <Empty icon={BadgeIndianRupee} title="No plans found" text={hasFilter ? 'Try changing the filters.' : 'Add the price of a subject; it will then show in the student app.'}>
            {canManage && !hasFilter && <button className="btn primary" onClick={openCreate}><Plus size={16} />Add plan</button>}
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Subject</th><th>Standard</th><th>Medium</th><th>Yearly price</th><th>Status</th><th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
              <tbody>
                {data.items.map((p) => (
                  <tr key={p._id}>
                    <td>
                      {p.subject ? <b>{p.subject.name}</b> : <b className="muted">Old plan (no subject)</b>}
                      {p.description && <div className="path">{p.description}</div>}
                    </td>
                    <td>{p.standard?.name || '—'}<div className="path">{p.board?.name}</div></td>
                    <td>{p.medium?.name || '—'}</td>
                    <td><b>{inr(p.yearlyPrice)}</b><div className="path">full year</div></td>
                    <td><span className={`badge ${p.isActive ? 'green' : 'gray'}`}><i className="dot" />{p.isActive ? 'Active' : 'Inactive'}</span></td>
                    <td>
                      <div className="row-actions">
                        <button className="icon-btn" title="Price by purchase month" onClick={() => showSchedule(p)}><CalendarClock size={16} /></button>
                        {canManage && <>
                          <button className="icon-btn" title="Edit" onClick={() => openEdit(p)}><Pencil size={16} /></button>
                          <button className="icon-btn" title={p.isActive ? 'Deactivate' : 'Activate'} onClick={() => toggle(p)}><Power size={16} /></button>
                          <button className="icon-btn danger" title="Delete" onClick={() => remove(p)}><Trash2 size={16} /></button>
                        </>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data.total > limit && (
          <div className="pager">
            <span>Page {page} of {pages} · {data.total} plans</span>
            <div className="btns">
              <button className="btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
              <button className="btn" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          </div>
        )}
      </div>

      {modal && (
        <Modal
          title={title}
          onClose={() => setModal(null)}
          footer={<>
            <button type="button" className="btn" onClick={() => setModal(null)}>Cancel</button>
            <button type="submit" form="plan-form" className="btn primary" disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
          </>}
        >
          <form id="plan-form" onSubmit={save}>
            <ErrorBox>{formError}</ErrorBox>

            {modal.mode === 'create' && (
              <CascadeSelect value={formSel} onChange={setFormSel} levels={['board', 'medium', 'standard', 'subject']} activeOnly required />
            )}
            {modal.mode === 'bulk' && (
              <>
                <CascadeSelect value={formSel} onChange={setFormSel} levels={['board', 'medium', 'standard']} optionalLevels={['medium']} activeOnly required />
                <div className="alert info"><Info size={18} /><span>The price is set for <b>every active subject</b> of this standard{formSel.medium ? ' in the chosen medium' : ' (all mediums)'}. Subjects can be changed individually later.</span></div>
              </>
            )}
            {modal.mode === 'edit' && (
              <div className="field">
                <label>Subject</label>
                <div className="input" style={{ background: 'var(--surface-2)' }}>
                  {modal.plan.subject ? `${modal.plan.subject.name} · ${modal.plan.standard?.name || ''} · ${modal.plan.medium?.name || ''}` : 'Old plan (no subject)'}
                </div>
              </div>
            )}

            <div className="field">
              <label>Yearly price (₹)</label>
              <input className="input" type="number" min="1" step="0.01" required placeholder="1000" value={form.yearlyPrice} onChange={(e) => setForm({ ...form, yearlyPrice: e.target.value })} />
              <span className="hint">Price for the full year (1 Jun to 31 May). Buying in another month is charged pro-rata.</span>
            </div>

            {modal.mode !== 'bulk' && (
              <>
                <div className="field">
                  <label>Description</label>
                  <input className="input" maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                </div>
                <Switch checked={form.isActive} onChange={(v) => setForm({ ...form, isActive: v })} title="Active" desc="Inactive plans are hidden in the student app." />
              </>
            )}
            {modal.mode === 'bulk' && (
              <Switch checked={overwrite} onChange={setOverwrite} title="Also change subjects that already have a price" desc="Off: subjects that already have a plan are skipped." />
            )}
            {modal.mode === 'edit' && <div className="alert info" style={{ marginBottom: 0 }}><Info size={18} /><span>Changing the price only affects <b>new orders</b>. Amounts of orders already created are frozen.</span></div>}
          </form>
        </Modal>
      )}

      {schedule && (
        <Modal title={`Price by purchase month · ${schedule.plan.subject?.name || ''}`} onClose={() => setSchedule(null)} footer={<button className="btn primary" onClick={() => setSchedule(null)}>Close</button>}>
          <div className="plan-price"><b>{inr(schedule.plan.yearlyPrice)}</b><span>/ year (full)</span></div>
          <div className="sched">
            {schedule.rows.map((s) => (
              <div className="sched-row" key={s.month}>
                <span>{s.month}</span>
                <span className="muted">{s.monthsCharged} mo</span>
                <b>{inr(s.amount)}</b>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
