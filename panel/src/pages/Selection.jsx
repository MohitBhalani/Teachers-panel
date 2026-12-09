import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Pencil, Power, Trash2, Layers, Star, Search, Link2, Unlink, Library, Check } from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../store/AuthContext';
import Modal from '../components/Modal';
import CascadeSelect from '../components/CascadeSelect';
import { useToast, useConfirm } from '../components/UIProvider';
import { PageHead, Empty, Loading, ErrorBox, errMsg, Switch } from '../components/common';

const BASE = '/panel/selection';

/**
 * Selection = MASTER records (each name once) + LINKS, in this order:
 *   Board -> Medium -> Standard -> Subject -> Chapter
 * "Linked" view: what is linked under the chosen parent combination (add = pick existing records or create new ones).
 * "All records" view: the master list (edit / activate / delete, and link one record to many combinations).
 */
const TABS = ['board', 'medium', 'standard', 'subject', 'chapter'];
const CFG = {
  board: { label: 'Board', master: 'boards', hint: 'Boards such as GSEB or CBSE. The default board is pre-selected in the app.' },
  medium: {
    label: 'Medium', master: 'mediums', link: 'board-mediums', parents: ['board'], itemsKey: 'mediums', hasOrder: true,
    hint: 'Create a medium once and link it to every board that teaches in it.',
  },
  standard: {
    label: 'Standard', master: 'standards', link: 'standard-mappings', parents: ['board', 'medium'], itemsKey: 'standards', hasOrder: true,
    hint: 'Create a standard once and link it to the Board + Medium combinations that use it.',
  },
  subject: {
    label: 'Subject', master: 'subjects', link: 'subject-mappings', parents: ['board', 'medium', 'standard'], itemsKey: 'subjects', marks: true,
    hint: 'Create a subject once and link it to Board + Medium + Standard combinations (marks options are set per combination).',
  },
  chapter: {
    label: 'Chapter', master: 'chapters', link: 'chapter-mappings', parents: ['board', 'medium', 'standard', 'subject'], itemsKey: 'chapters', linkOrder: true,
    hint: 'Each board / medium / standard keeps its own chapter list. Link the same chapter where the content is identical; create a separate one where it differs.',
  },
};
const EMPTY_SEL = { board: '', medium: '', standard: '', subject: '', chapter: '' };
const parseMarks = (s) => s.split(',').map((x) => x.trim()).filter(Boolean).map(Number);
const badMarks = (arr) => arr.some((n) => !Number.isInteger(n) || n < 1);

/** "GSEB · Gujarati · 1st" - the parent combination of one link */
function comboText(tab, l) {
  if (tab === 'medium') return l.board?.name;
  if (tab === 'standard') return [l.board?.name, l.medium?.name].filter(Boolean).join(' · ');
  if (tab === 'subject') return [l.board?.name, l.medium?.name, l.standard?.name].filter(Boolean).join(' · ');
  const sm = l.subjectMapping || {};
  return [sm.board?.name, sm.medium?.name, sm.standard?.name, sm.name].filter(Boolean).join(' · ');
}

const itemField = (tab) => tab; // the linked master field on a link document has the tab's name

function StatusBadge({ active, masterActive = true }) {
  if (!masterActive) return <span className="badge gray" title="The master record is inactive"><i className="dot" />Inactive (master)</span>;
  return <span className={`badge ${active ? 'green' : 'gray'}`}><i className="dot" />{active ? 'Active' : 'Inactive'}</span>;
}

