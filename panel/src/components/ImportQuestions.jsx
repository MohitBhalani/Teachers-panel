import { useEffect, useRef, useState } from 'react';
import { Download, UploadCloud, FileSpreadsheet, CheckCircle2, AlertTriangle, X } from 'lucide-react';
import api from '../services/api';
import Modal from './Modal';
import CascadeSelect from './CascadeSelect';
import { ErrorBox, errMsg } from './common';
import { useToast } from './UIProvider';

const emptyChain = { board: '', standard: '', medium: '', subject: '', chapter: '' };
const SHOW_ERRORS = 100;

export default function ImportQuestions({ initialChain, onClose, onDone }) {
  const toast = useToast();
  const [chain, setChain] = useState({ ...emptyChain, ...initialChain });
  const [file, setFile] = useState(null);
  const [check, setCheck] = useState(null); // validation (dry-run) result
  const [done, setDone] = useState(null); // final import result
  const [busy, setBusy] = useState(''); // '' | 'checking' | 'importing'
  const [error, setError] = useState('');
  const [drag, setDrag] = useState(false);
  const reqId = useRef(0);
  const inputRef = useRef(null);

  const send = (dryRun) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('chapter', chain.chapter);
    fd.append('dryRun', dryRun ? 'true' : 'false');
    return api.post('/panel/questions/import', fd);
  };

  // validate automatically (dry run) once a file and a chapter are chosen
  useEffect(() => {
    setCheck(null);
    setError('');
    if (!file || !chain.chapter || done) return undefined;
    const id = ++reqId.current;
    setBusy('checking');
    send(true)
      .then((r) => { if (id === reqId.current) setCheck(r.data.data); })
      .catch((e) => { if (id === reqId.current) setError(errMsg(e)); })
      .finally(() => { if (id === reqId.current) setBusy(''); });
    return () => { reqId.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, chain.chapter]);

  const downloadTemplate = async () => {
    try {
      const r = await api.get('/panel/questions/import/template', { responseType: 'blob' });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = url; a.download = 'questions-template.xlsx';
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch (e) { toast(errMsg(e), 'error'); }
  };

  const pick = (f) => {
    if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) return setError('Please select an .xlsx file (use the template)');
    if (f.size > 5 * 1024 * 1024) return setError('File must be smaller than 5MB');
    setError('');
    setFile(f);
  };

  const doImport = async () => {
    setBusy('importing');
    setError('');
    try {
      const r = await send(false);
      setDone(r.data.data);
      toast(`${r.data.data.importedCount} question(s) imported`);
      onDone();
    } catch (e) {
      // 422 = the file has errors (nothing was imported): show them
      const data = e.response?.data?.data;
      if (e.response?.status === 422 && data) setCheck(data);
      setError(errMsg(e));
    } finally { setBusy(''); }
  };

  const result = done || check;
  const errors = result?.errors || [];
  const hasErrors = !!check && check.errorCount > 0;
  const canImport = !!check && check.errorCount === 0 && check.validCount > 0 && busy === '';

  return (
    <Modal
      wide
      title="Import questions from Excel"
      onClose={onClose}
      footer={done ? (
        <button className="btn primary" onClick={onClose}>Close</button>
      ) : (
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!canImport} onClick={doImport}>
            {busy === 'importing' ? 'Importing...' : check && !hasErrors ? `Import ${check.validCount} question${check.validCount === 1 ? '' : 's'}` : 'Import'}
          </button>
        </>
      )}
    >
      <ErrorBox>{error}</ErrorBox>

      {!done && (
        <>
          <div className="alert info" style={{ alignItems: 'center' }}>
            <FileSpreadsheet size={18} />
            <span style={{ flex: 1 }}>Use the fixed template (one sheet for MCQ, Fill blank, True/False and <b>Match the following</b> - a match row has 2 items and 3 options; see the Instructions sheet). Every field is required and the file is imported only if <b>all rows are correct</b>.</span>
            <button type="button" className="btn" onClick={downloadTemplate}><Download size={15} />Download template</button>
          </div>

          <div className="section-label">1. Which chapter will these questions be added to?</div>
          <div className="grid-2">
            <CascadeSelect value={chain} onChange={setChain} required activeOnly />
          </div>

          <div className="section-label">2. Upload the Excel file</div>
          <div
            className={`dropzone ${drag ? 'drag' : ''}`}
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]); }}
          >
            <input ref={inputRef} type="file" accept=".xlsx" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
            {file ? (
              <div className="file-chip">
                <FileSpreadsheet size={22} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}>{file.name}</b>
                  <small className="muted">{(file.size / 1024).toFixed(1)} KB · click to change</small>
                </div>
                <button type="button" className="icon-btn" title="Remove" onClick={(e) => { e.stopPropagation(); setFile(null); }}><X size={16} /></button>
              </div>
            ) : (
              <>
                <UploadCloud size={30} />
                <b>Click to choose or drag & drop</b>
                <small className="muted">.xlsx only · max 500 questions · 5MB</small>
              </>
            )}
          </div>
          {file && !chain.chapter && <p className="muted" style={{ marginTop: 10 }}>Select a chapter above to validate the file.</p>}
        </>
      )}

      {busy === 'checking' && <div className="loading"><span className="spinner" /></div>}

      {result && busy !== 'checking' && (
        <div style={{ marginTop: 18 }}>
          <div className="section-label">{done ? 'Import result' : '3. Validation result'}</div>
          <div className="import-stats">
            <div className="istat"><b>{result.totalRows}</b><span>Rows found</span></div>
            <div className="istat ok"><b>{done ? result.importedCount : result.validCount}</b><span>{done ? 'Imported' : 'Correct rows'}</span></div>
            <div className={`istat ${result.errorCount ? 'bad' : ''}`}><b>{result.errorCount}</b><span>Rows with errors</span></div>
          </div>

          {!done && !hasErrors && check?.validCount > 0 && (
            <div className="alert info"><CheckCircle2 size={18} /><span>All rows are correct. Click the Import button.</span></div>
          )}
          {!done && hasErrors && (
            <div className="alert error">
              <AlertTriangle size={18} />
              <span><b>The file cannot be imported.</b> Fix every error below in your Excel file and upload it again. No question is imported unless all rows are correct.</span>
            </div>
          )}
          {done && <div className="alert info"><CheckCircle2 size={18} /><span>All {done.importedCount} questions were imported successfully.</span></div>}

          {errors.length > 0 && (
            <>
              <div className="section-label" style={{ marginTop: 14 }}>Errors to fix</div>
              <div className="err-table">
                <table className="table">
                  <thead><tr><th style={{ width: 70 }}>Row</th><th>Question</th><th>Problem</th></tr></thead>
                  <tbody>
                    {errors.slice(0, SHOW_ERRORS).map((e, i) => (
                      <tr key={i}>
                        <td><span className="badge red">{e.row}</span></td>
                        <td className="muted">{e.question || '—'}</td>
                        <td>{e.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {errors.length > SHOW_ERRORS && <p className="muted" style={{ marginTop: 8 }}>Showing the first {SHOW_ERRORS} errors ({errors.length} total).</p>}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
