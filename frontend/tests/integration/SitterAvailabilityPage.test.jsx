import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getSitterCalendarRange, SitterAvailabilityPage } from '../../src/pages/sitter/SitterAvailabilityPage.jsx';

const currentAvailability = { zone: 'Asia/Ho_Chi_Minh', expectedVersion: 4, effectiveFrom: '2026-10-14',
  workingWindows: [{ weekday: 1, startLocalTime: '09:00', endLocalTime: '12:00' }], areas: ['HCMC:D1'], dayOffDates: [],
  registrationContract: { employmentType: 'FULL_TIME', weeklyMinutes: 2400, shopHoursAllowed: true } };

function buildApi({ data = currentAvailability, saveAvailability = jest.fn(async () => ({ status: 200, data })) } = {}) {
  return { getAvailability: jest.fn(async () => ({ data })), saveAvailability };
}

describe('SitterAvailabilityPage', () => {
  test('the employee explicitly selects SHOP; old windows remain HOME and are not silently converted', async () => {
    const api = buildApi();
    render(<SitterAvailabilityPage api={api} now={new Date('2026-11-16T03:00:00Z')} />);
    const location = await screen.findByLabelText('Nơi làm việc');
    expect(location).toHaveValue('HOME');
    fireEvent.change(location, { target: { value: 'SHOP' } });
    const form = location.closest('form');
    fireEvent.submit(form);
    await waitFor(() => expect(api.saveAvailability).toHaveBeenCalledWith(expect.objectContaining({
      workingWindows: [{ weekday: 1, startLocalTime: '09:00', endLocalTime: '12:00', workLocation: 'SHOP' }]
    })));
  });
  test('shows the Sitter schedule in the canonical local timezone', async () => {
    render(<SitterAvailabilityPage api={buildApi()} />);
    expect(await screen.findByRole('heading', { name: 'Giờ có thể nhận việc' })).toBeInTheDocument();
    expect(screen.getByText('Giờ Việt Nam')).toBeInTheDocument();
    expect(await screen.findByLabelText('Ngày trong tuần')).toHaveValue('1');
    expect(screen.getByLabelText(/Bắt đầu/)).toHaveValue('09:00');
    expect(screen.getByLabelText(/Kết thúc/)).toHaveValue('12:00');
    expect(await screen.findByText(/API lịch ngày chưa được kết nối/)).toBeInTheDocument();
    expect(screen.queryByText(/customer|địa chỉ/i)).not.toBeInTheDocument();
  });

  test('loads and displays an inclusive 31-day calendar in the Sitter timezone', async () => {
    const now = new Date('2026-10-31T18:00:00.000Z');
    expect(getSitterCalendarRange(now)).toEqual({ fromLocalDate: '2026-11-01', toLocalDate: '2026-12-01' });
    const listCalendar = jest.fn(async ({ fromLocalDate }) => ({ data: [
      { localDate: fromLocalDate, available: true, isDayOff: false,
        windows: [{ weekday: 7, startLocalTime: '09:00', endLocalTime: '12:00' }] },
    ] }));
    const api = { ...buildApi(), listCalendar };
    const { container } = render(<SitterAvailabilityPage api={api} now={now} />);
    await waitFor(() => expect(listCalendar).toHaveBeenCalledWith({
      fromLocalDate: '2026-11-01', toLocalDate: '2026-12-01', signal: expect.anything(),
    }));
    const displayedDate = container.querySelector('.sitter-availability__calendar-day time');
    expect(displayedDate).toHaveAttribute('dateTime', '2026-11-01');
    expect(screen.getByText('Có thể nhận việc')).toBeInTheDocument();
    expect(within(displayedDate.closest('.sitter-availability__calendar-day')).getByText(/09:00.*12:00/)).toBeInTheDocument();
  });

  test('sends local intervals, current version and an idempotency key, then reloads server state', async () => {
    const updated = { ...currentAvailability, expectedVersion: 5,
      workingWindows: [{ weekday: 1, startLocalTime: '10:00', endLocalTime: '13:00' }] };
    const api = buildApi({ saveAvailability: jest.fn(async () => ({ status: 200, data: updated })) });
    render(<SitterAvailabilityPage api={api} now={new Date('2026-10-30T03:00:00Z')} createOperationKey={() => 'operation-key-0001'} />);
    await screen.findByRole('heading', { name: 'Giờ có thể nhận việc' });
    await screen.findByLabelText(/Bắt đầu/);
    fireEvent.change(screen.getByLabelText(/Bắt đầu/), { target: { value: '10:00' } });
    fireEvent.change(screen.getByLabelText(/Kết thúc/), { target: { value: '13:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu lịch' }));
    await waitFor(() => expect(api.saveAvailability).toHaveBeenCalledWith({
      zone: 'Asia/Ho_Chi_Minh', effectiveFrom: '2026-10-30', expectedVersion: 4,
      idempotencyKey: 'operation-key-0001',
      workingWindows: [{ weekday: 1, startLocalTime: '10:00', endLocalTime: '13:00' }]
    }));
    await waitFor(() => expect(api.getAvailability).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Thay đổi của bạn đã được lưu.')).toBeInTheDocument();
  });

  test('keeps the old schedule and directs confirmed-visit conflicts to Staff', async () => {
    const saveAvailability = jest.fn(async () => {
      const error = new Error('CONFIRMED_VISIT_CONFLICT');
      error.status = 409;
      error.code = 'CONFIRMED_VISIT_CONFLICT';
      throw error;
    });
    const api = buildApi({ saveAvailability });
    render(<SitterAvailabilityPage api={api} createOperationKey={() => 'operation-key-0002'} />);
    await screen.findByRole('heading', { name: 'Giờ có thể nhận việc' });
    await screen.findByLabelText(/Bắt đầu/);
    fireEvent.click(screen.getByRole('button', { name: 'Lưu lịch' }));
    expect(await screen.findByText(/nhờ Staff xử lý trước/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Bắt đầu/)).toHaveValue('09:00');
    expect(screen.queryByText('Thay đổi của bạn đã được lưu.')).not.toBeInTheDocument();
    expect(api.getAvailability).toHaveBeenCalledTimes(1);
  });

  test('shows empty, loading integration, error and forbidden states without a mock success', async () => {
    const emptyApi = buildApi({ data: null });
    render(<SitterAvailabilityPage api={emptyApi} />);
    expect(await screen.findByText('Bạn chưa khai báo giờ làm việc')).toBeInTheDocument();
    expect(screen.getByText('Thêm các khung giờ lặp hằng tuần và chọn khu vực phục vụ.')).toBeInTheDocument();

    const { unmount } = render(<SitterAvailabilityPage />);
    expect(await screen.findByText(/API lịch Sitter chưa được kết nối/)).toBeInTheDocument();
    unmount();

    const forbiddenApi = { getAvailability: jest.fn(async () => { const error = new Error(); error.status = 403; throw error; }) };
    render(<SitterAvailabilityPage api={forbiddenApi} />);
    expect(await screen.findByText('Chỉ Sitter được phép xem lịch của chính mình.')).toBeInTheDocument();

    const failingApi = { getAvailability: jest.fn(async () => { throw new Error('offline'); }) };
    render(<SitterAvailabilityPage api={failingApi} />);
    expect(await screen.findByText('Lịch chưa được tải; không có dữ liệu Customer trong màn hình này.')).toBeInTheDocument();
  });

  test('reuses the same operation key after an uncertain acknowledgement', async () => {
    const api = buildApi({ saveAvailability: jest.fn()
      .mockRejectedValueOnce({ code: 'TIMEOUT' })
      .mockResolvedValueOnce({ expectedVersion: 5, status: 200 }) });
    render(<SitterAvailabilityPage api={api} createOperationKey={() => 'stable-operation-key'} />);
    await screen.findByRole('combobox', { name: 'Ngày trong tuần' });
    fireEvent.click(screen.getByRole('button', { name: /l.*u l.*ch/i }));
    expect(await screen.findByRole('button', { name: /ki.*m tra y.*u c.*u/i })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: /ki.*m tra y.*u c.*u/i }));
    await waitFor(() => expect(api.saveAvailability).toHaveBeenCalledTimes(2));
    expect(api.saveAvailability.mock.calls[0][0].idempotencyKey).toBe('stable-operation-key');
    expect(api.saveAvailability.mock.calls[1][0].idempotencyKey).toBe('stable-operation-key');
  });

  test('announces a 202 response as pending instead of success', async () => {
    const api = buildApi({ saveAvailability: jest.fn(async () => ({ status: 202, pending: true })) });
    render(<SitterAvailabilityPage api={api} createOperationKey={() => 'operation-key-0003'} />);
    await screen.findByRole('heading', { name: 'Giờ có thể nhận việc' });
    await screen.findByLabelText(/Bắt đầu/);
    fireEvent.click(screen.getByRole('button', { name: 'Lưu lịch' }));
    expect(await screen.findByRole('button', { name: /ki.*m tra y.*u c.*u/i })).toBeEnabled();
    expect(screen.queryByText('Thay đổi của bạn đã được lưu.')).not.toBeInTheDocument();
  });

  test('keeps a future effective date and explains the missing contract without claiming a save', async () => {
    const api = buildApi({ data: { ...currentAvailability, effectiveFrom: '2026-11-05' },
      saveAvailability: jest.fn().mockRejectedValue({ status: 409, code: 'CONTRACT_REQUIRED' }) });
    render(<SitterAvailabilityPage api={api} now={new Date('2026-10-30T03:00:00Z')} />);
    const date = await screen.findByLabelText(/Áp dụng từ ngày/);
    await waitFor(() => expect(date).toHaveValue('2026-11-05'));
    expect(date).toHaveAttribute('min', '2026-10-30');
    fireEvent.click(screen.getByRole('button', { name: 'Lưu lịch' }));
    expect(await screen.findByText(/Hãy liên hệ Admin để xác minh hợp đồng/)).toBeVisible();
    expect(screen.queryByText('Thay đổi của bạn đã được lưu.')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Bắt đầu/)).toHaveValue('09:00');
  });
});