export default function Selection() {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const canWrite = can('selection.manage');

  const [tab, setTab] = useState('board');
  const [view, setView] = useState('linked'); // linked | all
  const [sel, setSel] = useState(EMPTY_SEL);
  const [reload, setReload] = useState(0);
  const bump = () => setReload((n) => n + 1);

  const cfg = CFG[tab];
  const mode = tab === 'board' ? 'all' : view;

  // modals
  const [masterModal, setMasterModal] = useState(null); // { row? }  create / edit a master record
  const [linkModal, setLinkModal] = useState(false); // add / link records under the chosen combination
  const [linkEdit, setLinkEdit] = useState(null); // edit one link (name, marks / order, active)

  return (
    <div>
      <PageHead title="Selection" subtitle="Board → Medium → Standard → Subject → Chapter. Create each record once and link it wherever it is used.">
        {canWrite && mode === 'all' && <button className="btn primary" onClick={() => setMasterModal({})}><Plus size={17} />New {cfg.label.toLowerCase()}</button>}
      </PageHead>

      <div className="tabs">
        {TABS.map((t, i) => (
          <button key={t} className={`tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>{i + 1}. {CFG[t].label}</button>
        ))}
      </div>

      {!canWrite && <div className="alert info">You have view-only access. You need the "Manage selection" permission to make changes.</div>}

      {tab !== 'board' && (
        <div className="seg" style={{ marginBottom: 14 }}>
          <button className={view === 'linked' ? 'on' : ''} onClick={() => setView('linked')}><Link2 size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Linked to a selection</button>
          <button className={view === 'all' ? 'on' : ''} onClick={() => setView('all')}><Library size={14} style={{ verticalAlign: -2, marginRight: 6 }} />All {cfg.label.toLowerCase()}s (master)</button>
        </div>
      )}

      {mode === 'all'
        ? <MasterList key={tab} tab={tab} canWrite={canWrite} reload={reload} bump={bump} onEdit={(row) => setMasterModal({ row })} toast={toast} confirm={confirm} />
        : <LinkedList key={tab} tab={tab} sel={sel} setSel={setSel} canWrite={canWrite} reload={reload} bump={bump} onAdd={() => setLinkModal(true)} onEdit={setLinkEdit} toast={toast} confirm={confirm} />}

      {masterModal && <MasterModal tab={tab} row={masterModal.row} onClose={() => setMasterModal(null)} onSaved={bump} toast={toast} confirm={confirm} canWrite={canWrite} />}
      {linkModal && <AddLinkModal tab={tab} sel={sel} onClose={() => setLinkModal(false)} onSaved={bump} toast={toast} />}
      {linkEdit && <LinkEditModal tab={tab} link={linkEdit} onClose={() => setLinkEdit(null)} onSaved={bump} toast={toast} />}
    </div>
  );
}

// =====================================================================
// "Linked" view: records linked under the chosen parent combination
// =====================================================================
function parentQuery(tab, sel) {
  if (tab === 'chapter') return { subjectMapping: sel.subject };
  return Object.fromEntries(CFG[tab].parents.map((p) => [p, sel[p]]));
}

function LinkedList({ tab, sel, setSel, canWrite, reload, bump, onAdd, onEdit, toast, confirm }) {
  const cfg = CFG[tab];
  const missing = cfg.parents.find((p) => !sel[p]);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const query = JSON.stringify(parentQuery(tab, sel));

  const load = useCallback(async () => {
    if (missing) { setItems([]); setLoading(false); return; }
    setLoading(true);
    try {
      const r = await api.get(`${BASE}/${cfg.link}`, { params: { ...JSON.parse(query), limit: 500 } });
      setItems(r.data.data.items);
      setError('');
    } catch (e) { setError(errMsg(e)); } finally { setLoading(false); }
  }, [cfg.link, query, missing]);
  useEffect(() => { load(); }, [load, reload]);

  const toggle = async (l) => {
    try { await api.put(`${BASE}/${cfg.link}/${l._id}`, { isActive: !l.isActive }); toast(l.isActive ? 'Link deactivated' : 'Link activated'); bump(); } catch (e) { toast(errMsg(e), 'error'); }
  };
  const unlink = async (l) => {
    const name = l[itemField(tab)]?.name;
    const ok = await confirm({ title: `Remove "${name}" from this selection?`, message: `Only the link is removed - the ${cfg.label.toLowerCase()} record itself is kept and stays linked everywhere else.`, confirmText: 'Remove link' });
    if (!ok) return;
    try { await api.delete(`${BASE}/${cfg.link}/${l._id}`); toast('Link removed'); bump(); } catch (e) { toast(errMsg(e), 'error'); }
  };

  return (
    <div className="card">
      <div className="filters">
        <CascadeSelect value={sel} onChange={setSel} levels={cfg.parents} reloadKey={reload} />
        {canWrite && !missing && (
          <div className="field" style={{ alignSelf: 'flex-end', flex: '0 0 auto', minWidth: 0 }}>
            <button className="btn primary" onClick={onAdd}><Plus size={16} />Add / link {cfg.label.toLowerCase()}</button>
          </div>
        )}
      </div>
      <ErrorBox>{error}</ErrorBox>

      {missing ? (
        <Empty icon={Layers} title={`Select ${CFG[missing].label.toLowerCase()} first`} text={`${cfg.label}s are linked to a ${cfg.parents.map((p) => CFG[p].label).join(' + ')} combination.`} />
      ) : loading ? <Loading /> : !items.length ? (
        <Empty icon={Layers} title={`No ${cfg.label.toLowerCase()} linked here yet`} text={cfg.hint}>
          {canWrite && <button className="btn primary" onClick={onAdd}><Plus size={16} />Add / link {cfg.label.toLowerCase()}</button>}
        </Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                {cfg.linkOrder && <th style={{ width: 70 }}>Order</th>}
                <th>{cfg.label} name</th>
                {cfg.marks && <th>Marks options</th>}
                <th>Status</th>
                {canWrite && <th style={{ textAlign: 'right' }}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((l) => {
                const it = l[itemField(tab)];
                return (
                  <tr key={l._id}>
                    {cfg.linkOrder && <td>{l.order}</td>}
                    <td><b>{it.name}</b></td>
                    {cfg.marks && (
                      <td>{l.marksOptions?.length
                        ? <div className="chips">{l.marksOptions.map((m) => <span key={m} className="badge gray">{m}</span>)}</div>
                        : <span className="muted">—</span>}</td>
                    )}
                    <td><StatusBadge active={l.isActive} masterActive={it.isActive !== false} /></td>
                    {canWrite && (
                      <td>
                        <div className="row-actions">
                          <button className="icon-btn" title="Edit" onClick={() => onEdit(l)}><Pencil size={16} /></button>
                          <button className="icon-btn" title={l.isActive ? 'Deactivate here' : 'Activate here'} onClick={() => toggle(l)}><Power size={16} /></button>
                          <button className="icon-btn danger" title="Remove from this selection (keeps the record)" onClick={() => unlink(l)}><Unlink size={16} /></button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// =====================================================================
// Add / link: pick existing master records (search) or create new ones, then link them all at once
// =====================================================================
function AddLinkModal({ tab, sel, onClose, onSaved, toast }) {
  const cfg = CFG[tab];
  const [subjectMaster, setSubjectMaster] = useState(null); // chapter tab: the master subject of the chosen combination
  const [linked, setLinked] = useState([]); // ids already linked here
  const [search, setSearch] = useState('');
  const [found, setFound] = useState([]);
  const [picked, setPicked] = useState([]); // [{ _id, name }]
  const [newName, setNewName] = useState('');
  const [dupOf, setDupOf] = useState(null); // chapter: same name exists -> ask
  const [marks, setMarks] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // already linked + (chapters) the master subject
  useEffect(() => {
    (async () => {
      try {
        const r = await api.get(`${BASE}/${cfg.link}`, { params: { ...parentQuery(tab, sel), limit: 500 } });
        setLinked(r.data.data.items.map((l) => l[itemField(tab)]._id));
        if (tab === 'chapter') {
          const s = await api.get(`${BASE}/options/subjects`, { params: { board: sel.board, medium: sel.medium, standard: sel.standard } });
          const sm = s.data.data.items.find((x) => x._id === sel.subject);
          if (sm) setSubjectMaster({ _id: sm.subject, name: sm.name });
        }
      } catch (e) { setError(errMsg(e)); }
    })();
  }, [tab, cfg.link, sel]);

  const ready = tab !== 'chapter' || subjectMaster;
  useEffect(() => {
    if (!ready) return undefined;
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const params = { search, limit: 100, ...(tab === 'chapter' ? { subject: subjectMaster._id } : {}) };
        const r = await api.get(`${BASE}/${cfg.master}`, { params });
        if (alive) setFound(r.data.data.items);
      } catch (e) { if (alive) setError(errMsg(e)); }
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [search, ready, tab, cfg.master, subjectMaster]);

  const isPicked = (id) => picked.some((p) => p._id === id);
  const togglePick = (it) => setPicked((p) => (isPicked(it._id) ? p.filter((x) => x._id !== it._id) : [...p, { _id: it._id, name: it.name }]));

  const create = async (allowDuplicate = false) => {
    const name = newName.trim();
    if (!name) return;
    setError('');
    try {
      const body = { name, ...(tab === 'chapter' ? { subject: subjectMaster._id, allowDuplicate } : {}) };
      const r = await api.post(`${BASE}/${cfg.master}`, body);
      const doc = r.data.data;
      setPicked((p) => [...p, { _id: doc._id, name: doc.name }]);
      setFound((f) => [doc, ...f]);
      setNewName('');
      setDupOf(null);
      toast(`${cfg.label} "${doc.name}" created`);
    } catch (e) {
      const ex = e.response?.data?.existing;
      if (e.response?.status === 409 && ex?.length) {
        if (tab === 'chapter') { setDupOf(ex); return; }
        // the record already exists -> just select it (no duplicate master)
        const it = ex[0];
        if (!isPicked(it._id) && !linked.includes(it._id)) setPicked((p) => [...p, { _id: it._id, name: it.name }]);
        setNewName('');
        toast(`"${it.name}" already exists - selected the existing record`);
        return;
      }
      setError(errMsg(e));
    }
  };

  const save = async () => {
    setError('');
    if (!picked.length) return setError(`Select or create at least one ${cfg.label.toLowerCase()}`);
    const body = { ...parentQuery(tab, sel), [cfg.itemsKey]: picked.map((p) => p._id) };
    if (cfg.marks) {
      const m = parseMarks(marks);
      if (badMarks(m)) return setError('Marks must be positive whole numbers (e.g. 24, 50, 100)');
      body.marksOptions = m;
    }
    setBusy(true);
    try {
      const r = await api.post(`${BASE}/${cfg.link}`, body);
      toast(r.data.message);
      onSaved();
      onClose();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };

  const available = found.filter((f) => !linked.includes(f._id));
  return (
    <Modal title={`Add / link ${cfg.label.toLowerCase()}s`} wide onClose={onClose}
      footer={<>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" disabled={busy || !picked.length} onClick={save}>{busy ? 'Saving...' : `Link ${picked.length || ''} ${cfg.label.toLowerCase()}${picked.length === 1 ? '' : 's'}`}</button>
      </>}>
      <ErrorBox>{error}</ErrorBox>
      <div className="alert info" style={{ marginBottom: 14 }}>
        <span>Linking to <b><SelText sel={sel} tab={tab} /></b>. Existing records are reused - nothing is created twice.</span>
      </div>

      <div className="section-label">1. Select existing {cfg.label.toLowerCase()}s</div>
      <div className="input-icon" style={{ marginBottom: 10 }}>
        <Search size={17} />
        <input className="input" placeholder={`Search ${cfg.label.toLowerCase()}s${tab === 'chapter' && subjectMaster ? ` of ${subjectMaster.name}` : ''}`} value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className="check-list" style={{ maxHeight: 220, overflowY: 'auto', marginBottom: 16 }}>
        {!ready ? <span className="muted">Loading...</span> : !available.length ? <span className="muted">{search ? 'No match - create it below.' : `Every ${cfg.label.toLowerCase()} is already linked here - create a new one below.`}</span>
          : available.map((it) => (
            <label key={it._id} className="check-item" title={it.linkCount ? `Linked in ${it.linkCount} place(s)` : 'Not linked anywhere yet'}>
              <input type="checkbox" checked={isPicked(it._id)} onChange={() => togglePick(it)} />
              <span>{it.name}</span>
              {!it.isActive && <span className="badge gray">inactive</span>}
              {it.linkCount > 0 && <span className="muted" style={{ fontSize: 12 }}>· {it.linkCount}</span>}
            </label>
          ))}
      </div>

      <div className="section-label">2. Or create a new one</div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
        <input className="input" maxLength={100} placeholder={`New ${cfg.label.toLowerCase()} name`} value={newName}
          onChange={(e) => { setNewName(e.target.value); setDupOf(null); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); create(); } }} disabled={!ready} />
        <button type="button" className="btn" onClick={() => create()} disabled={!newName.trim() || !ready}><Plus size={16} />Create</button>
      </div>
      {dupOf && (
        <div className="alert info" style={{ display: 'block' }}>
          <div style={{ marginBottom: 8 }}>A chapter named <b>{dupOf[0].name}</b> already exists for this subject. If the content is the same, select the existing one; if the content is different, create a separate record.</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {dupOf.filter((d) => !linked.includes(d._id)).map((d) => (
              <button key={d._id} type="button" className="btn" onClick={() => { if (!isPicked(d._id)) setPicked((p) => [...p, { _id: d._id, name: d.name }]); setDupOf(null); setNewName(''); }}><Check size={15} />Use existing</button>
            ))}
            <button type="button" className="btn primary" onClick={() => create(true)}>Create separate (different content)</button>
          </div>
        </div>
      )}

      {cfg.marks && (
        <div className="field" style={{ marginTop: 10 }}>
          <label>Marks options (for this combination)</label>
          <input className="input" placeholder="24, 50, 100" value={marks} onChange={(e) => setMarks(e.target.value)} />
          <span className="hint">Separate with commas. Students can choose a paper of any of these total marks.</span>
        </div>
      )}

      <div className="section-label" style={{ marginTop: 14 }}>Selected ({picked.length})</div>
      <div className="chips">
        {picked.length ? picked.map((p) => (
          <span key={p._id} className="badge purple" style={{ cursor: 'pointer' }} title="Click to remove" onClick={() => togglePick(p)}>{p.name} ×</span>
        )) : <span className="muted">Nothing selected yet</span>}
      </div>
    </Modal>
  );
}

/** Names of the chosen parent combination (loaded once for the modal header) */
function SelText({ sel, tab }) {
  const [text, setText] = useState('');
  useEffect(() => {
    (async () => {
      const parts = [];
      const get = async (level, params, id) => {
        const r = await api.get(`${BASE}/options/${level}`, { params });
        return r.data.data.items.find((x) => x._id === id)?.name;
      };
      parts.push(await get('boards', {}, sel.board));
      if (tab !== 'medium') parts.push(await get('mediums', { board: sel.board }, sel.medium));
      if (tab === 'subject' || tab === 'chapter') parts.push(await get('standards', { board: sel.board, medium: sel.medium }, sel.standard));
      if (tab === 'chapter') parts.push(await get('subjects', { board: sel.board, medium: sel.medium, standard: sel.standard }, sel.subject));
      setText(parts.filter(Boolean).join(' · '));
    })().catch(() => {});
  }, [sel, tab]);
  return text || '...';
}

// =====================================================================
// Edit one link: master name (renames everywhere) + link fields (marks / order) + active here
// =====================================================================
function LinkEditModal({ tab, link, onClose, onSaved, toast }) {
  const cfg = CFG[tab];
  const it = link[itemField(tab)];
  const [form, setForm] = useState({ name: it.name, marks: (link.marksOptions || []).join(', '), order: link.order ?? 0, isActive: link.isActive });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    setError('');
    const body = { isActive: form.isActive };
    if (cfg.marks) {
      const m = parseMarks(form.marks);
      if (badMarks(m)) return setError('Marks must be positive whole numbers (e.g. 24, 50, 100)');
      body.marksOptions = m;
    }
    if (cfg.linkOrder) body.order = Number(form.order) || 0;
    setBusy(true);
    try {
      if (form.name.trim() !== it.name) await api.put(`${BASE}/${cfg.master}/${it._id}`, { name: form.name.trim() });
      await api.put(`${BASE}/${cfg.link}/${link._id}`, body);
      toast(`${cfg.label} updated`);
      onSaved();
      onClose();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };

  return (
    <Modal title={`Edit ${cfg.label.toLowerCase()}`} onClose={onClose}
      footer={<>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="submit" form="link-edit" className="btn primary" disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
      </>}>
      <form id="link-edit" onSubmit={save}>
        <ErrorBox>{error}</ErrorBox>
        <div className="field">
          <label>Linked to</label>
          <div><span className="badge blue">{comboText(tab, link)}</span></div>
        </div>
        <div className="field">
          <label>{cfg.label} name</label>
          <input className="input" required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <span className="hint">This is the master record - renaming it changes the name everywhere it is linked.</span>
        </div>
        {cfg.marks && (
          <div className="field">
            <label>Marks options (this combination)</label>
            <input className="input" placeholder="24, 50, 100" value={form.marks} onChange={(e) => setForm({ ...form, marks: e.target.value })} />
          </div>
        )}
        {cfg.linkOrder && (
          <div className="field">
            <label>Order (in this combination)</label>
            <input className="input" type="number" min="0" value={form.order} onChange={(e) => setForm({ ...form, order: e.target.value })} />
            <span className="hint">Lower numbers are shown first.</span>
          </div>
        )}
        <Switch checked={form.isActive} onChange={(v) => setForm({ ...form, isActive: v })} title="Active here" desc="Inactive = hidden in the app for this combination only." />
      </form>
      {tab !== 'medium' && <MoveSection tab={tab} link={link} toast={toast} onMoved={() => { onSaved(); onClose(); }} />}
    </Modal>
  );
}

/** Linked to the wrong place? Move the link (its chapters / subjects come with it) */
function MoveSection({ tab, link, toast, onMoved }) {
  const cfg = CFG[tab];
  const sm = link.subjectMapping || {};
  const start = tab === 'chapter'
    ? { ...EMPTY_SEL, board: sm.board?._id || '', medium: sm.medium?._id || '', standard: sm.standard?._id || '', subject: sm._id || '' }
    : { ...EMPTY_SEL, board: link.board?._id || '', medium: link.medium?._id || '', standard: link.standard?._id || '' };
  const [sel, setSel] = useState(start);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = cfg.parents.every((p) => sel[p]);
  const same = cfg.parents.every((p) => sel[p] === start[p]);
  const what = { standard: 'its subjects and chapters', subject: 'its chapters', chapter: 'its questions' }[tab];

  const move = async () => {
    setError('');
    const body = tab === 'chapter' ? { subjectMapping: sel.subject } : Object.fromEntries(cfg.parents.map((p) => [p, sel[p]]));
    setBusy(true);
    try {
      await api.put(`${BASE}/${cfg.link}/${link._id}/move`, body);
      toast(`${cfg.label} moved`);
      onMoved();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <div style={{ marginTop: 18, borderTop: '1px solid var(--border)', paddingTop: 14 }}>
      <div className="section-label"><Link2 size={14} />Linked to the wrong place? Move it</div>
      <ErrorBox>{error}</ErrorBox>
      <div className="grid-2">
        <CascadeSelect value={sel} onChange={setSel} levels={cfg.parents} autoBoard={false} />
      </div>
      <p className="hint" style={{ margin: '4px 0 10px' }}>The link moves together with {what}. Not possible once a plan, order or student test uses this subject.</p>
      <button type="button" className="btn" disabled={!ready || same || busy} onClick={move}>{busy ? 'Moving...' : 'Move here'}</button>
    </div>
  );
}

// =====================================================================
// "All records" view: the master list
// =====================================================================
function MasterList({ tab, canWrite, reload, bump, onEdit, toast, confirm }) {
  const cfg = CFG[tab];
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [subjects, setSubjects] = useState([]);
  const [subject, setSubject] = useState('');

  useEffect(() => {
    if (tab !== 'chapter') return;
    api.get(`${BASE}/subjects`, { params: { limit: 500 } }).then((r) => setSubjects(r.data.data.items)).catch(() => {});
  }, [tab, reload]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const r = await api.get(`${BASE}/${cfg.master}`, { params: { search, limit: 500, ...(subject ? { subject } : {}) } });
        if (!alive) return;
        setItems(r.data.data.items);
        setTotal(r.data.data.total);
        setError('');
      } catch (e) { if (alive) setError(errMsg(e)); } finally { if (alive) setLoading(false); }
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [cfg.master, search, subject, reload]);

  const toggle = async (it) => {
    try { await api.put(`${BASE}/${cfg.master}/${it._id}`, { isActive: !it.isActive }); toast(it.isActive ? 'Deactivated everywhere' : 'Activated'); bump(); } catch (e) { toast(errMsg(e), 'error'); }
  };
  const remove = async (it) => {
    const ok = await confirm({ title: `Delete ${cfg.label.toLowerCase()} "${it.name}"?`, message: 'This cannot be undone. A record that is linked or used anywhere cannot be deleted - deactivate it instead.', confirmText: 'Delete' });
    if (!ok) return;
    try { await api.delete(`${BASE}/${cfg.master}/${it._id}`); toast(`${cfg.label} deleted`); bump(); } catch (e) { toast(errMsg(e), 'error'); }
  };

  return (
    <div className="card">
      <div className="toolbar">
        <div className="input-icon">
          <Search size={17} />
          <input className="input" placeholder={`Search ${cfg.label.toLowerCase()}s`} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {tab === 'chapter' && (
          <select className="select" style={{ maxWidth: 240 }} value={subject} onChange={(e) => setSubject(e.target.value)}>
            <option value="">All subjects</option>
            {subjects.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
          </select>
        )}
        <span className="muted">{total} record{total === 1 ? '' : 's'}</span>
      </div>
      <ErrorBox>{error}</ErrorBox>
      {loading ? <Loading /> : !items.length ? (
        <Empty icon={Layers} title={search ? 'No match' : `No ${cfg.label.toLowerCase()} yet`} text={cfg.hint} />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{cfg.label} name</th>
                {tab === 'chapter' && <th>Subject</th>}
                {tab === 'board' && <th>Default</th>}
                {cfg.hasOrder && <th>Order</th>}
                <th>{tab === 'board' ? 'Mediums' : 'Linked in'}</th>
                <th>Status</th>
                {canWrite && <th style={{ textAlign: 'right' }}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it._id}>
                  <td><b>{it.name}</b></td>
                  {tab === 'chapter' && <td>{it.subject?.name || '—'}</td>}
                  {tab === 'board' && <td>{it.isDefault ? <span className="badge purple"><Star size={12} />Default</span> : <span className="muted">—</span>}</td>}
                  {cfg.hasOrder && <td>{it.order}</td>}
                  <td>{it.linkCount ? <span className="badge blue">{it.linkCount} {tab === 'board' ? 'linked' : `combination${it.linkCount === 1 ? '' : 's'}`}</span> : <span className="muted">Not linked</span>}</td>
                  <td><StatusBadge active={it.isActive} /></td>
                  {canWrite && (
                    <td>
                      <div className="row-actions">
                        <button className="icon-btn" title="Edit / link" onClick={() => onEdit(it)}><Pencil size={16} /></button>
                        <button className="icon-btn" title={it.isActive ? 'Deactivate everywhere' : 'Activate'} onClick={() => toggle(it)}><Power size={16} /></button>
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
  );
}

// =====================================================================
// Create / edit a master record. Edit also manages where it is linked (e.g. Edit standard -> Board + Medium).
// =====================================================================
function MasterModal({ tab, row, onClose, onSaved, toast, confirm, canWrite }) {
  const cfg = CFG[tab];
  const isEdit = !!row;
  const [form, setForm] = useState({
    name: row?.name || '', isDefault: !!row?.isDefault, order: row?.order || 0, isActive: row ? row.isActive : true,
    subject: row?.subject?._id || '', allowDuplicate: false,
  });
  const [subjects, setSubjects] = useState([]);
  const [error, setError] = useState('');
  const [dup, setDup] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (tab === 'chapter') api.get(`${BASE}/subjects`, { params: { limit: 500 } }).then((r) => setSubjects(r.data.data.items)).catch(() => {});
  }, [tab]);
  const subjectLocked = isEdit && row.linkCount > 0;

  const save = async (e, allowDuplicate = false) => {
    e?.preventDefault();
    setError('');
    const body = { name: form.name.trim(), isActive: form.isActive };
    if (tab === 'board') body.isDefault = form.isDefault;
    if (cfg.hasOrder) body.order = Number(form.order) || 0;
    if (tab === 'chapter') {
      if (!isEdit || form.subject !== row.subject?._id) body.subject = form.subject;
      if (allowDuplicate) body.allowDuplicate = true;
    }
    setBusy(true);
    try {
      if (isEdit) await api.put(`${BASE}/${cfg.master}/${row._id}`, body);
      else await api.post(`${BASE}/${cfg.master}`, body);
      toast(`${cfg.label} ${isEdit ? 'updated' : 'created'}`);
      onSaved();
      onClose();
    } catch (err) {
      if (tab === 'chapter' && err.response?.status === 409 && err.response?.data?.duplicate) setDup(true);
      setError(errMsg(err));
    } finally { setBusy(false); }
  };

  return (
    <Modal title={`${isEdit ? 'Edit' : 'New'} ${cfg.label.toLowerCase()}`} wide={isEdit && tab !== 'board'} onClose={onClose}
      footer={<>
        <button type="button" className="btn" onClick={onClose}>{isEdit ? 'Close' : 'Cancel'}</button>
        {dup && <button type="button" className="btn" disabled={busy} onClick={() => save(null, true)}>Save as separate chapter</button>}
        <button type="submit" form="master-form" className="btn primary" disabled={busy}>{busy ? 'Saving...' : 'Save'}</button>
      </>}>
      <form id="master-form" onSubmit={save}>
        <ErrorBox>{error}</ErrorBox>
        {tab === 'chapter' && (
          <div className="field">
            <label>Subject *</label>
            {subjectLocked
              ? <div><span className="badge blue">{row.subject?.name}</span> <span className="hint">Linked in {row.linkCount} combination(s). To change the subject, remove those links first (below).</span></div>
              : (
                <>
                  <select className="select" required value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })}>
                    <option value="">Select subject</option>
                    {subjects.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
                  </select>
                  {isEdit && <span className="hint">Wrong subject? Pick the right one - the chapter's questions move with it.</span>}
                </>
              )}
          </div>
        )}
        <div className="field">
          <label>{cfg.label} name</label>
          <input className="input" required autoFocus maxLength={100} value={form.name} onChange={(e) => { setForm({ ...form, name: e.target.value }); setDup(false); }} />
          {isEdit && tab !== 'board' && <span className="hint">Renaming changes the name in every combination where it is linked.</span>}
        </div>
        {cfg.hasOrder && (
          <div className="field">
            <label>Order</label>
            <input className="input" type="number" min="0" value={form.order} onChange={(e) => setForm({ ...form, order: e.target.value })} />
            <span className="hint">Lower numbers are shown first.</span>
          </div>
        )}
        {tab === 'board' && (
          <Switch checked={form.isDefault} onChange={(v) => setForm({ ...form, isDefault: v })} title="Default board"
            desc={row?.isDefault ? 'The default board cannot be unset; make another board the default instead.' : 'This board is pre-selected in the app.'} />
        )}
        <Switch checked={form.isActive} onChange={(v) => setForm({ ...form, isActive: v })} title="Active" desc="Inactive records are hidden in the app everywhere they are linked." />
      </form>

      {isEdit && tab !== 'board' && <LinksSection tab={tab} row={row} toast={toast} confirm={confirm} canWrite={canWrite} onChanged={onSaved} />}
      {!isEdit && tab !== 'board' && <p className="hint" style={{ marginTop: 10 }}>After saving, open the record again (or use "Linked to a selection") to link it to {cfg.parents.map((p) => CFG[p].label).join(' + ')}.</p>}
    </Modal>
  );
}

/** Where a master record is linked + "link to another combination" (Board / Medium / Standard selection) */
function LinksSection({ tab, row, toast, confirm, canWrite, onChanged }) {
  const cfg = CFG[tab];
  const [links, setLinks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sel, setSel] = useState(EMPTY_SEL);
  const [marks, setMarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [n, setN] = useState(0);
  // chapter: the combination is chosen by Board + Medium + Standard (the subject is the chapter's own subject)
  const levels = tab === 'chapter' ? ['board', 'medium', 'standard'] : cfg.parents;
  const ready = levels.every((l) => sel[l]);

  useEffect(() => {
    let alive = true;
    api.get(`${BASE}/${cfg.link}`, { params: { [itemField(tab)]: row._id, limit: 500 } })
      .then((r) => { if (alive) { setLinks(r.data.data.items); setError(''); } })
      .catch((e) => alive && setError(errMsg(e)))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [cfg.link, tab, row._id, n]);
  const refresh = () => { setN((x) => x + 1); onChanged(); };

  const add = async () => {
    setError('');
    const body = { [cfg.itemsKey]: [row._id] };
    try {
      if (tab === 'chapter') {
        const r = await api.get(`${BASE}/subject-mappings`, { params: { board: sel.board, medium: sel.medium, standard: sel.standard, subject: row.subject?._id || row.subject } });
        const sm = r.data.data.items[0];
        if (!sm) return setError(`"${row.subject?.name}" is not linked to this Board + Medium + Standard yet. Link the subject first (Subject tab).`);
        body.subjectMapping = sm._id;
      } else {
        levels.forEach((l) => { body[l] = sel[l]; });
      }
      if (cfg.marks) {
        const m = parseMarks(marks);
        if (badMarks(m)) return setError('Marks must be positive whole numbers (e.g. 24, 50, 100)');
        body.marksOptions = m;
      }
      setBusy(true);
      await api.post(`${BASE}/${cfg.link}`, body);
      toast('Linked');
      setMarks('');
      refresh();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };

  const toggle = async (l) => {
    try { await api.put(`${BASE}/${cfg.link}/${l._id}`, { isActive: !l.isActive }); refresh(); } catch (e) { toast(errMsg(e), 'error'); }
  };
  const unlink = async (l) => {
    const ok = await confirm({ title: `Remove the link to ${comboText(tab, l)}?`, message: `The ${cfg.label.toLowerCase()} record is kept.`, confirmText: 'Remove link' });
    if (!ok) return;
    try { await api.delete(`${BASE}/${cfg.link}/${l._id}`); toast('Link removed'); refresh(); } catch (e) { toast(errMsg(e), 'error'); }
  };

  const linkLabel = useMemo(() => levels.map((l) => CFG[l].label).join(' + '), [levels]);

  return (
    <div style={{ marginTop: 18, borderTop: '1px solid var(--border)', paddingTop: 14 }}>
      <div className="section-label"><Link2 size={14} />Linked to ({links.length})</div>
      <ErrorBox>{error}</ErrorBox>
      {loading ? <Loading /> : !links.length ? <p className="muted" style={{ marginBottom: 12 }}>Not linked anywhere yet - it is not shown in the app.</p> : (
        <div className="table-wrap" style={{ marginBottom: 12 }}>
          <table className="table">
            <tbody>
              {links.map((l) => (
                <tr key={l._id}>
                  <td>{comboText(tab, l)}</td>
                  {cfg.marks && <td>{l.marksOptions?.length ? <div className="chips">{l.marksOptions.map((m) => <span key={m} className="badge gray">{m}</span>)}</div> : <span className="muted">no marks</span>}</td>}
                  <td><StatusBadge active={l.isActive} /></td>
                  {canWrite && (
                    <td>
                      <div className="row-actions">
                        <button type="button" className="icon-btn" title={l.isActive ? 'Deactivate here' : 'Activate here'} onClick={() => toggle(l)}><Power size={16} /></button>
                        <button type="button" className="icon-btn danger" title="Remove link" onClick={() => unlink(l)}><Unlink size={16} /></button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canWrite && (
        <>
          <div className="section-label"><Plus size={14} />Link to {linkLabel}</div>
          <div className="grid-3">
            <CascadeSelect value={sel} onChange={setSel} levels={levels} />
          </div>
          {cfg.marks && (
            <div className="field">
              <label>Marks options</label>
              <input className="input" placeholder="24, 50, 100" value={marks} onChange={(e) => setMarks(e.target.value)} />
            </div>
          )}
          <button type="button" className="btn" disabled={!ready || busy} onClick={add}><Link2 size={16} />{busy ? 'Linking...' : 'Link'}</button>
        </>
      )}
    </div>
  );
}
