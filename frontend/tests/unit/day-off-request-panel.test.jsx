import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { jest, test, expect } from '@jest/globals';
import { MemoryRouter } from 'react-router-dom';
import { DayOffRequestPanel, getServiceCalendarDate } from '../../src/pages/sitter/DayOffRequestPanel.jsx';

const SERVICE_NOW = new Date('2026-10-14T17:00:00.000Z');
const VISIT_ID = 'bbbbbbbbbbbbbbbbbbbbbbbb';

function successResult(overrides = {}) {
  return {
    request: { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', state: 'PENDING', startDate: '2026-10-20', endDate: '2026-10-22' },
    conflicts: { count: 0, visitIds: [] },
    availabilityChanged: false,
    ...overrides
  };
}

function renderPanel({ load, submitDayOffRequest, previewAffectedVisits, withdraw, ...props } = {}) {
  const api = {
    load: load ?? jest.fn().mockResolvedValue({ data: { expectedVersion: 4, requests: [] } }),
    submitDayOffRequest: submitDayOffRequest ?? jest.fn().mockResolvedValue(successResult()),
    ...(previewAffectedVisits ? { previewAffectedVisits } : {}),
    ...(withdraw ? { withdraw } : {})
  };
  const view = render(<MemoryRouter><DayOffRequestPanel api={api} now={SERVICE_NOW}
    idempotencyKeyFactory={() => 'synthetic-request-key'} {...props} /></MemoryRouter>);
  return { ...view, api };
}

function fillValidDates() {
  fireEvent.change(screen.getByLabelText(/Ngày bắt đầu/), { target: { value: '20/10/2026' } });
  fireEvent.change(screen.getByLabelText(/Ngày kết thúc/), { target: { value: '22/10/2026' } });
  fireEvent.change(screen.getByLabelText(/Lý do nghỉ/), { target: { value: 'Nghỉ việc cá nhân' } });
}

test('uses the canonical Vietnam service zone when choosing the local calendar day', () => {
  expect(getServiceCalendarDate(new Date('2026-10-14T16:59:59.999Z'))).toBe('2026-10-14');
  expect(getServiceCalendarDate(new Date('2026-10-14T17:00:00.000Z'))).toBe('2026-10-15');
});

test('shows loading and then the empty state with labeled date controls', async () => {
  let resolveLoad;
  const load = jest.fn(() => new Promise(resolve => { resolveLoad = resolve; }));
  renderPanel({ load });
  expect(screen.getByRole('status')).toHaveTextContent('Đang lấy lịch');
  await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
  resolveLoad({ data: { expectedVersion: 4, requests: [] } });
  expect(await screen.findByText('Chưa có yêu cầu ngày nghỉ')).toBeVisible();
  expect(screen.getByLabelText(/Ngày bắt đầu/)).toHaveValue('15/10/2026');
  expect(screen.getByLabelText(/Ngày kết thúc/)).toHaveValue('15/10/2026');
  expect(screen.getByLabelText(/Ngày bắt đầu/)).toHaveAttribute('placeholder', 'dd/mm/yyyy');
  expect(document.querySelectorAll('input[type="date"][min="2026-10-15"]')).toHaveLength(2);
});

test('shows a forbidden state for a denied read and an actionable error state for other failures', async () => {
  const denied = renderPanel({ load: jest.fn().mockRejectedValue(Object.assign(new Error('private'), { status: 403 })) });
  expect(await screen.findByRole('alert')).toHaveTextContent('Chỉ Pet Sitter');
  denied.unmount();

  const retry = jest.fn().mockResolvedValue({ data: { expectedVersion: 4, requests: [] } });
  const load = jest.fn().mockRejectedValueOnce(Object.assign(new Error('private'), { status: 503 })).mockImplementation(retry);
  renderPanel({ load });
  expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được lịch');
  fireEvent.click(screen.getByRole('button', { name: 'Thử tải lại' }));
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  expect(await screen.findByText('Chưa có yêu cầu ngày nghỉ')).toBeVisible();
});

test('does not treat a pending read acknowledgement as an empty or submitted request', async () => {
  renderPanel({ load: jest.fn().mockResolvedValue({ pending: true, data: { expectedVersion: 4, requests: [] } }) });
  expect(await screen.findByText('Máy chủ chưa xác nhận dữ liệu lịch. Yêu cầu chưa được xem là đã gửi.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Gửi yêu cầu ngày nghỉ' })).not.toBeInTheDocument();
});

