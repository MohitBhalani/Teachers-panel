import { useCallback, useEffect, useState } from 'react';
import { Plus, Search, Pencil, KeyRound, Power, Trash2, Users, Mail, Lock, User, Eye, EyeOff, RotateCcw } from 'lucide-react';
import api from '../services/api';
import Modal from '../components/Modal';
import PermissionMatrix, { expandKeys } from '../components/PermissionMatrix';
import { useToast, useConfirm } from '../components/UIProvider';
import { PageHead, Empty, Loading, ErrorBox, errMsg, initials, Switch } from '../components/common';

const emptyForm = { name: '', email: '', password: '', isActive: true, roleId: '', permissions: [] };

export default function Teachers() {
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [error, setError] = useState('');
  const [roles, setRoles] = useState([]);
  const [catalog, setCatalog] = useState(null);
  const [modal, setModal] = useState(null); // { mode: 'create' | 'edit', id? }
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [pwdFor, setPwdFor] = useState(null);
  const [newPwd, setNewPwd] = useState('');
  const [busy, setBusy] = useState(false);
  const limit = 10;

  useEffect(() => {
    const t = setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    api.get('/panel/roles').then((r) => setRoles(r.data.data)).catch((e) => setError(errMsg(e)));
    api.get('/panel/permissions').then((r) => setCatalog(r.data.data)).catch((e) => setError(errMsg(e)));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.get('/panel/teachers', { params: { page, limit, search: debounced } });
      setData(r.data.data);
      setError('');
    } catch (e) { setError(errMsg(e)); } finally { setLoading(false); }
  }, [page, debounced]);

  useEffect(() => { load(); }, [load]);

  const roleById = (id) => roles.find((r) => r._id === id);
  const roleDefaults = (id) => [...expandKeys(roleById(id)?.permissions || [], catalog?.implies)];

  const openCreate = () => {
    const def = roles.find((r) => r.name === 'Teacher') || roles[0];
    setForm({ ...emptyForm, roleId: def?._id || '', permissions: def ? [...expandKeys(def.permissions, catalog?.implies)] : [] });
    setFormError('');
    setShowPwd(false);
    setModal({ mode: 'create' });
  };
  const openEdit = (t) => {
    setForm({ name: t.name, email: t.email, password: '', isActive: t.isActive, roleId: t.roleId || '', permissions: t.permissions });
    setFormError('');
    setModal({ mode: 'edit', id: t._id });
  };

  const changeRole = (roleId) => setForm((f) => ({ ...f, roleId, permissions: roleDefaults(roleId) }));
  const isCustom = () => {
    const base = new Set(roleDefaults(form.roleId));
    const cur = expandKeys(form.permissions, catalog?.implies);
    return base.size !== cur.size || [...cur].some((k) => !base.has(k));
  };

  const save = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.roleId) return setFormError('Select a role');
    setBusy(true);
    try {
      const body = { name: form.name.trim(), email: form.email.trim(), isActive: form.isActive, roleId: form.roleId, permissions: form.permissions };
      if (modal.mode === 'create') {
        await api.post('/panel/teachers', { ...body, password: form.password });
        toast('Teacher created');
      } else {
        await api.put(`/panel/teachers/${modal.id}`, body);
        toast('Teacher updated');
      }
      setModal(null);
      load();
    } catch (err) { setFormError(errMsg(err)); } finally { setBusy(false); }
  };

  const remove = async (t) => {
    const ok = await confirm({ title: `Delete ${t.name}?`, message: 'This teacher account will be deleted permanently. This cannot be undone.', confirmText: 'Delete' });
    if (!ok) return;
    try { await api.delete(`/panel/teachers/${t._id}`); toast('Teacher deleted'); load(); } catch (err) { toast(errMsg(err), 'error'); }
  };

  const toggleActive = async (t) => {
    try {
      await api.put(`/panel/teachers/${t._id}`, { isActive: !t.isActive });
      toast(t.isActive ? 'Teacher deactivated' : 'Teacher activated');
      load();
    } catch (err) { toast(errMsg(err), 'error'); }
  };

  const savePwd = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.patch(`/panel/teachers/${pwdFor._id}/password`, { password: newPwd });
      toast('Password updated');
      setPwdFor(null); setNewPwd('');
    } catch (err) { setFormError(errMsg(err)); } finally { setBusy(false); }
  };

  const pages = Math.max(1, Math.ceil(data.total / limit));

  return (
    <div>
      <PageHead title="Teachers" subtitle="Create teacher accounts, choose their role and switch individual permissions on or off.">
        <button className="btn primary" onClick={openCreate} disabled={!roles.length || !catalog}><Plus size={17} />Add teacher</button>
      </PageHead>

      <ErrorBox>{error}</ErrorBox>

      <div className="card">
        <div className="toolbar">
          <div className="input-icon">
            <Search size={17} />
            <input className="input" placeholder="Search by name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <span className="muted">{data.total} teacher{data.total === 1 ? '' : 's'}</span>
        </div>

        {loading ? <Loading /> : !data.items.length ? (
          <Empty icon={Users} title="No teachers found" text={debounced ? 'Try a different keyword.' : 'Create the first teacher account.'}>
            {!debounced && <button className="btn primary" onClick={openCreate}><Plus size={16} />Add teacher</button>}
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Teacher</th><th>Role</th><th>Access</th><th>Status</th><th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
              <tbody>
                {data.items.map((t) => (
                  <tr key={t._id}>
                    <td>
                      <div className="cell-user">
                        <div className="avatar">{initials(t.name)}</div>
                        <div><b>{t.name}</b><small>{t.email}</small></div>
                      </div>
                    </td>
                    <td>
                      <span className="badge purple">{t.roleName || '—'}</span>
                      {t.customized && <span className="badge orange" style={{ marginLeft: 6 }}>custom</span>}
                    </td>
                    <td>
                      <div className="chips" title={t.permissions.join(', ')}>
                        {t.permissions.length === 0 && <span className="muted">View questions only</span>}
                        {t.permissions.slice(0, 3).map((p) => <span key={p} className="badge gray">{p.replace('.', ' · ')}</span>)}
                        {t.permissions.length > 3 && <span className="badge gray">+{t.permissions.length - 3} more</span>}
                      </div>
                    </td>
                    <td><span className={`badge ${t.isActive ? 'green' : 'gray'}`}><i className="dot" />{t.isActive ? 'Active' : 'Inactive'}</span></td>
                    <td>
                      <div className="row-actions">
                        <button className="icon-btn" title="Edit" onClick={() => openEdit(t)}><Pencil size={16} /></button>
                        <button className="icon-btn" title="Reset password" onClick={() => { setPwdFor(t); setNewPwd(''); setFormError(''); }}><KeyRound size={16} /></button>
                        <button className="icon-btn" title={t.isActive ? 'Deactivate' : 'Activate'} onClick={() => toggleActive(t)}><Power size={16} /></button>
                        <button className="icon-btn danger" title="Delete" onClick={() => remove(t)}><Trash2 size={16} /></button>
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
            <span>Page {page} of {pages}</span>
            <div className="btns">
              <button className="btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
              <button className="btn" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
            </div>
          </div>
        )}
      </div>

      {modal && (
        <Modal
          wide
          title={modal.mode === 'create' ? 'Add teacher' : 'Edit teacher'}
          onClose={() => setModal(null)}
          footer={<>
            <button type="button" className="btn" onClick={() => setModal(null)}>Cancel</button>
            <button type="submit" form="teacher-form" className="btn primary" disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
          </>}
        >
          <form id="teacher-form" onSubmit={save}>
            <ErrorBox>{formError}</ErrorBox>
            <div className="grid-2">
              <div className="field">
                <label>Full name</label>
                <div className="input-icon"><User size={17} />
                  <input className="input" required minLength={2} maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              </div>
              <div className="field">
                <label>Email</label>
                <div className="input-icon"><Mail size={17} />
                  <input className="input" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
              </div>
            </div>
            {modal.mode === 'create' && (
              <div className="field">
                <label>Password</label>
                <div className="input-icon"><Lock size={17} />
                  <input className="input" type={showPwd ? 'text' : 'password'} required minLength={6} maxLength={64} value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })} />
                  <button type="button" className="eye" onClick={() => setShowPwd(!showPwd)}>{showPwd ? <EyeOff size={17} /> : <Eye size={17} />}</button>
                </div>
                <span className="hint">Minimum 6 characters. The teacher logs in with this password.</span>
              </div>
            )}

            <div className="section-label">Role</div>
            <div className="field">
              <select className="select" value={form.roleId} onChange={(e) => changeRole(e.target.value)}>
                {roles.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
              </select>
              <span className="hint">{roleById(form.roleId)?.description}</span>
            </div>

            <div className="section-label" style={{ justifyContent: 'space-between' }}>
              <span>Permissions {isCustom() && <span className="badge orange" style={{ marginLeft: 8 }}>customised for this teacher</span>}</span>
              {isCustom() && (
                <button type="button" className="btn" style={{ padding: '4px 10px' }} onClick={() => changeRole(form.roleId)}><RotateCcw size={13} />Reset to role defaults</button>
              )}
            </div>
            <PermissionMatrix catalog={catalog} value={form.permissions} baseKeys={roleDefaults(form.roleId)} onChange={(permissions) => setForm({ ...form, permissions })} />

            <div style={{ marginTop: 14 }}>
              <Switch checked={form.isActive} onChange={(v) => setForm({ ...form, isActive: v })} title="Account active" desc="Inactive teachers cannot log in." />
            </div>
          </form>
        </Modal>
      )}

      {pwdFor && (
        <Modal
          title={`Reset password — ${pwdFor.name}`}
          onClose={() => setPwdFor(null)}
          footer={<>
            <button type="button" className="btn" onClick={() => setPwdFor(null)}>Cancel</button>
            <button type="submit" form="pwd-form" className="btn primary" disabled={busy}>{busy ? 'Updating...' : 'Update password'}</button>
          </>}
        >
          <form id="pwd-form" onSubmit={savePwd}>
            <ErrorBox>{formError}</ErrorBox>
            <div className="field">
              <label>New password</label>
              <div className="input-icon"><Lock size={17} />
                <input className="input" type="password" required minLength={6} maxLength={64} autoFocus value={newPwd} onChange={(e) => setNewPwd(e.target.value)} /></div>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
