import { useCallback, useEffect, useState } from 'react';
import { Plus, Pencil, Power, Trash2, Layers, Star } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../store/AuthContext';
import Modal from '../components/Modal';
import CascadeSelect from '../components/CascadeSelect';
import { useToast, useConfirm } from '../components/UIProvider';
import { PageHead, Empty, Loading, ErrorBox, errMsg, Switch } from '../components/common';

const BASE = '/panel/selection';

// Board, Medium are top-level lists. Standard -> Subject -> Chapter are filtered by what is selected above them.
const TABS = ['board', 'standard', 'medium', 'subject', 'chapter'];
const CFG = {
  board: { label: 'Board', path: 'boards', filters: [], hint: 'Boards such as GSEB or CBSE. The default board is pre-selected in the app.' },
  standard: { label: 'Standard', path: 'standards', filters: ['board'], hint: 'Standards of a board. One standard can be created for several boards at once.' },
  medium: { label: 'Medium', path: 'mediums', filters: [], hint: 'Teaching languages. Gujarati, Hindi and English are created automatically.' },
  subject: { label: 'Subject', path: 'subjects', filters: ['board', 'standard', 'medium'], hint: 'Subjects belong to a standard and a medium, with their exam marks options (e.g. 24, 50, 100).' },
  chapter: { label: 'Chapter', path: 'chapters', filters: ['board', 'standard', 'medium', 'subject'], hint: 'Chapters of a subject. The question bank is organised by chapter.' },
};
const EMPTY_SEL = { board: '', standard: '', medium: '', subject: '', chapter: '' };

const parseMarks = (s) => s.split(',').map((x) => x.trim()).filter(Boolean).map(Number);