test('validates local date ranges before calling the injected API', async () => {
  const { api } = renderPanel();
  await screen.findByText('Chưa có yêu cầu ngày nghỉ');
  fireEvent.change(screen.getByLabelText(/Ngày bắt đầu/), { target: { value: '14/10/2026' } });
  fireEvent.change(screen.getByLabelText(/Ngày kết thúc/), { target: { value: '13/10/2026' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi yêu cầu ngày nghỉ' }));
  expect(await screen.findByText('Ngày bắt đầu không được ở trong quá khứ theo giờ Việt Nam.')).toBeVisible();
  expect(screen.getByText('Ngày kết thúc phải cùng ngày hoặc sau ngày bắt đầu.')).toBeVisible();
  expect(api.submitDayOffRequest).not.toHaveBeenCalled();
});

test('rejects invalid dd/mm/yyyy calendar dates without submitting or showing stale previews', async () => {
  const previewAffectedVisits = jest.fn().mockResolvedValue({
    visits: [{ id: VISIT_ID, serviceName: 'Chăm thú', startAt: '2026-10-20T03:00:00.000Z' }],
    grooming: [], withdrawalRequired: false
  });
  const { api } = renderPanel({ previewAffectedVisits });
  await screen.findByText('Chưa có yêu cầu ngày nghỉ');
  expect(await screen.findByText(/Chăm thú/)).toBeVisible();
  const visitLink = screen.getByRole('link', { name: 'Xem buổi / rút ca' });
  expect(visitLink).toHaveClass('pwc-action-link');
  expect(visitLink).toHaveAttribute('href', `/sitter/visits/${VISIT_ID}`);
  fireEvent.change(screen.getByLabelText(/Ngày bắt đầu/), { target: { value: '31/02/2027' } });
  expect(screen.getByText(/Nhập khoảng ngày hợp lệ theo định dạng dd\/mm\/yyyy/)).toBeVisible();
  expect(screen.queryByText(/Chăm thú/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Gửi yêu cầu ngày nghỉ' }));
  expect(screen.getByText('Nhập ngày hợp lệ theo định dạng dd/mm/yyyy.')).toBeVisible();
  expect(api.submitDayOffRequest).not.toHaveBeenCalled();
});

test('native calendar selection displays dd/mm/yyyy but previews and submits ISO dates', async () => {
  const previewAffectedVisits = jest.fn().mockResolvedValue({ visits: [], grooming: [], withdrawalRequired: false });
  const { api } = renderPanel({ previewAffectedVisits });
  await screen.findByText('Chưa có yêu cầu ngày nghỉ');
  const calendarInputs = document.querySelectorAll('input[type="date"]');
  fireEvent.change(calendarInputs[0], { target: { value: '2026-10-20' } });
  fireEvent.change(calendarInputs[1], { target: { value: '2026-10-22' } });
  expect(screen.getByLabelText(/Ngày bắt đầu/)).toHaveValue('20/10/2026');
  expect(screen.getByLabelText(/Ngày kết thúc/)).toHaveValue('22/10/2026');
  await waitFor(() => expect(previewAffectedVisits).toHaveBeenLastCalledWith(expect.objectContaining({
    startDate: '2026-10-20', endDate: '2026-10-22'
  })));
  fireEvent.change(screen.getByLabelText(/Lý do nghỉ/), { target: { value: 'Việc cá nhân' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi yêu cầu ngày nghỉ' }));
  await waitFor(() => expect(api.submitDayOffRequest).toHaveBeenCalledWith(expect.objectContaining({
    startDate: '2026-10-20', endDate: '2026-10-22'
  })));
});

test('submits the current availability version and shows the server-confirmed pending state', async () => {
  const submitDayOffRequest = jest.fn().mockResolvedValue(successResult());
  const { api } = renderPanel({ submitDayOffRequest });
  await screen.findByText('Chưa có yêu cầu ngày nghỉ');
  fillValidDates();
  fireEvent.click(screen.getByRole('button', { name: 'Gửi yêu cầu ngày nghỉ' }));

  expect(await screen.findByText('Yêu cầu đang chờ nhân viên duyệt. Lịch hiện có được giữ nguyên cho đến khi có quyết định.')).toBeVisible();
  expect(submitDayOffRequest).toHaveBeenCalledWith({
    startDate: '2026-10-20', endDate: '2026-10-22', reason: 'Nghỉ việc cá nhân',
    expectedVersion: 4, idempotencyKey: 'synthetic-request-key'
  });
  expect(screen.getByText('Yêu cầu gần đây')).toBeVisible();
  expect(screen.getByText('20/10/2026 đến 22/10/2026')).toBeVisible();
  expect(screen.getByText('Chờ nhân viên duyệt')).toBeVisible();
});

test('shows only the number of confirmed visit conflicts, without exposing customer data or visit IDs', async () => {
  const submitDayOffRequest = jest.fn().mockResolvedValue(successResult({
    conflicts: { count: 2, visitIds: [VISIT_ID, 'cccccccccccccccccccccccc'] },
    syntheticCustomer: 'Private Customer Name',
    address: 'Private home address'
  }));
  renderPanel({ submitDayOffRequest });
  await screen.findByText('Chưa có yêu cầu ngày nghỉ');
  fillValidDates();
  fireEvent.submit(document.querySelector('form'));

  expect(await screen.findByText('2 buổi chăm sóc và 0 lịch tại cửa hàng cần nhân viên xử lý. Thông tin khách hàng không hiển thị ở đây.')).toBeVisible();
  expect(screen.queryByText(VISIT_ID)).not.toBeInTheDocument();
  expect(screen.queryByText('Private Customer Name')).not.toBeInTheDocument();
  expect(screen.queryByText('Private home address')).not.toBeInTheDocument();
});

test('marks a bounded conflict count as a lower bound when more visits exist', async () => {
  renderPanel({
    submitDayOffRequest: jest.fn().mockResolvedValue(successResult({
      conflicts: { count: 101, hasMore: true }
    }))
  });
  await screen.findByText('Chưa có yêu cầu ngày nghỉ');
  fillValidDates();
  fireEvent.submit(document.querySelector('form'));

  expect(await screen.findByText('101+ buổi chăm sóc và 0 lịch tại cửa hàng cần nhân viên xử lý. Thông tin khách hàng không hiển thị ở đây.')).toBeVisible();
});

test('retries an unacknowledged command with the same idempotency key', async () => {
  const submitDayOffRequest = jest.fn()
    .mockRejectedValueOnce(Object.assign(new Error('network'), { code: 'NETWORK_ERROR', status: 0 }))
    .mockResolvedValueOnce(successResult());
  renderPanel({ submitDayOffRequest });
  await screen.findByText('Chưa có yêu cầu ngày nghỉ');
  fillValidDates();
  fireEvent.click(screen.getByRole('button', { name: 'Gửi yêu cầu ngày nghỉ' }));
  expect(await screen.findByText('Chưa có xác nhận từ máy chủ. Nếu gửi lại, hệ thống sẽ kiểm tra cùng một yêu cầu.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra lại cùng yêu cầu' }));

  await waitFor(() => expect(submitDayOffRequest).toHaveBeenCalledTimes(2));
  expect(submitDayOffRequest.mock.calls[0][0].idempotencyKey).toBe('synthetic-request-key');
  expect(submitDayOffRequest.mock.calls[1][0].idempotencyKey).toBe('synthetic-request-key');
  expect(await screen.findByText('Yêu cầu đang chờ nhân viên duyệt. Lịch hiện có được giữ nguyên cho đến khi có quyết định.')).toBeVisible();
});

test('UC-79 shows both visit and spa pets in the affected-work box', async () => {
  const previewAffectedVisits = jest.fn().mockResolvedValue({
    visits: [], grooming: [{ id: 'cccccccccccccccccccccccc', code: 'GR-1234',
      startAt: '2026-10-20T03:00:00.000Z', checkedIn: false,
      pets: [{ id: 'dddddddddddddddddddddddd', name: 'Bông' }] }],
    withdrawalRequired: false
  });
  renderPanel({ previewAffectedVisits });
  await screen.findByText('Chưa có yêu cầu ngày nghỉ');
  expect(await screen.findByText(/Tại cửa hàng GR-1234/)).toBeVisible();
  expect(screen.getByText(/Bông/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Gửi yêu cầu ngày nghỉ' })).toBeEnabled();
});

test('UC-79 disables sending and explains the restriction when spa is checked in / starts inside 12h', async () => {
  const previewAffectedVisits = jest.fn().mockResolvedValue({
    visits: [], grooming: [{ id: 'cccccccccccccccccccccccc', code: 'GR-1234',
      startAt: '2026-10-20T03:00:00.000Z', checkedIn: true,
      pets: [{ id: 'dddddddddddddddddddddddd', name: 'Bông' }] }],
    withdrawalRequired: true
  });
  const { api } = renderPanel({ previewAffectedVisits });
  await screen.findByText('Chưa có yêu cầu ngày nghỉ');
  expect(await screen.findByText(/Có buổi chăm sóc hoặc lịch tại cửa hàng/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Gửi yêu cầu ngày nghỉ' })).toBeDisabled();
  expect(api.submitDayOffRequest).not.toHaveBeenCalled();
});

test('UC-79 withdraws only a pending request and keeps the same key on an uncertain result', async () => {
  const pending = { ...successResult().request, version: 0 };
  const load = jest.fn().mockResolvedValueOnce({ data: { expectedVersion: 4, requests: [pending] } })
    .mockResolvedValue({ data: { expectedVersion: 4, requests: [{ ...pending, state: 'WITHDRAWN', version: 1 }] } });
  const withdraw = jest.fn().mockResolvedValueOnce({ pending: true })
    .mockResolvedValueOnce({ id: pending.id, state: 'WITHDRAWN', version: 1 });
  renderPanel({ load, withdraw });
  fireEvent.click(await screen.findByRole('button', { name: 'Rút đơn' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm tra lại rút đơn' }));
  expect(await screen.findByText('Đã rút đơn')).toBeVisible();
  expect(withdraw.mock.calls[1]).toEqual(withdraw.mock.calls[0]);
  expect(withdraw.mock.calls[0]).toEqual([pending.id, 0, expect.any(String)]);
  expect(screen.queryByRole('button', { name: 'Rút đơn' })).toBeNull();
});
