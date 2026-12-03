import { useCallback, useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, ShieldCheck, Users } from 'lucide-react';
import api from '../services/api';
import Modal from '../components/Modal';
import PermissionMatrix, { expandKeys } from '../components/PermissionMatrix';
import { useToast, useConfirm } from '../components/UIProvider';
import { PageHead, Empty, Loading, ErrorBox, errMsg } from '../components/common';

const emptyForm = { name: '', description: '', permissions: [] };

export default function Roles() {
  const toast = useToast();
  const confirm = useConfirm();
  const [roles, setRoles] = useState([]);
  const [catalog, setCatalog] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null); // { mode, id?, system? }
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([api.get('/panel/roles'), api.get('/panel/permissions')]);
      setRoles(r.data.data);
      setCatalog(c.data.data);
      setError('');
    } catch (e) { setError(errMsg(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const labelOf = (key) => catalog?.groups.flatMap((g) => g.items).find((i) => i.key === key)?.label || key;

  const openCreate = () => { setForm(emptyForm); setFormError(''); setModal({ mode: 'create' }); };
  const openEdit = (r) => {
    setForm({ name: r.name, description: r.description || '', permissions: [...expandKeys(r.permissions, catalog?.implies)] });
    setFormError('');
    setModal({ mode: 'edit', id: r._id, system: r.isSystem, count: r.teacherCount });
  };

  const save = async (e) => {
    e.preventDefault();
    setFormError('');
    setBusy(true);
    try {
      const body = { name: form.name.trim(), description: form.description.trim(), permissions: form.permissions };
      if (modal.mode === 'create') { await api.post('/panel/roles', body); toast('Role created'); }
      else {
        if (modal.system) delete body.name; // default roles cannot be renamed
        await api.put(`/panel/roles/${modal.id}`, body);
        toast('Role updated');
      }
      setModal(null);
      load();
    } catch (err) { setFormError(errMsg(err)); } finally { setBusy(false); }
  };

  const remove = async (r) => {
    const ok = await confirm({ title: `Delete role "${r.name}"?`, message: 'This cannot be undone. A role that teachers still use cannot be deleted.', confirmText: 'Delete' });
    if (!ok) return;
    try { await api.delete(`/panel/roles/${r._id}`); toast('Role deleted'); load(); } catch (err) { toast(errMsg(err), 'error'); }
  };

  return (
    <div>
      <PageHead title="Roles & permissions" subtitle="A role is a ready-made set of permissions. Give a role to many teachers at once, then switch single permissions per teacher if needed.">
        <button className="btn primary" onClick={openCreate} disabled={!catalog}><Plus size={17} />Add role</button>
      </PageHead>

      <ErrorBox>{error}</ErrorBox>

      {loading ? <Loading /> : !roles.length ? (
        <div className="card"><Empty icon={ShieldCheck} title="No roles yet" text="Create your first role." /></div>
      ) : (
        <div className="plans-grid">
          {roles.map((r) => (
            <div className="card card-pad" key={r._id}>
              <div className="row-between">
                <div>
                  <h3 style={{ fontSize: 17 }}>{r.name}</h3>
                  {r.description && <p className="muted" style={{ marginTop: 2 }}>{r.description}</p>}
                </div>
                {r.isSystem && <span className="badge purple">Default</span>}
              </div>
              <div className="section-label" style={{ marginTop: 14 }}><Users size={14} />{r.teacherCount} teacher{r.teacherCount === 1 ? '' : 's'}</div>
              <div className="chips">
                {r.permissions.length === 0 && <span className="muted">Can only view the question bank</span>}
                {r.permissions.map((p) => <span key={p} className="badge gray">{labelOf(p)}</span>)}
              </div>
              <div className="row-actions" style={{ marginTop: 14, justifyContent: 'flex-start' }}>
                <button className="icon-btn" title="Edit" onClick={() => openEdit(r)}><Pencil size={16} /></button>
                <button className="icon-btn danger" title={r.isSystem ? 'Default roles cannot be deleted' : 'Delete'} disabled={r.isSystem} onClick={() => remove(r)}><Trash2 size={16} /></button>
              </div>
            </div>
          ))}
        </div>
      )}

      {modal && (
        <Modal
          wide
          title={modal.mode === 'create' ? 'Add role' : 'Edit role'}
          onClose={() => setModal(null)}
          footer={<>
            <button type="button" className="btn" onClick={() => setModal(null)}>Cancel</button>
            <button type="submit" form="role-form" className="btn primary" disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
          </>}
        >
          <form id="role-form" onSubmit={save}>
            <ErrorBox>{formError}</ErrorBox>
            {modal.mode === 'edit' && modal.count > 0 && (
              <div className="alert info">Changes apply immediately to the {modal.count} teacher{modal.count > 1 ? 's' : ''} with this role (except permissions you customised for a single teacher).</div>
            )}
            <div className="field">
              <label>Role name</label>
              <input className="input" required minLength={2} maxLength={60} disabled={modal.system} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              {modal.system && <span className="hint">Default roles cannot be renamed.</span>}
            </div>
            <div className="field">
              <label>Description</label>
              <input className="input" maxLength={300} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div className="section-label">Permissions</div>
            <PermissionMatrix catalog={catalog} value={form.permissions} onChange={(permissions) => setForm({ ...form, permissions })} />
          </form>
        </Modal>
      )}
    </div>
  );
}