export default function Selection() {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const canWrite = can('selection.manage');

  const [tab, setTab] = useState('board');
  const [sel, setSel] = useState(EMPTY_SEL);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null); // { mode: 'create' | 'edit', id?, row? }
  const [form, setForm] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [allBoards, setAllBoards] = useState([]);
  const [allMediums, setAllMediums] = useState([]);
  const bump = () => setReload((n) => n + 1);

  const cfg = CFG[tab];
  // The "parent" a new item is created under
  const parentKey = { standard: 'board', subject: 'standard', chapter: 'subject' }[tab] || null;
  const parentId = parentKey ? sel[parentKey] : null;
  const needParent = parentKey && !parentId;
  const filterLevels = cfg.filters;

  const load = useCallback(async () => {
    if (needParent) { setItems([]); setLoading(false); return; }
    setLoading(true);
    try {
      const params = { limit: 500 };
      if (parentKey) params[parentKey] = parentId;
      if (tab === 'subject' && sel.medium) params.medium = sel.medium;
      const r = await api.get(`${BASE}/${cfg.path}`, { params });
      setItems(r.data.data.items);
      setError('');
    } catch (e) { setError(errMsg(e)); } finally { setLoading(false); }
  }, [cfg.path, parentKey, parentId, needParent, tab, sel.medium]);

  useEffect(() => { load(); }, [load, reload]);

  const openCreate = async () => {
    setForm({ name: '', isDefault: false, marks: '', order: 0, isActive: true, boards: sel.board ? [sel.board] : [], mediums: sel.medium ? [sel.medium] : [] });
    setFormError('');
    setModal({ mode: 'create' });
    try {
      if (tab === 'standard') setAllBoards((await api.get(`${BASE}/boards`, { params: { limit: 500 } })).data.data.items);
      if (tab === 'subject') setAllMediums((await api.get(`${BASE}/mediums`, { params: { limit: 500, isActive: true } })).data.data.items);
    } catch (e) { setFormError(errMsg(e)); }
  };

  const openEdit = (it) => {
    setForm({ name: it.name, isDefault: !!it.isDefault, marks: (it.marksOptions || []).join(', '), order: it.order || 0, isActive: it.isActive });
    setFormError('');
    setModal({ mode: 'edit', id: it._id, row: it });
  };

  const toggleIn = (key, id) => setForm((f) => ({ ...f, [key]: f[key].includes(id) ? f[key].filter((x) => x !== id) : [...f[key], id] }));

  const save = async (e) => {
    e.preventDefault();
    setFormError('');
    const name = form.name.trim();
    let marksOptions;
    if (tab === 'subject') {
      marksOptions = parseMarks(form.marks);
      if (marksOptions.some((n) => !Number.isInteger(n) || n < 1)) return setFormError('Marks must be positive whole numbers (e.g. 24, 50, 100)');
    }
    setBusy(true);
    try {
      if (modal.mode === 'create') {
        if (tab === 'standard') {
          if (!form.boards.length) throw new Error('Select at least one board');
          const r = await api.post(`${BASE}/standards/bulk`, { name, boards: form.boards, isActive: form.isActive });
          const { created, skipped } = r.data.data;
          toast(`Standard created in ${created.length} board${created.length > 1 ? 's' : ''}${skipped.length ? ` (${skipped.length} skipped - already exist)` : ''}`);
        } else if (tab === 'subject') {
          if (!form.mediums.length) throw new Error('Select at least one medium');
          const r = await api.post(`${BASE}/subjects/bulk`, { name, standard: parentId, mediums: form.mediums, marksOptions, isActive: form.isActive });
          const { created, skipped } = r.data.data;
          toast(`Subject created in ${created.length} medium${created.length > 1 ? 's' : ''}${skipped.length ? ` (${skipped.length} skipped - already exist)` : ''}`);
        } else {
          const body = { name, isActive: form.isActive };
          if (tab === 'board') body.isDefault = form.isDefault;
          if (tab === 'medium' || tab === 'chapter') body.order = Number(form.order) || 0;
          if (parentKey) body[parentKey] = parentId;
          await api.post(`${BASE}/${cfg.path}`, body);
          toast(`${cfg.label} added`);
        }
      } else {
        const body = { name, isActive: form.isActive };
        if (tab === 'board') body.isDefault = form.isDefault;
        if (tab === 'subject') body.marksOptions = marksOptions;
        if (tab === 'medium' || tab === 'chapter') body.order = Number(form.order) || 0;
        await api.put(`${BASE}/${cfg.path}/${modal.id}`, body);
        toast(`${cfg.label} updated`);
      }
      setModal(null);
      bump();
    } catch (err) { setFormError(errMsg(err)); } finally { setBusy(false); }
  };

  const remove = async (it) => {
    const ok = await confirm({ title: `Delete ${cfg.label.toLowerCase()} "${it.name}"?`, message: 'This cannot be undone. It cannot be deleted if it contains data.', confirmText: 'Delete' });
    if (!ok) return;
    try { await api.delete(`${BASE}/${cfg.path}/${it._id}`); toast(`${cfg.label} deleted`); bump(); } catch (err) { toast(errMsg(err), 'error'); }
  };

  const toggle = async (it) => {
    try { await api.put(`${BASE}/${cfg.path}/${it._id}`, { isActive: !it.isActive }); toast(it.isActive ? 'Deactivated' : 'Activated'); bump(); } catch (err) { toast(errMsg(err), 'error'); }
  };

  const showAdd = canWrite && !needParent;

  return (
    <div>
      <PageHead title="Selection" subtitle="Manage boards, standards, mediums, subjects and chapters.">
        {showAdd && <button className="btn primary" onClick={openCreate}><Plus size={17} />Add {cfg.label.toLowerCase()}</button>}
      </PageHead>

      <div className="tabs">
        {TABS.map((t) => (
          <button key={t} className={`tab ${tab === t ? 'active' : ''}`} onClick={() => { setTab(t); setError(''); }}>{CFG[t].label}</button>
        ))}
      </div>

      {!canWrite && <div className="alert info">You have view-only access. You need the "Manage selection" permission to make changes.</div>}
      <ErrorBox>{error}</ErrorBox>

      <div className="card">
        {filterLevels.length > 0 && (
          <div className="filters">
            <CascadeSelect value={sel} onChange={setSel} levels={filterLevels} optionalLevels={['medium']} reloadKey={reload} />
          </div>
        )}

        {needParent ? (
          <Empty icon={Layers} title={`Select ${parentKey} first`} text="Choose the parent from the dropdowns above." />
        ) : loading ? <Loading /> : !items.length ? (
          <Empty icon={Layers} title={`No ${cfg.label.toLowerCase()} yet`} text={cfg.hint}>
            {canWrite && <button className="btn primary" onClick={openCreate}><Plus size={16} />Add {cfg.label.toLowerCase()}</button>}
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{cfg.label} name</th>
                  {tab === 'board' && <th>Default</th>}
                  {tab === 'subject' && <th>Medium</th>}
                  {tab === 'subject' && <th>Marks options</th>}
                  {(tab === 'chapter' || tab === 'medium') && <th>Order</th>}
                  <th>Status</th>
                  {canWrite && <th style={{ textAlign: 'right' }}>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it._id}>
                    <td><b>{it.name}</b></td>
                    {tab === 'board' && <td>{it.isDefault ? <span className="badge purple"><Star size={12} />Default</span> : <span className="muted">—</span>}</td>}
                    {tab === 'subject' && <td><span className="badge blue">{it.medium?.name || '—'}</span></td>}
                    {tab === 'subject' && (
                      <td>{it.marksOptions?.length
                        ? <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{it.marksOptions.map((m) => <span key={m} className="badge gray">{m}</span>)}</div>
                        : <span className="muted">—</span>}</td>
                    )}
                    {(tab === 'chapter' || tab === 'medium') && <td>{it.order}</td>}
                    <td><span className={`badge ${it.isActive ? 'green' : 'gray'}`}><i className="dot" />{it.isActive ? 'Active' : 'Inactive'}</span></td>
                    {canWrite && (
                      <td>
                        <div className="row-actions">
                          <button className="icon-btn" title="Edit" onClick={() => openEdit(it)}><Pencil size={16} /></button>
                          <button className="icon-btn" title={it.isActive ? 'Deactivate' : 'Activate'} onClick={() => toggle(it)}><Power size={16} /></button>
                          <button className="icon-btn danger" title="Delete" onClick={() => remove(it)}><Trash2 size={16} /></button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modal && (
        <Modal
          title={`${modal.mode === 'create' ? 'Add' : 'Edit'} ${cfg.label.toLowerCase()}`}
          onClose={() => setModal(null)}
          footer={<>
            <button type="button" className="btn" onClick={() => setModal(null)}>Cancel</button>
            <button type="submit" form="sel-form" className="btn primary" disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
          </>}
        >
          <form id="sel-form" onSubmit={save}>
            <ErrorBox>{formError}</ErrorBox>
            <div className="field">
              <label>{cfg.label} name</label>
              <input className="input" required autoFocus maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>

            {tab === 'standard' && modal.mode === 'create' && (
              <div className="field">
                <label>Boards *</label>
                <div className="check-list">
                  {allBoards.map((b) => (
                    <label key={b._id} className="check-item">
                      <input type="checkbox" checked={form.boards.includes(b._id)} onChange={() => toggleIn('boards', b._id)} />
                      <span>{b.name}</span>
                    </label>
                  ))}
                </div>
                <span className="hint">The standard is created separately in every selected board.</span>
              </div>
            )}

            {tab === 'subject' && modal.mode === 'create' && (
              <div className="field">
                <label>Mediums *</label>
                <div className="check-list">
                  {allMediums.map((m) => (
                    <label key={m._id} className="check-item">
                      <input type="checkbox" checked={form.mediums.includes(m._id)} onChange={() => toggleIn('mediums', m._id)} />
                      <span>{m.name}</span>
                    </label>
                  ))}
                </div>
                <span className="hint">The subject is created separately in every selected medium.</span>
              </div>
            )}
            {tab === 'subject' && modal.mode === 'edit' && (
              <div className="field">
                <label>Medium</label>
                <div><span className="badge blue">{modal.row?.medium?.name}</span> <span className="hint">The medium cannot be changed.</span></div>
              </div>
            )}

            {tab === 'subject' && (
              <div className="field">
                <label>Marks options</label>
                <input className="input" placeholder="24, 50, 100" value={form.marks} onChange={(e) => setForm({ ...form, marks: e.target.value })} />
                <span className="hint">Separate with commas. Students can choose a paper of any of these total marks.</span>
              </div>
            )}
            {(tab === 'chapter' || tab === 'medium') && (
              <div className="field">
                <label>Order</label>
                <input className="input" type="number" min="0" value={form.order} onChange={(e) => setForm({ ...form, order: e.target.value })} />
                <span className="hint">Lower numbers are shown first.</span>
              </div>
            )}
            {tab === 'board' && (
              <Switch checked={form.isDefault} onChange={(v) => setForm({ ...form, isDefault: v })} title="Default board"
                desc={modal.row?.isDefault ? 'The default board cannot be unset; make another board the default instead.' : 'This board is pre-selected in the app.'} />
            )}
            <Switch checked={form.isActive} onChange={(v) => setForm({ ...form, isActive: v })} title="Active" desc="Inactive items are hidden in the app." />
          </form>
        </Modal>
      )}
    </div>
  );
}
