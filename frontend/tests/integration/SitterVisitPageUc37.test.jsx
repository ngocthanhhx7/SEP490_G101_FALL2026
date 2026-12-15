import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SitterVisitPage } from '../../src/pages/sitter/SitterVisitPage.jsx';
import { VisitAccessNote } from '../../src/pages/sitter/VisitAccessNote.jsx';

const visitId = '507f1f77bcf86cd799439099';
const serverNow = '2026-12-10T02:45:00.000Z';

function makeApi({ row = {}, care = {} } = {}) {
  return {
    assignedVisitSummary: jest.fn().mockResolvedValue({ data: {
      visitId, state: 'ASSIGNED', version: 1, serviceName: 'Chăm sóc tại nhà',
      serviceAddress: '12 Đường Tổng Hợp', location: 'HOME',
      startAt: '2026-12-10T03:00:00.000Z', endAt: '2026-12-10T04:00:00.000Z',
      handoverPending: false, ...row
    }, meta: { serverNow } }),
    care: jest.fn().mockResolvedValue({ data: {
      visitId, version: 'a'.repeat(64), acknowledged: false,
      accessOpensAt: '2026-12-10T02:00:00.000Z', accessExpiresAt: null,
      pets: [], careInstructions: { version: 1, requiresAcknowledgement: false, pets: [], tasks: [] },
      ...care
    }, meta: { serverNow } }),
    execution: jest.fn().mockResolvedValue({ data: null }),
    travel: jest.fn().mockResolvedValue({ data: { available: false } }),
    accessNotes: jest.fn().mockResolvedValue({ data: { privateAccessNotes: 'Cổng bên hông\nBấm chuông số 2', expiresAt: null } })
  };
}

function renderPage(api) {
  return render(<MemoryRouter><SitterVisitPage api={api} visitId={visitId} /></MemoryRouter>);
}

test('chưa đọc hồ sơ vẫn mở ghi chú bằng một lần bấm, Check-in tiếp tục bị khóa', async () => {
  const api = makeApi();
  renderPage(api);
  const button = await screen.findByRole('button', { name: 'Xem ghi chú vào nhà' });
  const checkIn = screen.getByRole('button', { name: 'Check-in' });
  expect(checkIn).toBeDisabled();
  expect(document.getElementById(checkIn.getAttribute('aria-describedby'))).toHaveTextContent('Xác nhận đã đọc hồ sơ');
  expect(api.accessNotes).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(await screen.findByText(/Cổng bên hông/)).toHaveTextContent('Bấm chuông số 2');
  expect(api.accessNotes).toHaveBeenCalledTimes(1);
  expect(api.accessNotes.mock.calls[0][0]).toBe(visitId);
  expect(checkIn).toBeDisabled();
});

