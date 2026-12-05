import { beforeAll, afterEach } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { VisitClosurePanel } from '../../src/pages/staff/VisitClosurePanel.jsx';
import { formatBookingRef, formatClosureDateTime, formatClosureLocalDate, formatOverdue, parseVietnamDateTimeInput } from '../../src/utils/visit-closure-format.js';
import { ApiError } from '../../src/services/api-client.js';

const MEDIA_ID = 'a'.repeat(64);
const createObjectURL = jest.fn(() => 'blob:synthetic-checkin');
const revokeObjectURL = jest.fn();

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  globalThis.URL.createObjectURL = createObjectURL;
  globalThis.URL.revokeObjectURL = revokeObjectURL;
});

afterEach(() => {
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();
});

// 06:00 – 06:30 on 04/11/2026 in Vietnam time.
const row = { id: 'visit-1', bookingId: '6720a1b2c3d4e5f6a7b8c9d0', bookingCode: 'BK-0033', startAt: '2026-11-03T23:00:00Z', endAt: '2026-11-03T23:30:00Z',
  customerName: 'Bùi Thanh Tâm', sitterName: 'Lê Văn Minh', overdueMs: (2 * 60 + 10) * 60000, version: 4, hasCheckInPhoto: true, checkInPhotoMediaId: MEDIA_ID };
const defaultChecklist = [
  { itemId: 'walk', label: 'Dắt đi dạo đúng thời lượng', status: 'DONE' },
  { itemId: 'water', label: 'Thay nước sạch', status: 'SKIPPED', reason: 'Bát nước đã đầy sẵn' }
];
const details = (extra = {}) => ({ data: { ...row, checkInAt: '2026-11-03T23:02:00Z', checklist: defaultChecklist, ...extra } });
function fixture({ items = [row], photo = true, checklist = defaultChecklist } = {}) {
  return {
    closableVisits: jest.fn().mockResolvedValue({ data: { items, hasMore: false } }),
    closureDetails: jest.fn().mockResolvedValue(details({
      hasCheckInPhoto: photo,
      checkInPhotoMediaId: photo ? MEDIA_ID : null,
      checklist
    })),
    readEvidence: jest.fn().mockResolvedValue({ blob: new globalThis.Blob(['png'], { type: 'image/png' }) }),
    closeVisit: jest.fn().mockResolvedValue({ data: { visitId: 'visit-1', state: 'STAFF_CLOSED', version: 5 } })
  };
}
async function openDialog() {
  fireEvent.click(await screen.findByRole('button', { name: 'Đóng buổi' }));
  return within(await screen.findByRole('dialog'));
}

test('lists a visit not checked out with its reason, time late and the close action', async () => {
  render(<VisitClosurePanel api={fixture()} />);
  const table = await screen.findByRole('region', { name: 'Buổi chưa check-out' });
  expect(within(table).getByText('BK-0033')).toBeInTheDocument();
  expect(within(table).getByText('Chưa check-out sau 2 giờ')).toBeInTheDocument();
  expect(within(table).getByText('Trễ 2 giờ 10 phút')).toBeInTheDocument();
  expect(within(table).getByText('Lê Văn Minh')).toBeInTheDocument();
  expect(within(table).getByText('04/11/2026 · 06:00 – 06:30')).toBeInTheDocument();
});

test('a booking without a code shows the end of its id in the table and in the dialog', async () => {
  const noCode = { ...row, bookingCode: null };
  const api = fixture({ items: [noCode] });
  api.closureDetails.mockResolvedValue(details({ bookingCode: null }));
  render(<VisitClosurePanel api={api} />);
  const table = await screen.findByRole('region', { name: 'Buổi chưa check-out' });
  expect(within(table).getByText('…b8c9d0')).toBeInTheDocument();
  expect(within(table).queryByText('Lịch đặt')).not.toBeInTheDocument();
  fireEvent.click(within(table).getByRole('button', { name: 'Đóng buổi' }));
  const modal = within(await screen.findByRole('dialog'));
  expect(await modal.findByText('…b8c9d0 · 04/11/2026 · 06:00 – 06:30')).toBeInTheDocument();
});

test.each([
  [{ bookingCode: 'BK-0033', bookingId: '6720a1b2c3d4e5f6a7b8c9d0' }, 'BK-0033'],
  [{ bookingCode: null, bookingId: '6720a1b2c3d4e5f6a7b8c9d0' }, '…b8c9d0'],
  [{ bookingId: '6720a1b2c3d4e5f6a7b8c9d0' }, '…b8c9d0'],
  [{ bookingCode: null }, 'Lịch đặt']
])('formatBookingRef(%j) = %s', (input, expected) => expect(formatBookingRef(input)).toBe(expected));

