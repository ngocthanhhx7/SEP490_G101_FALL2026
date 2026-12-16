import { jest } from '@jest/globals';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SitterDayOriginForm } from '../../src/pages/sitter/SitterDayOriginForm.jsx';
jest.mock('../../src/components/common/VietmapView.jsx', () => ({ VietmapView: ({ onSelect, disabled, coordinates }) => <><button type="button" disabled={disabled} onClick={() => onSelect([105.86, 21.02])}>Chọn ghim thử</button><output aria-label="Tâm bản đồ">{coordinates?.join(', ') ?? ''}</output></> }));
test('self declaration sends chosen pin and Vietnam day bounds, preserving the same uncertain operation', async () => {
  const api = { getOrigins: jest.fn().mockResolvedValue({ data: { version: 2, capabilityReady: true, items: [] } }), saveOrigin: jest.fn().mockRejectedValueOnce({ code: 'TIMEOUT' }).mockResolvedValueOnce({ data: { version: 3 } }) };
  render(<SitterDayOriginForm api={api} />);
  const save = await screen.findByRole('button', { name: 'Lưu điểm xuất phát' }); expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Ngày làm việc/), { target: { value: '2026-11-10' } }); fireEvent.click(screen.getByRole('button', { name: 'Chọn ghim thử' }));
  fireEvent.submit(save.closest('form'));
  await screen.findByText(/Chưa xác nhận được kết quả/);
  expect(screen.getByLabelText(/Ngày làm việc/)).toBeDisabled();
  fireEvent.submit(screen.getByRole('button', { name: 'Kiểm tra lại thao tác' }).closest('form'));
  await waitFor(() => expect(api.saveOrigin).toHaveBeenCalledTimes(2));
  expect(api.saveOrigin.mock.calls[1]).toEqual(api.saveOrigin.mock.calls[0]);
  expect(api.saveOrigin.mock.calls[0][0]).toEqual({ expectedVersion: 2, localDate: '2026-11-10', coordinates: [105.86, 21.02], availableFrom: '2026-11-10T08:00:00+07:00', availableUntil: '2026-11-10T18:00:00+07:00' });
});
test('employee without verified capability sees the next onboarding step', async () => {
  render(<SitterDayOriginForm api={{ getOrigins: jest.fn().mockResolvedValue({ data: { version: 0, capabilityReady: false, items: [] } }) }} />);
  await screen.findByText(/Nhờ Admin xác minh năng lực/);
  expect(screen.queryByRole('button', { name: 'Lưu điểm xuất phát' })).not.toBeInTheDocument();
});
test('search result moves the departure map and saves its coordinates', async () => {
  const api = { getOrigins: jest.fn().mockResolvedValue({ data: { version: 2, capabilityReady: true, items: [] } }),
    searchAddress: jest.fn().mockResolvedValue({ data: { provider: 'VIETMAP', items: [{ label: 'Điểm thử', provider: 'VIETMAP', refId: 'place-1' }] } }),
    resolveAddress: jest.fn().mockResolvedValue({ data: { coordinates: [105.9, 21.1] } }),
    saveOrigin: jest.fn().mockResolvedValue({ data: { version: 3 } }) };
  render(<SitterDayOriginForm api={api} />);
  await screen.findByRole('button', { name: 'Lưu điểm xuất phát' });
  fireEvent.change(screen.getByLabelText('Tìm địa chỉ'), { target: { value: 'Điểm thử' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tìm địa chỉ' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Điểm thử' }));
  await waitFor(() => expect(screen.getByLabelText('Tâm bản đồ')).toHaveTextContent('105.9, 21.1'));
  expect(api.searchAddress).toHaveBeenCalledWith('Điểm thử');
  expect(api.resolveAddress).toHaveBeenCalledWith({ provider: 'VIETMAP', refId: 'place-1' });
  fireEvent.change(screen.getByLabelText(/Ngày làm việc/), { target: { value: '2026-11-10' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Lưu điểm xuất phát' }).closest('form'));
  await waitFor(() => expect(api.saveOrigin).toHaveBeenCalledWith(expect.objectContaining({ coordinates: [105.9, 21.1] }), expect.any(String)));
});

test('saved day origin returns to the map and a new search cannot save the old point', async () => {
  let finishResolve;
  const api = { getOrigins: jest.fn().mockResolvedValue({ data: { version: 3, capabilityReady: true,
    items: [{ localDate: '2026-12-10', coordinates: [105.8, 21], availableFrom: '2026-12-10T01:00:00Z', availableUntil: '2026-12-10T11:00:00Z' }] } }),
    reverseAddress: jest.fn().mockResolvedValue({ data: { label: 'Phố Huế, Hà Nội' } }),
    searchAddress: jest.fn().mockResolvedValue({ data: { provider: 'VIETMAP', items: [{ label: 'Điểm mới', provider: 'VIETMAP', refId: 'place-2' }] } }),
    resolveAddress: jest.fn(() => new Promise(resolve => { finishResolve = resolve; })),
    saveOrigin: jest.fn().mockResolvedValue({ data: { version: 4 } }) };
  render(<SitterDayOriginForm api={api} />);
  const save = await screen.findByRole('button', { name: 'Lưu điểm xuất phát' });
  expect(await screen.findByText(/Điểm xuất phát: Phố Huế, Hà Nội/)).toBeInTheDocument();
  expect(screen.queryByText(/21\.00000, 105\.80000/)).not.toBeInTheDocument();
  expect(api.reverseAddress).toHaveBeenCalledWith([105.8, 21]);
  fireEvent.click(screen.getByRole('button', { name: 'Xem trên bản đồ' }));
  expect(screen.getByLabelText('Tâm bản đồ')).toHaveTextContent('105.8, 21');
  expect(screen.getByLabelText(/Có thể xuất phát từ/)).toHaveValue('08:00');
  expect(screen.getByLabelText(/Cần về điểm xuất phát trước/)).toHaveValue('18:00');
  fireEvent.change(screen.getByLabelText('Tìm địa chỉ'), { target: { value: 'Điểm mới' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tìm địa chỉ' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Điểm mới' }));
  expect(save).toBeDisabled();
  finishResolve({ data: { coordinates: [105.9, 21.1] } });
  await waitFor(() => expect(save).toBeEnabled());
  expect(screen.getByLabelText('Tâm bản đồ')).toHaveTextContent('105.9, 21.1');
  fireEvent.submit(save.closest('form'));
  await waitFor(() => expect(api.saveOrigin).toHaveBeenCalledWith(expect.objectContaining({ localDate: '2026-12-10', coordinates: [105.9, 21.1] }), expect.any(String)));
});

test('saved origin does not present coordinates as an address when reverse lookup fails', async () => {
  const api = { getOrigins: jest.fn().mockResolvedValue({ data: { version: 1, capabilityReady: true,
    items: [{ localDate: '2026-12-10', coordinates: [105.8, 21], availableFrom: '2026-12-10T01:00:00Z', availableUntil: '2026-12-10T11:00:00Z' }] } }),
    reverseAddress: jest.fn().mockRejectedValue(new Error('Map provider unavailable')) };
  render(<SitterDayOriginForm api={api} />);
  expect(await screen.findByText(/Điểm xuất phát: Chưa xác định được tên địa điểm/)).toBeInTheDocument();
  expect(screen.queryByText(/21\.00000|105\.80000/)).not.toBeInTheDocument();
});

test.each([true, false])('UC-29 keeps an explicit GPS pin for a saved day (GPS first: %s)', async gpsFirst => {
  const previous = Object.getOwnPropertyDescriptor(globalThis.navigator, 'geolocation');
  const getCurrentPosition = jest.fn(resolve => resolve({ coords: { longitude: 105.84, latitude: 21.04, accuracy: 15 }, timestamp: Date.now() }));
  Object.defineProperty(globalThis.navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } });
  try {
    const api = { getOrigins: jest.fn().mockResolvedValue({ data: { version: 2, capabilityReady: true, minDate: '2026-12-01', maxDate: '2026-12-31',
      items: [{ localDate: '2026-12-10', coordinates: [105.8, 21], availableFrom: '2026-12-10T02:00:00Z', availableUntil: '2026-12-10T11:00:00Z' }] } }),
      saveOrigin: jest.fn().mockResolvedValue({ data: { version: 3 } }) };
    render(<SitterDayOriginForm api={api} />);
    const locate = await screen.findByRole('button', { name: 'Sử dụng vị trí hiện tại' });
    expect(getCurrentPosition).not.toHaveBeenCalled();
    const date = screen.getByLabelText(/Ngày làm việc/);
    expect(date).toHaveAttribute('max', '2026-12-31');
    const select = () => fireEvent.change(date, { target: { value: '2026-12-10' } });
    if (!gpsFirst) select();
    fireEvent.click(locate);
    await waitFor(() => expect(screen.getByLabelText('Tâm bản đồ')).toHaveTextContent('105.84, 21.04'));
    if (gpsFirst) select();
    expect(screen.getByLabelText(/Có thể xuất phát từ/)).toHaveValue('09:00');
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(api.saveOrigin).not.toHaveBeenCalled();
    fireEvent.submit(screen.getByRole('button', { name: 'Lưu điểm xuất phát' }).closest('form'));
    await waitFor(() => expect(api.saveOrigin).toHaveBeenCalledWith(expect.objectContaining({ coordinates: [105.84, 21.04] }), expect.any(String)));
  } finally {
    if (previous) Object.defineProperty(globalThis.navigator, 'geolocation', previous);
    else delete globalThis.navigator.geolocation;
  }
});

test('UC-29 handles denied GPS permission and retains manual map selection', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis.navigator, 'geolocation');
  Object.defineProperty(globalThis.navigator, 'geolocation', { configurable: true,
    value: { getCurrentPosition: (_resolve, reject) => reject({ code: 1 }) } });
  try {
    const api = { getOrigins: jest.fn().mockResolvedValue({ data: { version: 0, capabilityReady: true, items: [] } }), saveOrigin: jest.fn() };
    render(<SitterDayOriginForm api={api} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sử dụng vị trí hiện tại' }));
    await screen.findByText(/Bạn chưa cấp quyền vị trí/);
    fireEvent.click(screen.getByRole('button', { name: 'Chọn ghim thử' }));
    expect(screen.getByLabelText('Tâm bản đồ')).toHaveTextContent('105.86, 21.02');
    expect(api.saveOrigin).not.toHaveBeenCalled();
  } finally {
    if (previous) Object.defineProperty(globalThis.navigator, 'geolocation', previous);
    else delete globalThis.navigator.geolocation;
  }
});
