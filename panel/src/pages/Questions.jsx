import { useCallback, useEffect, useState } from 'react';
import {
  Plus, Search, Pencil, Trash2, Eye, HelpCircle, FileSpreadsheet, Check, X, Info, Lock, Image as ImageIcon, ArrowRight,
} from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../store/AuthContext';
import Modal from '../components/Modal';
import CascadeSelect from '../components/CascadeSelect';
import ImportQuestions from '../components/ImportQuestions';
import ImageField from '../components/ImageField';
import { useToast, useConfirm } from '../components/UIProvider';
import { PageHead, Empty, Loading, ErrorBox, errMsg, Switch } from '../components/common';

const TYPES = {
  MCQ: { label: 'MCQ', desc: '1 correct + 3 wrong', badge: 'purple' },
  FILL_BLANK: { label: 'Fill in the blanks', desc: '1 correct + 3 wrong', badge: 'blue' },
  TRUE_FALSE: { label: 'True / False', desc: 'True or False', badge: 'orange' },
  MATCH: { label: 'Match the following', desc: 'Pairs + extra options', badge: 'green' },
};

const emptyChain = { board: '', standard: '', medium: '', subject: '', chapter: '' };
const blankPairs = () => [{ item: '', answer: '' }, { item: '', answer: '' }];
const emptyForm = () => ({ type: 'MCQ', text: '', correct: '', wrong: ['', '', ''], tf: 'True', pairs: blankPairs(), extras: [''], isActive: true, image: null });

const norm = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const fmtDate = (d) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

