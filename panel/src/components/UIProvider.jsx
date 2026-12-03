import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, XCircle, HelpCircle } from 'lucide-react';
import Modal from './Modal';

const UICtx = createContext(null);

export function UIProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [dlg, setDlg] = useState(null);
  const idRef = useRef(0);

  const toast = useCallback((message, type = 'success') => {
    const id = ++idRef.current;
    setToasts((t) => [...t, { id, message, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);

  // confirm({ title, message, confirmText, danger }) -> Promise<boolean>
  const confirm = useCallback(
    (opts) => new Promise((resolve) => setDlg({ ...opts, resolve })),
    []
  );

  const close = (val) => {
    dlg.resolve(val);
    setDlg(null);
  };

  return (
    <UICtx.Provider value={{ toast, confirm }}>
      {children}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.type}`}>
            {t.type === 'success' ? <CheckCircle2 size={20} /> : <XCircle size={20} />}
            <span>{t.message}</span>
          </div>
        ))}
      </div>
      {dlg && (
        <Modal
          title=""
          small
          onClose={() => close(false)}
          footer={
            <>
              <button className="btn" onClick={() => close(false)}>Cancel</button>
              <button className={`btn ${dlg.danger === false ? 'primary' : 'danger'}`} onClick={() => close(true)}>
                {dlg.confirmText || 'Confirm'}
              </button>
            </>
          }
        >
          <div className="center">
            <div className={`confirm-ico ${dlg.danger === false ? 'info' : ''}`}>
              {dlg.danger === false ? <HelpCircle size={26} /> : <AlertTriangle size={26} />}
            </div>
            <h3 style={{ fontSize: 17, marginBottom: 6 }}>{dlg.title}</h3>
            <p className="muted">{dlg.message}</p>
          </div>
        </Modal>
      )}
    </UICtx.Provider>
  );
}

export const useToast = () => useContext(UICtx).toast;
export const useConfirm = () => useContext(UICtx).confirm;