test('renders nothing without rows or without the closure API', async () => {
  const empty = fixture({ items: [] });
  const { container, rerender } = render(<VisitClosurePanel api={empty} />);
  await waitFor(() => expect(empty.closableVisits).toHaveBeenCalled());
  expect(container).toBeEmptyDOMElement();
  rerender(<VisitClosurePanel api={{}} />);
  expect(container).toBeEmptyDOMElement();
});

test('dialog shows visit details, private check-in photo preview, and saved checklist items (done and skipped with reason)', async () => {
  const api = fixture({ photo: true, checklist: defaultChecklist });
  const { container } = render(<VisitClosurePanel api={api} />);
  const modal = await openDialog();
  expect(await modal.findByText('BK-0033 · 04/11/2026 · 06:00 – 06:30')).toBeInTheDocument();
  expect(modal.getByText('Lê Văn Minh')).toBeInTheDocument();
  expect(modal.getByText('04/11/2026 06:02')).toBeInTheDocument();
  await waitFor(() => expect(api.readEvidence).toHaveBeenCalledWith(MEDIA_ID, expect.objectContaining({ signal: expect.anything() })));
  const thumbBtn = await modal.findByRole('button', { name: 'Xem trước Ảnh check-in' });
  expect(thumbBtn.querySelector('img')).toHaveAttribute('src', 'blob:synthetic-checkin');
  expect(modal.getByText('Dắt đi dạo đúng thời lượng')).toBeInTheDocument();
  expect(modal.getByText('Đã làm')).toBeInTheDocument();
  expect(modal.getByText('Thay nước sạch')).toBeInTheDocument();
  expect(modal.getByText(/Bỏ qua/)).toBeInTheDocument();
  expect(modal.getByText(/Bát nước đã đầy sẵn/)).toBeInTheDocument();
  expect(modal.getByText(/Đóng buổi để chuyển sang chờ quản trị đối chiếu/)).toBeInTheDocument();
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('dialog explicitly states when there is no check-in photo or no saved checklist', async () => {
  const api = fixture({ photo: false, checklist: [] });
  render(<VisitClosurePanel api={api} />);
  const modal = await openDialog();
  expect(await modal.findByText('BK-0033 · 04/11/2026 · 06:00 – 06:30')).toBeInTheDocument();
  expect(modal.getByText('Không có ảnh check-in')).toBeInTheDocument();
  expect(modal.getByText('Chưa lưu checklist')).toBeInTheDocument();
  expect(api.readEvidence).not.toHaveBeenCalled();
});

test('a visit without a check-in photo can be closed: MSG71 shown and the list reloaded', async () => {
  const api = fixture({ photo: false });
  api.closeVisit.mockResolvedValueOnce({ data: { visitId: 'visit-1', state: 'STAFF_CLOSED', version: 5, reviewState: 'PENDING' } });
  render(<VisitClosurePanel api={api} />);
  const modal = await openDialog();
  expect(await modal.findByLabelText(/Lý do/)).toBeEnabled();
  expect(modal.getByRole('button', { name: 'Đóng buổi' })).toBeEnabled();
  fireEvent.change(modal.getByLabelText(/Lý do/), { target: { value: 'Không có ảnh, đã gọi người chăm sóc.' } });
  fireEvent.click(modal.getByRole('button', { name: 'Đóng buổi' }));
  expect(await screen.findByText('Đã đóng buổi.')).toBeInTheDocument();
  expect(api.closeVisit).toHaveBeenCalledWith('visit-1', { expectedVersion: 4, reason: 'Không có ảnh, đã gọi người chăm sóc.' }, expect.stringMatching(/^schedule:/));
  await waitFor(() => expect(api.closableVisits).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('a missing reason blocks the close and writes nothing; Quay lại closes without a change', async () => {
  const api = fixture();
  render(<VisitClosurePanel api={api} />);
  const modal = await openDialog();
  await modal.findByLabelText(/Lý do/);
  fireEvent.click(modal.getByRole('button', { name: 'Đóng buổi' }));
  expect(await modal.findByText('Nhập lý do đóng buổi.')).toBeInTheDocument();
  fireEvent.change(modal.getByLabelText(/Lý do/), { target: { value: '   ' } });
  fireEvent.click(modal.getByRole('button', { name: 'Đóng buổi' }));
  expect(api.closeVisit).not.toHaveBeenCalled();
  fireEvent.click(modal.getByRole('button', { name: 'Quay lại' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(api.closeVisit).not.toHaveBeenCalled();
});

test('MSG71: closes once with the trimmed reason and the server version, then reloads the list', async () => {
  const api = fixture();
  render(<VisitClosurePanel api={api} onChanged={jest.fn()} />);
  const modal = await openDialog();
  fireEvent.change(await modal.findByLabelText(/Lý do/), { target: { value: '  Đã gọi xác nhận lúc 08:40.  ' } });
  const submit = modal.getByRole('button', { name: 'Đóng buổi' });
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(await screen.findByText('Đã đóng buổi.')).toBeInTheDocument();
  expect(api.closeVisit).toHaveBeenCalledTimes(1);
  expect(api.closeVisit).toHaveBeenCalledWith('visit-1', { expectedVersion: 4, reason: 'Đã gọi xác nhận lúc 08:40.' }, expect.stringMatching(/^schedule:/));
  await waitFor(() => expect(api.closableVisits).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test.each([
  ['VERSION_CONFLICT', 'Dữ liệu đã thay đổi. Hãy tải lại.'],
  ['INVALID_STATE', 'Trạng thái hoặc thời gian ca không còn phù hợp. Tải lại tiến độ để kiểm tra.']
])('409 %s keeps the dialog open with the message', async (code, message) => {
  const api = fixture();
  api.closeVisit.mockRejectedValueOnce(new ApiError(code, 409));
  render(<VisitClosurePanel api={api} />);
  const modal = await openDialog();
  fireEvent.change(await modal.findByLabelText(/Lý do/), { target: { value: 'Lý do thử' } });
  fireEvent.click(modal.getByRole('button', { name: 'Đóng buổi' }));
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  expect(screen.queryByText('Đã đóng buổi.')).not.toBeInTheDocument();
});

test('after a lost response the retry reuses the same Idempotency-Key', async () => {
  const api = fixture();
  api.closeVisit.mockRejectedValueOnce(new ApiError('NETWORK_ERROR'));
  render(<VisitClosurePanel api={api} />);
  const modal = await openDialog();
  fireEvent.change(await modal.findByLabelText(/Lý do/), { target: { value: 'Mất kết nối' } });
  fireEvent.click(modal.getByRole('button', { name: 'Đóng buổi' }));
  expect(await screen.findByText('Chưa nhận được xác nhận. Kiểm tra lại cùng yêu cầu.')).toBeInTheDocument();
  fireEvent.click(modal.getByRole('button', { name: 'Kiểm tra lại yêu cầu' }));
  expect(await screen.findByText('Đã đóng buổi.')).toBeInTheDocument();
  const keys = api.closeVisit.mock.calls.map(call => call[2]);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
});

test('formatOverdue reads hours and minutes since the visit ended', () => {
  expect(formatOverdue(130 * 60000)).toBe('Trễ 2 giờ 10 phút');
  expect(formatOverdue(120 * 60000)).toBe('Trễ 2 giờ');
  expect(formatOverdue(35 * 60000)).toBe('Trễ 35 phút');
});

test('Vietnam date/time helpers format dd/MM/yyyy HH:mm consistently and parse strict calendar dates', () => {
  expect(formatClosureLocalDate('2026-12-05')).toBe('05/12/2026');
  expect(formatClosureLocalDate('05/12/2026')).toBe('05/12/2026');
  expect(formatClosureDateTime('2026-12-05T02:47:00Z')).toBe('05/12/2026 09:47');
  expect(parseVietnamDateTimeInput('05/12/2026 06:15')).toBe('2026-12-04T23:15:00.000Z');
  expect(parseVietnamDateTimeInput('2026-12-05 06:15')).toBeNull();
  expect(parseVietnamDateTimeInput('31/02/2026 06:15')).toBeNull();
  expect(parseVietnamDateTimeInput('05/12/2026 25:00')).toBeNull();
});

test('Admin dialog shows read-only Staff reason, private evidence, Work done / Not done buttons without extra fields, validates dd/MM/yyyy HH:mm and blocks time before check-in', async () => {
  const api = fixture({ photo: true, checklist: defaultChecklist });
  api.closureDetails.mockResolvedValue(details({ state: 'STAFF_CLOSED', version: 5, closure: { reason: 'Quên check-out' }, verification: null }));
  api.verifyClosure = jest.fn()
    .mockRejectedValueOnce(new ApiError('NETWORK_ERROR'))
    .mockResolvedValue({ data: { visitId: 'visit-1', state: 'STAFF_CLOSED', version: 6, reviewState: 'VERIFIED', outcome: 'SERVICE_PERFORMED' } });
  const { container } = render(<VisitClosurePanel api={api} canVerify />);
  const modal = await openDialog();
  expect(await modal.findByText('Quên check-out')).toBeInTheDocument();
  expect(await modal.findByRole('button', { name: 'Xem trước Ảnh check-in' })).toBeInTheDocument();
  expect(modal.getByText('Dắt đi dạo đúng thời lượng')).toBeInTheDocument();
  expect(modal.queryByLabelText('Kết quả đối chiếu')).not.toBeInTheDocument();
  expect(modal.queryByLabelText('Tham chiếu bằng chứng đã kiểm tra')).not.toBeInTheDocument();
  expect(modal.queryByLabelText(/Đã đối chiếu đủ báo cáo chăm sóc/)).not.toBeInTheDocument();
  expect(modal.queryByLabelText(/^Lý do/)).not.toBeInTheDocument();
  expect(modal.queryByLabelText(/Giờ kết thúc thực tế/)).not.toBeInTheDocument();
  expect(modal.getByRole('button', { name: 'Đã làm' })).toBeInTheDocument();
  expect(modal.getByRole('button', { name: 'Không làm' })).toBeInTheDocument();

  // Click Đã làm -> reveals dd/MM/yyyy HH:mm input (never datetime-local).
  fireEvent.click(modal.getByRole('button', { name: 'Đã làm' }));
  const actualEnd = await modal.findByLabelText(/Giờ kết thúc thực tế/);
  expect(actualEnd).toHaveAttribute('type', 'text');
  expect(actualEnd).toHaveAttribute('placeholder', 'dd/MM/yyyy HH:mm');
  expect(actualEnd).toHaveValue('');

  // Before check-in (check-in is 04/11/2026 06:02 VN time) -> blocked without calling API.
  fireEvent.change(actualEnd, { target: { value: '04/11/2026 05:55' } });
  fireEvent.click(modal.getByRole('button', { name: 'Đã làm' }));
  expect(await modal.findByText('Giờ kết thúc thực tế không được trước giờ check-in.')).toBeInTheDocument();
  expect(api.verifyClosure).not.toHaveBeenCalled();

  // Valid dd/MM/yyyy HH:mm -> submits without evidenceReference, reportsComplete, or reason; network retry reuses exact payload and key.
  fireEvent.change(actualEnd, { target: { value: '04/11/2026 06:37' } });
  fireEvent.click(modal.getByRole('button', { name: 'Đã làm' }));
  await modal.findByText('Chưa nhận được xác nhận. Kiểm tra lại cùng yêu cầu.');
  expect(actualEnd).toBeDisabled();
  fireEvent.click(modal.getByRole('button', { name: 'Kiểm tra lại yêu cầu' }));
  expect(await screen.findByText('Đã lưu buổi.')).toBeVisible();
  expect(api.verifyClosure).toHaveBeenCalledWith('visit-1', {
    expectedVersion: 5,
    outcome: 'SERVICE_PERFORMED',
    actualEndedAt: '2026-11-03T23:37:00.000Z'
  }, expect.any(String));
  expect(api.verifyClosure.mock.calls[0]).toEqual(api.verifyClosure.mock.calls[1]);
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('TN-UC33-04: Admin clicking Not done twice sends once without extra fields and shows saved-visit confirmation', async () => {
  const api = fixture();
  api.closureDetails.mockResolvedValue(details({ state: 'STAFF_CLOSED', version: 5, closure: { reason: 'Nhân viên không tới' }, verification: null }));
  api.verifyClosure = jest.fn().mockResolvedValue({ data: { visitId: 'visit-1', state: 'STAFF_CLOSED', version: 6, reviewState: 'VERIFIED', outcome: 'NO_SERVICE' } });
  const { container } = render(<VisitClosurePanel api={api} canVerify />);
  const modal = await openDialog();
  const notDoneBtn = await modal.findByRole('button', { name: 'Không làm' });
  fireEvent.click(notDoneBtn);
  fireEvent.click(notDoneBtn);
  expect(await screen.findByText('Đã lưu buổi.')).toBeVisible();
  expect(api.verifyClosure).toHaveBeenCalledTimes(1);
  expect(api.verifyClosure).toHaveBeenCalledWith('visit-1', { expectedVersion: 5, outcome: 'NO_SERVICE' }, expect.any(String));
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('Staff can inspect pending closure with evidence but cannot see Admin Work done / Not done buttons', async () => {
  const id = '6720a1b2c3d4e5f6a7b8c9d0', api = fixture({ items: [] });
  api.closureDetails.mockResolvedValue(details({ id, state: 'STAFF_CLOSED', version: 5, closure: { reason: 'Quên check-out' } }));
  render(<VisitClosurePanel api={api} initialVisitId={id} />);
  const modal = within(await screen.findByRole('dialog'));
  await modal.findByText(/Buổi đang chờ quản trị xác minh/);
  expect(api.closureDetails).toHaveBeenCalledWith(id, expect.objectContaining({ signal: expect.anything() }));
  expect(modal.queryByRole('button', { name: 'Đã làm' })).not.toBeInTheDocument();
  expect(modal.queryByRole('button', { name: 'Không làm' })).not.toBeInTheDocument();
  expect(modal.queryByRole('button', { name: 'Đóng buổi' })).not.toBeInTheDocument();
});
