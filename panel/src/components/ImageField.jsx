import { useRef, useState } from 'react';
import { ImagePlus, RefreshCw, Trash2 } from 'lucide-react';
import api from '../services/api';
import { errMsg } from './common';

const MAX = 5 * 1024 * 1024;
const OK_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/**
 * Optional question image. It is uploaded to the server (Cloudinary / local) as soon as it is selected.
 * value: { url, publicId } | null
 */
export default function ImageField({ image, onChange, onError }) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);

  const pick = async (file) => {
    if (!file) return;
    if (!OK_TYPES.includes(file.type)) return onError('Please select a JPG, PNG, WEBP or GIF image');
    if (file.size > MAX) return onError('Image must be smaller than 5MB');
    onError('');
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await api.post('/panel/uploads/question-image', fd);
      onChange({ url: r.data.data.url, publicId: r.data.data.publicId });
    } catch (e) { onError(errMsg(e)); } finally { setBusy(false); }
  };

  const input = (
    <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden
      onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
  );

  return (
    <div className="field">
      <label>Image <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
      {image ? (
        <div className="img-field">
          <img src={image.url} alt="Question" />
          <div className="img-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => inputRef.current?.click()}><RefreshCw size={15} />{busy ? 'Uploading...' : 'Replace'}</button>
            <button type="button" className="btn ghost-danger" disabled={busy} onClick={() => onChange(null)}><Trash2 size={15} />Remove</button>
          </div>
          {input}
        </div>
      ) : (
        <button type="button" className="dropzone img-drop" disabled={busy} onClick={() => inputRef.current?.click()}>
          {busy ? <span className="spinner" /> : <ImagePlus size={26} />}
          <b>{busy ? 'Uploading...' : 'Upload image'}</b>
          <small className="muted">JPG, PNG, WEBP, GIF · max 5MB · students answer by looking at this image</small>
          {input}
        </button>
      )}
    </div>
  );
}
