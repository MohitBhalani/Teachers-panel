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
        {canWrite && mode === 'all' && <button className="btn primary" onClick={() => (tab === 'board' ? setMasterModal({}) : setLinkModal(true))}><Plus size={17} />New {cfg.label.toLowerCase()}</button>}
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
      {linkModal && <AddModal tab={tab} sel={mode === 'linked' ? sel : null} onClose={() => setLinkModal(false)} onSaved={bump} toast={toast} />}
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
            <button className="btn primary" onClick={onAdd}><Plus size={16} />Add {cfg.label.toLowerCase()}</button>
          </div>
        )}
      </div>
      <ErrorBox>{error}</ErrorBox>

      {missing ? (
        <Empty icon={Layers} title={`Select ${CFG[missing].label.toLowerCase()} first`} text={`${cfg.label}s are linked to a ${cfg.parents.map((p) => CFG[p].label).join(' + ')} combination.`} />
      ) : loading ? <Loading /> : !items.length ? (
        <Empty icon={Layers} title={`No ${cfg.label.toLowerCase()} linked here yet`} text={cfg.hint}>
          {canWrite && <button className="btn primary" onClick={onAdd}><Plus size={16} />Add {cfg.label.toLowerCase()}</button>}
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
// Places: every Board / Medium / Standard combination a record can be added to (tick many at once)
// =====================================================================
const placeFields = (tab) => (tab === 'chapter' ? ['subjectMapping'] : CFG[tab].parents);
const placeKey = (tab, obj) => JSON.stringify(Object.fromEntries(placeFields(tab).map((p) => [p, String(obj[p]?._id || obj[p] || '')])));
const keysToTargets = (keys) => keys.map((k) => JSON.parse(k));

/** the place of the "Linked to a selection" filter (pre-ticked when adding from there) */
function presetPlace(tab, sel) {
  if (!sel) return null;
  if (tab === 'chapter') return sel.subject ? placeKey(tab, { subjectMapping: sel.subject }) : null;
  if (CFG[tab].parents.some((p) => !sel[p])) return null;
  return placeKey(tab, sel);
}

/** loads the places of a tab: [{ key, board, medium, label, isActive }] */
async function loadPlaces(tab, subjectMaster) {
  const big = { limit: 500 };
  if (tab === 'medium') {
    const r = await api.get(`${BASE}/boards`, { params: big });
    return r.data.data.items.map((b) => ({ key: placeKey(tab, { board: b._id }), board: b.name, label: b.name, isActive: b.isActive }));
  }
  if (tab === 'standard') {
    const r = await api.get(`${BASE}/board-mediums`, { params: big });
    return r.data.data.items.map((l) => ({ key: placeKey(tab, l), board: l.board.name, medium: l.medium.name, label: l.medium.name, isActive: l.isActive && l.medium.isActive }));
  }
  if (tab === 'subject') {
    const r = await api.get(`${BASE}/standard-mappings`, { params: big });
    return r.data.data.items.map((l) => ({ key: placeKey(tab, l), board: l.board.name, medium: l.medium.name, label: l.standard.name, isActive: l.isActive && l.standard.isActive }));
  }
  if (!subjectMaster) return [];
  const r = await api.get(`${BASE}/subject-mappings`, { params: { ...big, subject: subjectMaster } });
  return r.data.data.items.map((l) => ({ key: placeKey(tab, { subjectMapping: l._id }), board: l.board.name, medium: l.medium.name, label: l.standard.name, isActive: l.isActive }));
}

/** Tick the places: grouped by Board (· Medium), "all" per group, filter by board */
function PlacePicker({ tab, subjectMaster, value, onChange, linkedKeys = [], reloadKey }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [board, setBoard] = useState('');

  useEffect(() => {
    let alive = true;
    setList(null);
    loadPlaces(tab, subjectMaster).then((l) => alive && setList(l)).catch((e) => alive && setError(errMsg(e)));
    return () => { alive = false; };
  }, [tab, subjectMaster, reloadKey]);

  const boards = useMemo(() => [...new Set((list || []).map((p) => p.board))], [list]);
  const shown = (list || []).filter((p) => !board || p.board === board);
  const groups = useMemo(() => {
    const m = new Map();
    for (const p of shown) {
      const g = tab === 'medium' ? 'Boards' : tab === 'standard' ? p.board : [p.board, p.medium].filter(Boolean).join(' · ');
      if (!m.has(g)) m.set(g, []);
      m.get(g).push(p);
    }
    return [...m.entries()];
  }, [shown, tab]);

  const isLinked = (k) => linkedKeys.includes(k);
  const isOn = (k) => value.includes(k);
  const toggle = (k) => onChange(isOn(k) ? value.filter((x) => x !== k) : [...value, k]);
  const setMany = (ps, on) => {
    const ks = ps.map((p) => p.key).filter((k) => !isLinked(k));
    onChange(on ? [...new Set([...value, ...ks])] : value.filter((k) => !ks.includes(k)));
  };

  const parentText = tab === 'chapter' ? 'Board + Medium + Standard' : CFG[tab].parents.map((p) => CFG[p].label).join(' + ');
  if (error) return <ErrorBox>{error}</ErrorBox>;
  if (tab === 'chapter' && !subjectMaster) return <p className="muted">Select the subject first.</p>;
  if (!list) return <Loading />;
  if (!list.length) {
    return (
      <p className="muted">
        {tab === 'chapter' ? 'This subject is not added to any Board + Medium + Standard yet. Add it in the Subject tab first.'
          : `No ${parentText} yet. Create the ${CFG[CFG[tab].parents.at(-1)].label.toLowerCase()} first.`}
      </p>
    );
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
        {tab !== 'medium' && boards.length > 1 && (
          <select className="select" style={{ maxWidth: 200 }} value={board} onChange={(e) => setBoard(e.target.value)}>
            <option value="">All boards</option>
            {boards.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        )}
        <button type="button" className="btn sm" onClick={() => setMany(shown, true)}><Check size={14} />Select all{board ? ` (${board})` : ''}</button>
        <button type="button" className="btn sm" onClick={() => setMany(shown, false)}>Clear</button>
        <span className="muted" style={{ marginLeft: 'auto' }}>{value.length} selected</span>
      </div>
      <div style={{ maxHeight: 260, overflowY: 'auto', display: 'grid', gap: 12 }}>
        {groups.map(([g, ps]) => {
          const free = ps.filter((p) => !isLinked(p.key));
          const allOn = free.length > 0 && free.every((p) => isOn(p.key));
          return (
            <div key={g}>
              {tab !== 'medium' && (
                <label className="muted" style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, fontWeight: 600, marginBottom: 6, cursor: 'pointer' }}>
                  <input type="checkbox" checked={allOn} disabled={!free.length} onChange={() => setMany(ps, !allOn)} />{g}
                </label>
              )}
              <div className="check-list">
                {ps.map((p) => (
                  <label key={p.key} className="check-item" style={isLinked(p.key) ? { opacity: 0.6, cursor: 'default' } : undefined} title={isLinked(p.key) ? 'Already added here' : ''}>
                    <input type="checkbox" checked={isLinked(p.key) || isOn(p.key)} disabled={isLinked(p.key)} onChange={() => toggle(p.key)} />
                    <span>{p.label}</span>
                    {isLinked(p.key) && <span className="badge gray">added</span>}
                    {!p.isActive && <span className="badge gray">inactive</span>}
                  </label>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// =====================================================================
// Add: create a new record (or pick existing ones) and add it to many places in one step
// =====================================================================
function AddModal({ tab, sel, onClose, onSaved, toast }) {
  const cfg = CFG[tab];
  const preset = presetPlace(tab, sel);
  const [mode, setMode] = useState('new'); // new | existing
  const [form, setForm] = useState({ name: '', order: 0, marks: '' });
  const [subject, setSubject] = useState(''); // chapter: master subject
  const [subjects, setSubjects] = useState([]);
  const [placeKeys, setPlaceKeys] = useState(preset ? [preset] : []);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState([]);
  const [picked, setPicked] = useState([]); // [{ _id, name }]
  const [dupOf, setDupOf] = useState(null); // chapter with the same name exists -> ask
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // chapter: the subjects list, and the subject of the pre-selected combination
  useEffect(() => {
    if (tab !== 'chapter') return;
    api.get(`${BASE}/subjects`, { params: { limit: 500 } }).then((r) => setSubjects(r.data.data.items)).catch(() => {});
    if (sel?.subject) {
      api.get(`${BASE}/options/subjects`, { params: { board: sel.board, medium: sel.medium, standard: sel.standard } })
        .then((r) => { const sm = r.data.data.items.find((x) => x._id === sel.subject); if (sm) setSubject(sm.subject); })
        .catch(() => {});
    }
  }, [tab, sel]);

  // existing records (search)
  useEffect(() => {
    if (mode !== 'existing' || (tab === 'chapter' && !subject)) return undefined;
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const r = await api.get(`${BASE}/${cfg.master}`, { params: { search, limit: 100, ...(tab === 'chapter' ? { subject } : {}) } });
        if (alive) setFound(r.data.data.items);
      } catch (e) { if (alive) setError(errMsg(e)); }
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [mode, search, subject, tab, cfg.master]);

  const changeSubject = (v) => { setSubject(v); setPlaceKeys([]); setPicked([]); setDupOf(null); };
  const isPicked = (id) => picked.some((p) => p._id === id);
  const togglePick = (it) => setPicked((p) => (isPicked(it._id) ? p.filter((x) => x._id !== it._id) : [...p, { _id: it._id, name: it.name }]));
  const pickExisting = (items) => { setMode('existing'); setPicked(items.map((it) => ({ _id: it._id, name: it.name }))); setDupOf(null); };

  const marksBody = () => {
    if (!cfg.marks) return {};
    const m = parseMarks(form.marks);
    if (badMarks(m)) throw new Error('Marks must be positive whole numbers (e.g. 24, 50, 100)');
    return m.length ? { marksOptions: m } : {};
  };

  const save = async (allowDuplicate = false) => {
    setError('');
    let extra;
    try { extra = marksBody(); } catch (e) { return setError(e.message); }
    const targets = keysToTargets(placeKeys);
    setBusy(true);
    try {
      if (mode === 'new') {
        const body = { name: form.name.trim(), ...extra };
        if (!body.name) throw new Error(`Enter the ${cfg.label.toLowerCase()} name`);
        if (cfg.hasOrder) body.order = Number(form.order) || 0;
        if (tab === 'chapter') { body.subject = subject; if (allowDuplicate) body.allowDuplicate = true; }
        if (targets.length) body.links = targets;
        const r = await api.post(`${BASE}/${cfg.master}`, body);
        toast(r.data.message);
      } else {
        if (!picked.length) throw new Error(`Select at least one ${cfg.label.toLowerCase()}`);
        if (!targets.length) throw new Error('Select at least one place to add it to');
        const r = await api.post(`${BASE}/${cfg.link}`, { targets, [cfg.itemsKey]: picked.map((p) => p._id), ...extra });
        toast(r.data.message);
      }
      onSaved();
      onClose();
    } catch (e) {
      const ex = e.response?.data?.existing;
      if (mode === 'new' && e.response?.status === 409 && ex?.length) {
        if (tab === 'chapter') setDupOf(ex);
        else {
          pickExisting([ex[0]]);
          setError(`"${ex[0].name}" already exists, so it was selected instead of creating it again. Press "Add" to add it to the selected places.`);
        }
      } else setError(e.response ? errMsg(e) : e.message);
    } finally { setBusy(false); }
  };

  const where = tab === 'chapter' ? 'Board + Medium + Standard' : cfg.parents.map((p) => CFG[p].label).join(' + ');
  const canSave = (tab !== 'chapter' || subject) && (mode === 'new' ? form.name.trim() : picked.length && placeKeys.length);
  const n = placeKeys.length;

  return (
    <Modal title={`Add ${cfg.label.toLowerCase()}`} wide onClose={onClose}
      footer={<>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" disabled={busy || !canSave} onClick={() => save()}>
          {busy ? 'Saving...' : mode === 'new' ? (n ? `Create & add to ${n} place${n === 1 ? '' : 's'}` : 'Create') : `Add to ${n} place${n === 1 ? '' : 's'}`}
        </button>
      </>}>
      <ErrorBox>{error}</ErrorBox>

      {tab === 'chapter' && (
        <div className="field">
          <label>Subject *</label>
          <select className="select" value={subject} onChange={(e) => changeSubject(e.target.value)}>
            <option value="">Select subject</option>
            {subjects.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
          </select>
        </div>
      )}

      <div className="seg" style={{ marginBottom: 12 }}>
        <button type="button" className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}><Plus size={14} style={{ verticalAlign: -2, marginRight: 6 }} />New {cfg.label.toLowerCase()}</button>
        <button type="button" className={mode === 'existing' ? 'on' : ''} onClick={() => setMode('existing')}><Library size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Use existing</button>
      </div>

      {mode === 'new' ? (
        <div className={cfg.hasOrder ? 'grid-2' : ''}>
          <div className="field">
            <label>{cfg.label} name *</label>
            <input className="input" autoFocus maxLength={100} value={form.name} placeholder={{ medium: 'e.g. English', standard: 'e.g. 10th', subject: 'e.g. Science', chapter: 'e.g. Light' }[tab]}
              onChange={(e) => { setForm({ ...form, name: e.target.value }); setDupOf(null); }} />
          </div>
          {cfg.hasOrder && (
            <div className="field">
              <label>Order</label>
              <input className="input" type="number" min="0" value={form.order} onChange={(e) => setForm({ ...form, order: e.target.value })} />
            </div>
          )}
        </div>
      ) : (
        <div className="field">
          <div className="input-icon" style={{ marginBottom: 10 }}>
            <Search size={17} />
            <input className="input" placeholder={`Search ${cfg.label.toLowerCase()}s`} value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="check-list" style={{ maxHeight: 180, overflowY: 'auto' }}>
            {tab === 'chapter' && !subject ? <span className="muted">Select the subject first.</span>
              : !found.length ? <span className="muted">No match.</span>
                : found.map((it) => (
                  <label key={it._id} className="check-item">
                    <input type="checkbox" checked={isPicked(it._id)} onChange={() => togglePick(it)} />
                    <span>{it.name}</span>
                    {!it.isActive && <span className="badge gray">inactive</span>}
                  </label>
                ))}
          </div>
        </div>
      )}

      {dupOf && (
        <div className="alert info" style={{ display: 'block' }}>
          <div style={{ marginBottom: 8 }}>A chapter named <b>{dupOf[0].name}</b> already exists for this subject. Same content? Use the existing one. Different content? Create a separate chapter.</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={() => pickExisting([dupOf[0]])}><Check size={15} />Use existing</button>
            <button type="button" className="btn primary" onClick={() => save(true)}>Create separate (different content)</button>
          </div>
        </div>
      )}

      <div className="section-label" style={{ marginTop: 6 }}><Link2 size={14} />Add to which {where}? (select one or more)</div>
      <PlacePicker tab={tab} subjectMaster={subject} value={placeKeys} onChange={setPlaceKeys} />

      {cfg.marks && (
        <div className="field" style={{ marginTop: 12 }}>
          <label>Marks options (for the selected places)</label>
          <input className="input" placeholder="24, 50, 100" value={form.marks} onChange={(e) => setForm({ ...form, marks: e.target.value })} />
          <span className="hint">Separate with commas. Can be changed later per place.</span>
        </div>
      )}
      {mode === 'new' && !n && <p className="hint" style={{ marginTop: 10 }}>No place selected - the {cfg.label.toLowerCase()} is created but not shown in the app until it is added somewhere.</p>}
    </Modal>
  );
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
    </Modal>
  );
}

/** Where a master record is linked + add it to more places (tick many) */
function LinksSection({ tab, row, toast, confirm, canWrite, onChanged }) {
  const cfg = CFG[tab];
  const [links, setLinks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [keys, setKeys] = useState([]);
  const [marks, setMarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [n, setN] = useState(0);
  const subjectMaster = tab === 'chapter' ? String(row.subject?._id || row.subject || '') : null;

  useEffect(() => {
    let alive = true;
    api.get(`${BASE}/${cfg.link}`, { params: { [itemField(tab)]: row._id, limit: 500 } })
      .then((r) => { if (alive) { setLinks(r.data.data.items); setError(''); } })
      .catch((e) => alive && setError(errMsg(e)))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [cfg.link, tab, row._id, n]);
  const refresh = () => { setN((x) => x + 1); onChanged(); };
  const linkedKeys = links.map((l) => (tab === 'chapter' ? placeKey(tab, { subjectMapping: l.subjectMapping?._id }) : placeKey(tab, l)));

  const add = async () => {
    setError('');
    const body = { targets: keysToTargets(keys), [cfg.itemsKey]: [row._id] };
    if (cfg.marks) {
      const m = parseMarks(marks);
      if (badMarks(m)) return setError('Marks must be positive whole numbers (e.g. 24, 50, 100)');
      body.marksOptions = m;
    }
    setBusy(true);
    try {
      const r = await api.post(`${BASE}/${cfg.link}`, body);
      toast(r.data.message);
      setKeys([]);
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

  return (
    <div style={{ marginTop: 18, borderTop: '1px solid var(--border)', paddingTop: 14 }}>
      <div className="section-label"><Link2 size={14} />Added to ({links.length})</div>
      <ErrorBox>{error}</ErrorBox>
      {loading ? <Loading /> : !links.length ? <p className="muted" style={{ marginBottom: 12 }}>Not added anywhere yet - it is not shown in the app.</p> : (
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

      {canWrite && !loading && (
        <>
          <div className="section-label"><Plus size={14} />Add to more places</div>
          <PlacePicker tab={tab} subjectMaster={subjectMaster} value={keys} onChange={setKeys} linkedKeys={linkedKeys} reloadKey={n} />
          {cfg.marks && (
            <div className="field" style={{ marginTop: 10 }}>
              <label>Marks options</label>
              <input className="input" placeholder="24, 50, 100" value={marks} onChange={(e) => setMarks(e.target.value)} />
            </div>
          )}
          <button type="button" className="btn" style={{ marginTop: 10 }} disabled={!keys.length || busy} onClick={add}><Link2 size={16} />{busy ? 'Adding...' : `Add to ${keys.length || ''} place${keys.length === 1 ? '' : 's'}`}</button>
        </>
      )}
    </div>
  );
}