test('ghi chú ở header ngay sau địa chỉ và vẫn thấy khi hướng dẫn đóng', async () => {
  const api = makeApi({ row: { state: 'IN_PROGRESS' } });
  renderPage(api);
  const region = await screen.findByRole('region', { name: 'Ghi chú vào nhà' });
  const header = region.closest('header.sitter-workspace__visit-summary');
  expect(header).not.toBeNull();
  expect(header.querySelector('.sitter-visit-address').compareDocumentPosition(region) & globalThis.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Hướng dẫn chăm sóc' })).not.toBeInTheDocument();
  expect(await within(region).findByRole('button', { name: 'Xem ghi chú vào nhà' })).toBeVisible();
});

test.each(['version', 'handover', 'checkout', 'visit'])('bỏ phản hồi ghi chú cũ khi quyền thay đổi: %s', async change => {
  let resolve;
  const api = { accessNotes: jest.fn().mockReturnValue(new Promise(done => { resolve = done; })) };
  const props = { api, visitId, nowMs: Date.parse(serverNow), startAt: '2026-12-10T03:00:00.000Z',
    careData: { status: 'success', version: 'a', accessOpensAt: '2026-12-10T02:00:00.000Z' } };
  const { rerender } = render(<MemoryRouter><VisitAccessNote {...props} /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Xem ghi chú vào nhà' }));
  const next = change === 'version' ? { careData: { ...props.careData, version: 'b' } }
    : change === 'handover' ? { handoverPending: true }
      : change === 'checkout' ? { checkOutAt: serverNow } : { visitId: 'another-visit' };
  rerender(<MemoryRouter><VisitAccessNote {...props} {...next} /></MemoryRouter>);
  await act(async () => { resolve({ data: { privateAccessNotes: 'Phản hồi cũ cần bỏ' } }); });
  expect(screen.queryByText('Phản hồi cũ cần bỏ')).not.toBeInTheDocument();
  expect(api.accessNotes).toHaveBeenCalledTimes(1);
});

test('chưa tới giờ hiện giờ Việt Nam và không gọi API, đến giờ tự hiện nút', async () => {
  jest.useFakeTimers();
  try {
    const api = makeApi({ care: { accessOpensAt: '2026-12-10T02:45:10.000Z' } });
    renderPage(api);
    expect(await screen.findByText('Ghi chú vào nhà mở lúc 09:45 · 10/12/2026 (giờ Việt Nam).')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Xem ghi chú vào nhà' })).not.toBeInTheDocument();
    expect(api.accessNotes).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(15000); });
    expect(await screen.findByRole('button', { name: 'Xem ghi chú vào nhà' })).toBeVisible();
    expect(api.accessNotes).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});

test('chờ bàn giao hiện thông báo trong khối ghi chú, không lặp link và không có nút xem', async () => {
  const api = makeApi({ row: { handoverPending: true, checkOutAt: serverNow } });
  renderPage(api);
  const region = await screen.findByRole('region', { name: 'Ghi chú vào nhà' });
  expect(within(region).getByText('Cần xác nhận bàn giao trước khi xem ghi chú vào nhà.')).toBeVisible();
  expect(within(region).queryByRole('link')).not.toBeInTheDocument();
  expect(within(region).queryByRole('button')).not.toBeInTheDocument();
  const handoverLinks = screen.getAllByRole('link', { name: 'Xác nhận bàn giao' });
  expect(handoverLinks).toHaveLength(1);
  expect(handoverLinks[0]).toHaveAttribute('href', `/sitter/visits/${visitId}/handover`);
  expect(api.accessNotes).not.toHaveBeenCalled();
});

test('backend báo HANDOVER_REQUIRED khi bấm xem thì khối ghi chú hiện link bàn giao', async () => {
  const api = makeApi({ row: { handoverPending: false } });
  api.accessNotes.mockRejectedValueOnce({ code: 'HANDOVER_REQUIRED' });
  renderPage(api);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem ghi chú vào nhà' }));
  const region = screen.getByRole('region', { name: 'Ghi chú vào nhà' });
  expect(await within(region).findByText('Cần xác nhận bàn giao trước khi xem ghi chú vào nhà.')).toBeVisible();
  expect(within(region).getByRole('link', { name: 'Xác nhận bàn giao' })).toHaveAttribute('href', `/sitter/visits/${visitId}/handover`);
  expect(within(region).queryByRole('button')).not.toBeInTheDocument();
});

test('ghi chú trống hiện thông báo ngắn', async () => {
  const api = makeApi();
  api.accessNotes.mockResolvedValue({ data: { privateAccessNotes: '', expiresAt: null } });
  renderPage(api);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem ghi chú vào nhà' }));
  expect(await screen.findByText('Khách chưa để lại ghi chú vào nhà.')).toBeVisible();
});

test('lỗi API cho phép thử lại bằng thao tác người dùng', async () => {
  const api = makeApi();
  api.accessNotes.mockRejectedValueOnce({ code: 'NETWORK_ERROR' });
  renderPage(api);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem ghi chú vào nhà' }));
  const region = screen.getByRole('region', { name: 'Ghi chú vào nhà' });
  fireEvent.click(await within(region).findByRole('button', { name: 'Thử lại' }));
  expect(await within(region).findByText(/Cổng bên hông/)).toBeVisible();
  expect(api.accessNotes).toHaveBeenCalledTimes(2);
});

test('đã check-out ẩn nút và không gọi API', async () => {
  const api = makeApi({ row: { state: 'IN_PROGRESS', checkOutAt: serverNow } });
  renderPage(api);
  expect(await screen.findByText('Ghi chú vào nhà đã đóng sau khi check-out.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Xem ghi chú vào nhà' })).not.toBeInTheDocument();
  expect(api.accessNotes).not.toHaveBeenCalled();
});

test('backend đóng cửa sổ sau giờ bắt đầu thì chỉ hiện trạng thái đã đóng', async () => {
  const api = makeApi({ row: { startAt: '2026-12-10T02:30:00.000Z' } });
  api.accessNotes.mockRejectedValue({ code: 'ACCESS_WINDOW_CLOSED' });
  renderPage(api);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem ghi chú vào nhà' }));
  expect(await screen.findByText('Ghi chú vào nhà đã đóng sau khi check-out.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Thử lại' })).not.toBeInTheDocument();
});