test('copies only to empty weekdays and keeps the saved shop location and weekend draft', async () => {
  const api = buildApi({ data: { ...currentAvailability, workingWindows: [
    { weekday: 1, startLocalTime: '09:00', endLocalTime: '12:00', workLocation: 'SHOP' },
    { weekday: 3, startLocalTime: '14:00', endLocalTime: '16:00' }
  ] } });
  render(<SitterAvailabilityPage api={api} createOperationKey={() => 'operation-key-copy'} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm khung giờ Chủ Nhật' }));
  fireEvent.click(screen.getByRole('button', { name: 'Chép giờ Thứ Hai sang ngày trong tuần chưa có lịch' }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu lịch' }));
  await waitFor(() => expect(api.saveAvailability).toHaveBeenCalledTimes(1));
  expect(api.saveAvailability.mock.calls[0][0].workingWindows).toEqual(expect.arrayContaining([
    ...[1, 2, 4, 5].map(weekday => ({ weekday, startLocalTime: '09:00', endLocalTime: '12:00', workLocation: 'SHOP' })),
    { weekday: 3, startLocalTime: '14:00', endLocalTime: '16:00' },
    { weekday: 7, startLocalTime: '09:00', endLocalTime: '17:00' }
  ]));
  expect(api.saveAvailability.mock.calls[0][0].workingWindows).toHaveLength(6);
});

test('adds a work interval by clicking a cell in the recurring timetable', async () => {
  const api = buildApi();
  render(<SitterAvailabilityPage api={api} now={new Date('2026-11-16T03:00:00Z')} createOperationKey={() => 'operation-grid'} />);
  const timeline = await screen.findByRole('group', { name: 'Thêm khung giờ trên lịch' });
  fireEvent.click(within(timeline).getByRole('button', { name: /thứ ba, 15:30/i }));
  expect(within(timeline).getByText('15:30–16:30')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Lưu lịch' }));
  await waitFor(() => expect(api.saveAvailability).toHaveBeenCalledWith(expect.objectContaining({
    workingWindows: expect.arrayContaining([{ weekday: 2, startLocalTime: '15:30', endLocalTime: '16:30' }])
  })));
});

test('saved calendar carries overnight hours to the next date and updates the details when paging', async () => {
  const now = new Date('2026-11-16T02:00:00Z');
  const api = { ...buildApi(), listCalendar: async () => ({ data: [
    { localDate: '2026-11-16', available: true, windows: [{ startLocalTime: '22:00', endLocalTime: '02:00' }] },
    { localDate: '2026-11-17', available: false, windows: [] },
    { localDate: '2026-11-24', available: false, windows: [] }
  ] }) };
  const { container } = render(<SitterAvailabilityPage api={api} now={now} />);
  const calendar = within(await screen.findByRole('group', { name: 'Lịch trong 31 ngày' }));
  fireEvent.click(within(calendar.getByRole('group', { name: 'Các ngày trong tuần' })).getByRole('button', { name: /17 tháng 11/ }));
  const detail = () => container.querySelector('.sitter-availability__calendar-day');
  expect(within(detail()).getByText('00:00–02:00')).toBeVisible();
  fireEvent.click(calendar.getByRole('button', { name: 'Tuần sau' }));
  expect(detail().querySelector('time')).toHaveAttribute('datetime','2026-11-24');
});

test.each([
  ['FULL_TIME', 2400, [8, 8, 8, 8, 8]],
  ['PART_TIME', 1200, [8, 8, 4]]
])('UC-29 accepts exactly the %s weekly cap and blocks an extra hour before PUT', async (employmentType, weeklyMinutes, days) => {
  const workingWindows = days.map((hours, index) => ({ weekday: index + 1, startLocalTime: '08:00',
    endLocalTime: `${String(8 + hours).padStart(2, '0')}:00`, ...(index === 1 && employmentType === 'FULL_TIME' ? { workLocation: 'SHOP' } : {}) }));
  const api = buildApi({ data: { ...currentAvailability, workingWindows, registrationContract: { employmentType, weeklyMinutes, state: 'ACTIVE' } } });
  render(<SitterAvailabilityPage api={api} now={new Date('2026-10-30T03:00:00Z')} />);
  await screen.findByRole('region', { name: 'Chủ Nhật' });
  const submit = screen.getByRole('button', { name: 'Lưu lịch' });
  await waitFor(() => expect(screen.getAllByLabelText(/Bắt đầu/)).toHaveLength(days.length));
  fireEvent.click(submit);
  await waitFor(() => expect(api.saveAvailability).toHaveBeenCalledTimes(1));
  await screen.findByText('Thay đổi của bạn đã được lưu.');
  const sunday = await screen.findByRole('region', { name: 'Chủ Nhật' });
  fireEvent.click(within(sunday).getByRole('button', { name: /Thêm khung giờ/ }));
  fireEvent.change(within(sunday).getByLabelText(/Kết thúc/), { target: { value: '10:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu lịch' }));
  expect(await screen.findByText(`Tổng giờ làm trong tuần tối đa ${weeklyMinutes / 60} giờ theo hợp đồng. Hiện đang có ${weeklyMinutes / 60 + 1} giờ.`)).toBeVisible();
  expect(api.saveAvailability).toHaveBeenCalledTimes(1);
});

test('UC-29 shows 8.5 hours directly under the affected day and does not send a PUT', async () => {
  const api = buildApi({ data: { ...currentAvailability,
    workingWindows: [{ weekday: 1, startLocalTime: '08:00', endLocalTime: '16:30' }] } });
  render(<SitterAvailabilityPage api={api} />);
  const monday = await screen.findByRole('region', { name: 'Thứ Hai' });
  await within(monday).findByLabelText(/Kết thúc/);
  fireEvent.click(screen.getByRole('button', { name: 'Lưu lịch' }));
  expect(await within(monday).findByText('Một ngày làm tối đa 8 giờ. Thứ Hai đang có 8,5 giờ.')).toBeVisible();
  expect(api.saveAvailability).not.toHaveBeenCalled();
});

test('UC-29 prevents a zero-length interval and puts MSG87 below the end time', async () => {
  const api = buildApi();
  render(<SitterAvailabilityPage api={api} />);
  const end = await screen.findByLabelText(/Kết thúc/);
  fireEvent.change(end, { target: { value: '09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu lịch' }));
  expect(end).toHaveAccessibleDescription('Giờ kết thúc phải sau giờ bắt đầu.');
  expect(api.saveAvailability).not.toHaveBeenCalled();
});

test('UC-29 saves weekly hours and selected work areas in one versioned request', async () => {
  const data = { ...currentAvailability, areas: ['DISTRICT_HAI_BA_TRUNG'] };
  const api = buildApi({ data, saveAvailability: jest.fn().mockResolvedValue({ status: 200, data: {
    ...data, expectedVersion: 5, areas: ['DISTRICT_THANH_XUAN'], workingWindows: []
  } }) });
  api.load = jest.fn().mockResolvedValue({ data: { expectedVersion: 4, selectedCodes: data.areas, options: [
    { code: 'DISTRICT_HAI_BA_TRUNG', level: 'DISTRICT', label: 'Hai Bà Trưng' },
    { code: 'DISTRICT_THANH_XUAN', level: 'DISTRICT', label: 'Thanh Xuân' }
  ] } });
  api.save = jest.fn();
  render(<SitterAvailabilityPage api={api} createOperationKey={() => 'uc29-combined-key'} />);
  const monday = await screen.findByRole('switch', { name: 'Làm việc Thứ Hai' });
  await waitFor(() => expect(monday).toBeChecked());
  fireEvent.click(monday);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Hai Bà Trưng' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Thanh Xuân' }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
  await waitFor(() => expect(api.saveAvailability).toHaveBeenCalledWith(expect.objectContaining({
    areas: ['DISTRICT_THANH_XUAN'], workingWindows: [], expectedVersion: 4, idempotencyKey: 'uc29-combined-key'
  })));
  expect(api.save).not.toHaveBeenCalled();
  expect(await screen.findByText('Thay đổi của bạn đã được lưu.')).toBeInTheDocument();
});

test('UC-29 blocks combined saving when area and schedule versions disagree', async () => {
  const api = buildApi();
  api.load = jest.fn().mockResolvedValue({ data: { expectedVersion: 5, selectedCodes: [], options: [] } });
  render(<SitterAvailabilityPage api={api} />);
  await screen.findByText(/Cần dữ liệu giờ làm và khu vực cùng phiên bản/);
  expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).toBeDisabled();
  expect(api.saveAvailability).not.toHaveBeenCalled();
});

test('UC-29 shows MSG89 for the day with overlapping hours', async () => {
  const api = buildApi({ data: { ...currentAvailability, workingWindows: [
    { weekday: 1, startLocalTime: '09:00', endLocalTime: '12:00' },
    { weekday: 1, startLocalTime: '10:00', endLocalTime: '13:00' }
  ] } });
  render(<SitterAvailabilityPage api={api} />);
  await waitFor(() => expect(screen.getAllByLabelText(/Bắt đầu/)).toHaveLength(2));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu lịch' }));
  expect(within(screen.getByRole('region', { name: 'Thứ Hai' })).getByText('Hai khung giờ của Thứ Hai bị trùng nhau.')).toBeVisible();
  expect(api.saveAvailability).not.toHaveBeenCalled();
});

test('UC-29 keeps hour limits and accepted-work warning without the redundant footer', async () => {
  const api = buildApi({ data: { ...currentAvailability, registrationContract: {
    ...currentAvailability.registrationContract, weeklyMinutes: 1200
  } } });
  render(<SitterAvailabilityPage api={api} />);
  expect(await screen.findByText(/Tối đa 8 giờ\/ngày và 20 giờ\/tuần theo hợp đồng/)).toBeVisible();
  expect(screen.getByText(/Thay đổi giờ làm hoặc khu vực phục vụ không được ảnh hưởng đến các buổi đã nhận/)).toBeVisible();
  expect(screen.queryByText('Khi thay đổi lịch')).not.toBeInTheDocument();
});

test('UC-29 province filter keeps native labelled selection and filters without changing registered areas', async () => {
  const data = { ...currentAvailability, areas: ['DISTRICT_THANH_XUAN'] };
  const api = buildApi({ data });
  api.save = jest.fn();
  api.load = jest.fn().mockResolvedValue({ data: { expectedVersion: 4, selectedCodes: data.areas, options: [
    { code: 'PROVINCE_HN', level: 'PROVINCE', label: 'Ha Noi', enabled: true },
    { code: 'PROVINCE_HCM', level: 'PROVINCE', label: 'Ho Chi Minh', enabled: true },
    { code: 'DISTRICT_THANH_XUAN', level: 'DISTRICT', parentCode: 'PROVINCE_HN', label: 'Thanh Xuan', enabled: true },
    { code: 'DISTRICT_1', level: 'DISTRICT', parentCode: 'PROVINCE_HCM', label: 'District 1', enabled: true }
  ] } });
  render(<SitterAvailabilityPage api={api} />);
  const picker = await screen.findByRole('combobox', { name: /T.nh, th.nh ph./ });
  expect(picker.tagName).toBe('SELECT');
  expect(picker).toHaveValue('');
  picker.focus();
  expect(picker).toHaveFocus();
  fireEvent.change(picker, { target: { value: 'PROVINCE_HCM' } });
  expect(picker).toHaveValue('PROVINCE_HCM');
  expect(picker).toHaveFocus();
  expect(screen.getByRole('checkbox', { name: 'District 1' })).toBeVisible();
  expect(screen.queryByRole('checkbox', { name: 'Thanh Xuan' })).not.toBeInTheDocument();
  fireEvent.change(picker, { target: { value: '' } });
  expect(screen.getByRole('checkbox', { name: 'Thanh Xuan' })).toBeChecked();
  expect(api.saveAvailability).not.toHaveBeenCalled();
});