export default function Questions() {
  const { refreshUser, can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const canCreate = can('questions.create');
  const canImport = can('questions.import');
  const canEdit = can('questions.edit');
  const canDelete = can('questions.delete');

  // list state
  const [data, setData] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [chainF, setChainF] = useState(emptyChain);
  const [typeF, setTypeF] = useState('');
  const [mine, setMine] = useState(false);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const limit = 10;

  // modal state
  const [modal, setModal] = useState(null); // { mode: 'create' | 'edit', id? }
  const [chain, setChain] = useState(emptyChain);
  const [form, setForm] = useState(emptyForm());
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState(null);
  const [importing, setImporting] = useState(false);

  useEffect(() => { refreshUser(); }, [refreshUser]);

  useEffect(() => {
    const t = setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = { page, limit };
      ['board', 'standard', 'medium', 'subject', 'chapter'].forEach((k) => { if (chainF[k]) params[k] = chainF[k]; });
      if (typeF) params.type = typeF;
      if (mine) params.mine = true;
      if (debounced) params.search = debounced;
      const r = await api.get('/panel/questions', { params });
      setData(r.data.data);
      setError('');
    } catch (e) { setError(errMsg(e)); } finally { setLoading(false); }
  }, [page, chainF, typeF, mine, debounced]);

  useEffect(() => { load(); }, [load]);

  const changeChain = (v) => { setChainF(v); setPage(1); };

  // ---------- form helpers ----------
  const openCreate = () => {
    // if a chapter filter is selected, pre-select it (faster entry)
    setChain({ ...emptyChain, ...chainF });
    setForm(emptyForm());
    setFormError('');
    setModal({ mode: 'create' });
  };

  const openEdit = (q) => {
    setChain({ board: q.board?._id || '', standard: q.standard?._id || '', medium: q.medium?._id || '', subject: q.subject?._id || '', chapter: q.chapter?._id || '' });
    const f = emptyForm();
    f.type = q.type;
    f.text = q.text;
    f.isActive = q.isActive;
    f.image = q.imageUrl ? { url: q.imageUrl, publicId: q.imagePublicId } : null;
    if (q.type === 'MATCH') {
      f.pairs = q.pairs.map((p) => ({ item: p.item, answer: p.answer }));
      f.extras = q.extraOptions.length ? [...q.extraOptions] : [''];
    } else if (q.type === 'TRUE_FALSE') {
      f.tf = q.correctAnswer;
    } else {
      f.correct = q.correctAnswer;
      f.wrong = [...q.wrongAnswers, '', '', ''].slice(0, 3);
    }
    setForm(f);
    setFormError('');
    setModal({ mode: 'edit', id: q._id });
  };

  const setWrong = (i, v) => setForm((f) => ({ ...f, wrong: f.wrong.map((w, idx) => (idx === i ? v : w)) }));
  const setPair = (i, k, v) => setForm((f) => ({ ...f, pairs: f.pairs.map((p, idx) => (idx === i ? { ...p, [k]: v } : p)) }));
  const setExtra = (i, v) => setForm((f) => ({ ...f, extras: f.extras.map((x, idx) => (idx === i ? v : x)) }));

  const validate = () => {
    if (!chain.chapter) return 'Select the board, standard, medium, subject and chapter';
    if (form.text.trim().length < 3) return 'Question text must be at least 3 characters';
    if (form.type === 'MATCH') {
      if (form.pairs.length < 2) return 'Add at least 2 pairs';
      if (form.pairs.some((p) => !p.item.trim() || !p.answer.trim())) return 'Fill in both the item and its answer for every pair';
      if (new Set(form.pairs.map((p) => norm(p.item))).size !== form.pairs.length) return 'All items must be different';
      const options = [...form.pairs.map((p) => p.answer), ...form.extras.filter((x) => x.trim())].map(norm);
      if (new Set(options).size !== options.length) return 'All options (answers and extra options) must be different';
    } else if (form.type !== 'TRUE_FALSE') {
      const all = [form.correct, ...form.wrong].map((s) => s.trim());
      if (all.some((s) => !s)) return 'Fill in the correct answer and all 3 wrong answers';
      if (new Set(all.map(norm)).size !== all.length) return 'All answers must be different';
    }
    return '';
  };

  const save = async (e) => {
    e.preventDefault();
    const msg = validate();
    if (msg) return setFormError(msg);
    setFormError('');
    setBusy(true);
    const body = {
      type: form.type, text: form.text.trim(), chapter: chain.chapter, subject: chain.subject || undefined, isActive: form.isActive,
      image: form.image, // object | null (on edit, null removes the image)
    };
    if (form.type === 'MATCH') {
      body.pairs = form.pairs.map((p) => ({ item: p.item.trim(), answer: p.answer.trim() }));
      body.extraOptions = form.extras.map((x) => x.trim()).filter(Boolean);
    } else if (form.type === 'TRUE_FALSE') {
      body.correctAnswer = form.tf;
    } else {
      body.correctAnswer = form.correct.trim();
      body.wrongAnswers = form.wrong.map((w) => w.trim());
    }
    try {
      if (modal.mode === 'create') {
        await api.post('/panel/questions', body);
        toast('Question added');
      } else {
        await api.put(`/panel/questions/${modal.id}`, body);
        toast('Question updated');
      }
      setModal(null);
      load();
    } catch (err) { setFormError(errMsg(err)); } finally { setBusy(false); }
  };

  const remove = async (q) => {
    const ok = await confirm({ title: 'Delete this question?', message: 'This question will be deleted permanently. This cannot be undone.', confirmText: 'Delete' });
    if (!ok) return;
    try { await api.delete(`/panel/questions/${q._id}`); toast('Question deleted'); load(); } catch (err) { toast(errMsg(err), 'error'); }
  };

  const pages = Math.max(1, Math.ceil(data.total / limit));
  const hasFilter = !!(chainF.board || chainF.standard || chainF.medium || chainF.subject || chainF.chapter || typeF || mine || debounced);

  return (
    <div>
      <PageHead title="Question Bank" subtitle="Create, edit and manage questions chapter by chapter. Every question is worth 1 mark.">
        {canImport && <button className="btn" onClick={() => setImporting(true)}><FileSpreadsheet size={17} />Import Excel</button>}
        {canCreate && <button className="btn primary" onClick={openCreate}><Plus size={17} />Add question</button>}
      </PageHead>

      {!canEdit && !canDelete && (
        <div className="alert info"><Info size={18} /><span>You cannot edit or delete questions. Ask the Super Admin if you need that permission.</span></div>
      )}
      <ErrorBox>{error}</ErrorBox>

      <div className="card">
        <div className="filters">
          <CascadeSelect value={chainF} onChange={changeChain} autoBoard={false} optionalLevels={['board', 'standard', 'medium', 'subject', 'chapter']} />
          <div className="field">
            <label>Type</label>
            <select className="select" value={typeF} onChange={(e) => { setTypeF(e.target.value); setPage(1); }}>
              <option value="">All types</option>
              {Object.entries(TYPES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
            </select>
          </div>
        </div>
        <div className="toolbar">
          <div className="input-icon">
            <Search size={17} />
            <input className="input" placeholder="Search question text" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <label className="seg" style={{ cursor: 'pointer', padding: '6px 12px', gap: 8, alignItems: 'center' }}>
            <input type="checkbox" checked={mine} onChange={(e) => { setMine(e.target.checked); setPage(1); }} /> My questions
          </label>
          <span className="muted" style={{ marginLeft: 'auto' }}>{data.total} question{data.total === 1 ? '' : 's'}</span>
        </div>

        {loading ? <Loading /> : !data.items.length ? (
          <Empty icon={HelpCircle} title="No questions found" text={hasFilter ? 'Try changing the filters.' : 'Add your first question.'}>
            {!hasFilter && canCreate && <button className="btn primary" onClick={openCreate}><Plus size={16} />Add question</button>}
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Question</th><th>Type</th><th>Correct answer</th><th>Added by</th><th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
              <tbody>
                {data.items.map((q) => (
                  <tr key={q._id}>
                    <td>
                      <div className="q-text" title={q.text}>{q.imageUrl && <ImageIcon size={14} className="q-img-ico" title="Has an image" />}{q.text}</div>
                      <div className="path">{[q.board?.name, q.medium?.name, q.standard?.name, q.subject?.name, q.chapter?.name].filter(Boolean).join(' › ')}{q.combinations > 1 && <span className="badge gray" style={{ marginLeft: 6 }} title="This chapter is shared by several combinations">+{q.combinations - 1} more</span>}</div>
                    </td>
                    <td><span className={`badge ${TYPES[q.type].badge}`}>{TYPES[q.type].label}</span></td>
                    <td style={{ maxWidth: 150 }}>
                      <span className="badge green" style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', display: 'inline-block' }}>
                        {q.type === 'MATCH' ? `${q.pairs.length} pairs` : q.correctAnswer}
                      </span>
                    </td>
                    <td className="muted">{q.createdBy?.name || '—'}<div className="path">{fmtDate(q.createdAt)}</div></td>
                    <td>
                      <div className="row-actions">
                        <button className="icon-btn" title="View" onClick={() => setView(q)}><Eye size={16} /></button>
                        <button className="icon-btn" disabled={!canEdit} title={canEdit ? 'Edit' : 'No edit permission'} onClick={() => openEdit(q)}>
                          {canEdit ? <Pencil size={16} /> : <Lock size={15} />}
                        </button>
                        <button className="icon-btn danger" disabled={!canDelete} title={canDelete ? 'Delete' : 'No delete permission'} onClick={() => remove(q)}>
                          {canDelete ? <Trash2 size={16} /> : <Lock size={15} />}
                        </button>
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

      {/* ---------- Add / Edit ---------- */}
      {modal && (
        <Modal
          wide
          title={modal.mode === 'create' ? 'Add question' : 'Edit question'}
          onClose={() => setModal(null)}
          footer={<>
            <button type="button" className="btn" onClick={() => setModal(null)}>Cancel</button>
            <button type="submit" form="q-form" className="btn primary" disabled={busy}>{busy ? 'Saving...' : modal.mode === 'create' ? 'Add question' : 'Save changes'}</button>
          </>}
        >
          <form id="q-form" onSubmit={save} noValidate>
            <ErrorBox>{formError}</ErrorBox>

            <div className="section-label">Where does it belong?</div>
            <div className="grid-2">
              <CascadeSelect value={chain} onChange={setChain} required activeOnly={modal.mode === 'create'} />
            </div>

            <div className="section-label">Question type</div>
            <div className="type-pick">
              {Object.entries(TYPES).map(([k, t]) => (
                <button type="button" key={k} className={form.type === k ? 'on' : ''} onClick={() => setForm({ ...form, type: k })}>
                  <b>{t.label}</b><small>{t.desc}</small>
                </button>
              ))}
            </div>

            <div className="field">
              <label>{form.type === 'MATCH' ? 'Instruction *' : 'Question *'}</label>
              <textarea className="textarea" maxLength={2000} value={form.text}
                placeholder={form.type === 'FILL_BLANK' ? 'The capital of Gujarat is ______.' : form.type === 'MATCH' ? 'Match the following' : 'Type the question...'}
                onChange={(e) => setForm({ ...form, text: e.target.value })} />
              {form.type === 'FILL_BLANK' && <span className="hint">Use ______ (underscores) for the blank.</span>}
            </div>

            <ImageField image={form.image} onChange={(image) => setForm((f) => ({ ...f, image }))} onError={setFormError} />

            <div className="section-label">{form.type === 'MATCH' ? 'Pairs' : 'Answers'}</div>
            {form.type === 'TRUE_FALSE' && (
              <div className="field">
                <label>Correct answer *</label>
                <div className="tf-pick">
                  {['True', 'False'].map((v) => (
                    <button type="button" key={v} className={form.tf === v ? 'on' : ''} onClick={() => setForm({ ...form, tf: v })}>{v}</button>
                  ))}
                </div>
              </div>
            )}

            {(form.type === 'MCQ' || form.type === 'FILL_BLANK') && (
              <>
                <div className="opt-row">
                  <span className="tag ok"><Check size={16} /></span>
                  <input className="input" placeholder="Correct answer" value={form.correct} onChange={(e) => setForm({ ...form, correct: e.target.value })} />
                </div>
                {form.wrong.map((w, i) => (
                  <div className="opt-row" key={i}>
                    <span className="tag no"><X size={15} /></span>
                    <input className="input" placeholder={`Wrong answer ${i + 1}`} value={w} onChange={(e) => setWrong(i, e.target.value)} />
                  </div>
                ))}
              </>
            )}

            {form.type === 'MATCH' && (
              <>
                <p className="hint muted" style={{ marginBottom: 10 }}>
                  Write each item and its correct answer. Students match every item with one option and each option can be used only once.
                  Extra options (below) match nothing and make the question harder.
                </p>
                {form.pairs.map((p, i) => (
                  <div className="opt-row" key={i}>
                    <span className="tag ok">{i + 1}</span>
                    <input className="input" placeholder="Item" value={p.item} onChange={(e) => setPair(i, 'item', e.target.value)} />
                    <ArrowRight size={16} className="muted" style={{ flex: 'none' }} />
                    <input className="input" placeholder="Its correct answer" value={p.answer} onChange={(e) => setPair(i, 'answer', e.target.value)} />
                    <button type="button" className="icon-btn danger" title="Remove pair" disabled={form.pairs.length <= 2}
                      onClick={() => setForm((f) => ({ ...f, pairs: f.pairs.filter((_, idx) => idx !== i) }))}><Trash2 size={15} /></button>
                  </div>
                ))}
                <button type="button" className="btn" disabled={form.pairs.length >= 10} onClick={() => setForm((f) => ({ ...f, pairs: [...f.pairs, { item: '', answer: '' }] }))}><Plus size={15} />Add pair</button>

                <div className="section-label" style={{ marginTop: 18 }}>Extra options (wrong, optional)</div>
                {form.extras.map((x, i) => (
                  <div className="opt-row" key={i}>
                    <span className="tag no"><X size={15} /></span>
                    <input className="input" placeholder="Extra option" value={x} onChange={(e) => setExtra(i, e.target.value)} />
                    <button type="button" className="icon-btn danger" title="Remove" onClick={() => setForm((f) => ({ ...f, extras: f.extras.length > 1 ? f.extras.filter((_, idx) => idx !== i) : [''] }))}><Trash2 size={15} /></button>
                  </div>
                ))}
                <button type="button" className="btn" disabled={form.extras.length >= 10} onClick={() => setForm((f) => ({ ...f, extras: [...f.extras, ''] }))}><Plus size={15} />Add extra option</button>
              </>
            )}
            {form.type !== 'TRUE_FALSE' && form.type !== 'MATCH' && (
              <span className="hint muted">Students see the answers in random order, so the correct answer is not always first.</span>
            )}
            {form.type === 'MATCH' && <p className="hint muted" style={{ marginTop: 10 }}>The options are shown to students in random order.</p>}

            <div style={{ marginTop: 16 }}>
              <Switch checked={form.isActive} onChange={(v) => setForm({ ...form, isActive: v })} title="Active" desc="Inactive questions are hidden in the student app." />
            </div>
          </form>
        </Modal>
      )}

      {/* ---------- Excel import ---------- */}
      {importing && <ImportQuestions initialChain={chainF} onClose={() => setImporting(false)} onDone={() => { setPage(1); load(); }} />}

      {/* ---------- View ---------- */}
      {view && (
        <Modal
          wide
          title="Question details"
          onClose={() => setView(null)}
          footer={<>
            {canEdit && <button className="btn" onClick={() => { const q = view; setView(null); openEdit(q); }}><Pencil size={15} />Edit</button>}
            <button className="btn primary" onClick={() => setView(null)}>Close</button>
          </>}
        >
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <span className={`badge ${TYPES[view.type].badge}`}>{TYPES[view.type].label}</span>
            <span className="badge gray">1 mark</span>
            <span className={`badge ${view.isActive ? 'green' : 'gray'}`}>{view.isActive ? 'Active' : 'Inactive'}</span>
          </div>
          <h3 style={{ fontSize: 18, lineHeight: 1.4, marginBottom: 6 }}>{view.text}</h3>
          {view.imageUrl && <a href={view.imageUrl} target="_blank" rel="noreferrer"><img className="q-image" src={view.imageUrl} alt="Question" /></a>}
          <p className="muted" style={{ marginBottom: 18 }}>
            {[view.board?.name, view.medium?.name, view.standard?.name, view.subject?.name, view.chapter?.name].filter(Boolean).join(' › ')}{view.combinations > 1 && ` (shared chapter: used in ${view.combinations} combinations)`}
          </p>

          {view.type === 'MATCH' ? (
            <>
              <div className="section-label">Pairs</div>
              {view.pairs.map((p, i) => (
                <div key={p.itemId} className="view-opt ok">
                  <span className="tag ok" style={{ width: 26, height: 26, borderRadius: 8, display: 'grid', placeItems: 'center' }}>{i + 1}</span>
                  <span style={{ flex: 1 }}>{p.item}</span>
                  <ArrowRight size={15} />
                  <span style={{ flex: 1, fontWeight: 600 }}>{p.answer}</span>
                </div>
              ))}
              {view.extraOptions.length > 0 && (
                <>
                  <div className="section-label" style={{ marginTop: 14 }}>Extra options (wrong)</div>
                  {view.extraOptions.map((x) => (
                    <div key={x} className="view-opt">
                      <span className="tag no" style={{ width: 26, height: 26, borderRadius: 8, display: 'grid', placeItems: 'center' }}><X size={14} /></span>
                      <span style={{ flex: 1 }}>{x}</span>
                    </div>
                  ))}
                </>
              )}
            </>
          ) : (
            <>
              <div className="section-label">Options</div>
              {view.options.map((o) => {
                const ok = o._id === view.correctOptionId;
                return (
                  <div key={o._id} className={`view-opt ${ok ? 'ok' : ''}`}>
                    <span className={`tag ${ok ? 'ok' : 'no'}`} style={{ width: 26, height: 26, borderRadius: 8, display: 'grid', placeItems: 'center' }}>{ok ? <Check size={15} /> : <X size={14} />}</span>
                    <span style={{ flex: 1 }}>{o.text}</span>
                    {ok && <span className="badge green">Correct</span>}
                  </div>
                );
              })}
            </>
          )}
          <p className="muted" style={{ marginTop: 14, fontSize: 12.5 }}>
            Added by {view.createdBy?.name || '—'} on {fmtDate(view.createdAt)}
          </p>
        </Modal>
      )}
    </div>
  );
}