test('buổi mới được mời không có khối ghi chú', async () => {
  const api = makeApi({ row: { state: 'INVITED' } });
  renderPage(api);
  await screen.findByRole('heading', { name: 'Chăm sóc tại nhà' });
  expect(screen.queryByRole('region', { name: 'Ghi chú vào nhà' })).not.toBeInTheDocument();
  expect(api.accessNotes).not.toHaveBeenCalled();
});

test('làm mới sang bản chưa đọc mới chỉ làm mất cache, bấm xem lại không cần xác nhận đọc', async () => {
  jest.useFakeTimers();
  try {
    const api = makeApi();
    renderPage(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Xem ghi chú vào nhà' }));
    await screen.findByText(/Cổng bên hông/);
    const old = await api.care.mock.results[0].value;
    api.care.mockResolvedValue({ ...old, data: { ...old.data, version: 'b'.repeat(64), careInstructions: { version: 2, requiresAcknowledgement: true, pets: [], tasks: [] } } });
    await act(async () => { jest.advanceTimersByTime(31000); });
    await waitFor(() => expect(screen.queryByText(/Cổng bên hông/)).not.toBeInTheDocument());
    expect(api.accessNotes).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByRole('button', { name: 'Xem ghi chú vào nhà' }));
    expect(await screen.findByText(/Cổng bên hông/)).toBeVisible();
    expect(api.accessNotes).toHaveBeenCalledTimes(2);
  } finally { jest.useRealTimers(); }
});

test.each([
  ['404 RESOURCE_NOT_FOUND', Object.assign(new Error('Not found'), { status: 404, code: 'RESOURCE_NOT_FOUND' })],
  ['403 FORBIDDEN', Object.assign(new Error('Forbidden'), { status: 403, code: 'FORBIDDEN' })]
])('sitter khác mở buổi không phải của mình (%s) hiện MSG15 toàn trang và không gọi ghi chú', async (_label, failure) => {
  const api = makeApi();
  api.assignedVisitSummary.mockRejectedValue(failure);
  const { container } = renderPage(api);
  const section = container.querySelector('[data-message-code="MSG15"]');
  await waitFor(() => expect(container.querySelector('[data-message-code="MSG15"]')).not.toBeNull());
  expect(section ?? container.querySelector('[data-message-code="MSG15"]')).toHaveTextContent('Bạn không có quyền mở trang này.');
  expect(screen.queryByRole('button', { name: 'Thử lại' })).not.toBeInTheDocument();
  expect(screen.queryByText(/Buổi không còn khả dụng/)).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Về ca làm' })).toHaveAttribute('href', '/sitter/schedule');
  expect(api.accessNotes).not.toHaveBeenCalled();
  expect(api.care).not.toHaveBeenCalled();
});

test('lỗi máy chủ khi tải buổi vẫn cho phép thử lại', async () => {
  const api = makeApi();
  api.assignedVisitSummary.mockRejectedValueOnce(Object.assign(new Error('Server error'), { status: 500, code: 'HTTP_ERROR' }));
  renderPage(api);
  expect(await screen.findByText('Máy chủ chưa trả dữ liệu buổi.')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Thử lại' })).toBeVisible();
});
