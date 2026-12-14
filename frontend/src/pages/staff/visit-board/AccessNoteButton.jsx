import { useState } from 'react';
import { Button, Dialog } from '../../../components/ui/index.js';

export function AccessNoteButton({ row, api }) {
  if (!row.accessNoteToken || !api?.accessNotes) return null;
  return <NoteReader key={row.accessNoteToken} row={row} api={api} />;
}

function NoteReader({ row, api }) {
  const [state, setState] = useState(null);
  const visitId = row.noteVisitId ?? row.id;
  async function open() {
    setState({ loading: true });
    try {
      const { data } = await api.accessNotes(visitId, { visitContext: row.accessNoteToken });
      if (data?.visitId !== visitId) throw new Error('Unexpected visit');
      setState({ note: data.privateAccessNotes });
    } catch (error) {
      setState({ error: [403, 404].includes(error.status)
        ? 'Bạn không có quyền mở trang này.' : 'Chưa tải được ghi chú vào nhà. Thử lại.' });
    }
  }
  return <>
    <Button variant="secondary" className="visit-board__action-btn" disabled={state?.loading} onClick={open}>
      Xem ghi chú vào nhà
    </Button>
    {state?.loading && <small role="status">Đang tải ghi chú…</small>}
    {state && !state.loading && <Dialog open title="Ghi chú vào nhà" onClose={() => setState(null)}>
      <strong>{[row.bookingCode, row.customerName].filter(Boolean).join(' · ')}</strong>
      {state.error ? <p role="alert">{state.error}</p>
        : <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{state.note || 'Không có ghi chú vào nhà.'}</p>}
    </Dialog>}
  </>;
}
