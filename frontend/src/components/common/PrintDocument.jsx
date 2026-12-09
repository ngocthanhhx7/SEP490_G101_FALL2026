import { createPortal } from 'react-dom';
import './print-document.css';
export function PrintDocument({ paperSize = 'a4', children }) {
  return createPortal(
    <div className="pwc-print-document" data-paper-size={paperSize}>
      {children}
    </div>,
    window.document.body
  );
}
