import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll } from '@jest/globals';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { SitterManagementPage } from '../../src/pages/staff/SitterManagementPage.jsx';
import { SitterManagementDetailPage } from '../../src/pages/staff/SitterManagementDetailPage.jsx';
import { EmployeeDispatchPage } from '../../src/pages/staff/EmployeeDispatchPage.jsx';
import { createSitterManagementApi } from '../../src/services/sitter-management-api.js';

const id = 'a'.repeat(24), appId = 'b'.repeat(24);
const sitter = { id, code: 'NV-2026-000001', displayName: 'Nguyễn Hà (Demo)', accountState: 'ACTIVE', demo: true, status: 'ACTIVE', profileState: 'APPROVED',
  areas: ['DISTRICT_TAY_HO'], employmentType: 'PART_TIME', capabilityActive: true };
const area = { code: 'DISTRICT_TAY_HO', label: 'Khu vực Tây Hồ' };
const asOf = '2026-10-30T10:00:00Z';
beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = jest.fn(function () { this.setAttribute('open', ''); });
  window.HTMLDialogElement.prototype.close = jest.fn(function () { this.removeAttribute('open'); });
});
function fixture() {
  return {
    list: jest.fn().mockResolvedValue({ data: { items: [sitter], total: 42, areas: [area], nextCursor: 'next', asOf } }),
    reports: jest.fn().mockResolvedValue({ data: { asOf, from: '2026-10-01', to: '2026-10-30', counts: { total: 42, real: 0, demo: 42, active: 42, suspended: 0, missingContract: 0 },
      visitsAvailable: true, work: [], coverage: [{ code: area.code, count: 2 }] } }),
    get: jest.fn().mockResolvedValue({ data: { ...sitter, asOf, areaCatalog: [area], statusVersion: 2, contracts: [{ employmentType: 'PART_TIME', weeklyMinutes: 1200, effectiveAt: asOf, version: 1 }],
      application: { id: appId, experience: 'Kinh nghiệm mẫu', requestedServices: ['home-care'], workAreas: [area.code], ageEligible: true },
      profile: { bio: 'Giới thiệu mẫu', state: 'APPROVED', areas: [area.code] }, capabilities: { active: true, maxPets: 2, maxWeightKg: 15, species: ['DOG'], areas: [area.code], allowedTraits: [], services: [] },
      rating: { available: true, count: 0, average: null },
      availability: { state: 'ACTIVE', workingWindows: [{ weekday: 2, startLocalTime: '08:00', endLocalTime: '12:00' }], areas: [area.code], dayOffDates: [] },
      audit: [], contractVersion: 1, permissions: { manageContract: true, manageStatus: true, reviewApplication: true } } }),
    activity: jest.fn().mockResolvedValue({ data: { items: [], from: '2026-10-01', to: '2026-10-30', nextCursor: null, asOf } }),
    changeStatus: jest.fn().mockResolvedValue({ data: { status: 'SUSPENDED', version: 3 } })
  };
}
function mount(api, detail = false, payrollApi) {
  render(<MemoryRouter initialEntries={[detail ? '/admin/sitters/' + id : '/admin/sitters']}><Routes>
    <Route path="/admin/sitters" element={<SitterManagementPage api={api} />} />
    <Route path="/admin/sitters/:userId" element={<SitterManagementDetailPage api={api} payrollApi={payrollApi} />} />
  </Routes></MemoryRouter>);
}
test('operational table, truthful source counts, filters, cursor reset and detail navigation', async () => {
  const api = fixture(); mount(api);
  await screen.findByText('Nguyễn Hà (Demo)');
  expect(screen.getByRole('table')).toBeInTheDocument(); expect(screen.getByText('0 hồ sơ thực · 42 hồ sơ Demo')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Trang sau'));
  await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'next' }), expect.anything()));
  fireEvent.change(screen.getByLabelText('Nguồn dữ liệu'), { target: { value: 'REAL' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lọc' }));
  await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: '', source: 'REAL' }), expect.anything()));
  fireEvent.click(await screen.findByText('Nguyễn Hà (Demo)'));
  await screen.findByText('Kinh nghiệm mẫu'); expect(api.get).toHaveBeenCalledWith(id, expect.anything());
});

test('IT-N47: Admin pet sitter list hides suspended status filter and does not add out-of-spec application links', async () => {
  const api = fixture();
  mount(api);
  await screen.findByText('Nguyễn Hà (Demo)');
  expect(screen.queryByLabelText('Hoạt động')).not.toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'Tạm ngưng' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /hồ sơ ứng tuyển/i })).not.toBeInTheDocument();
  expect(api.list).toHaveBeenCalledWith(
    expect.not.objectContaining({ status: 'SUSPENDED' }),
    expect.anything()
  );
});
test('profile tabs show contracts, time windows, ratings without invented history and scoped activity', async () => {
  const api = fixture(); mount(api, true);
  await screen.findByText('Chưa có đánh giá đã công khai');
  fireEvent.click(screen.getByRole('button', { name: 'Năng lực và hợp đồng' }));
  expect(screen.getByText('20 giờ')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Lịch làm việc' }));
  expect(screen.getByText('08:00')).toBeInTheDocument(); expect(screen.getByText('Thứ 3')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Công việc' })); await screen.findByText('Chưa có công việc trong kỳ.');
  fireEvent.click(screen.getByRole('button', { name: '7 ngày' }));
  await waitFor(() => expect(api.activity).toHaveBeenLastCalledWith(id, expect.objectContaining({ days: 7, cursor: '' }), expect.anything()));
});
test.each([['2026-12-26', '26/12/2026'], [undefined, '27/12/2026']])(
  'ST-ONB-23 displays the correct sitter contract end day with endsOn %s', async (endsOn, expected) => {
    const api = fixture();
    const { data } = await api.get();
    Object.assign(data.contracts[0], { endsOn, endsAt: '2026-12-26T17:00:00.000Z' });
    mount(api, true);
    fireEvent.click(await screen.findByRole('button', { name: 'Năng lực và hợp đồng' }));
    expect(screen.getByText('Kết thúc').nextElementSibling).toHaveTextContent(expected);
  }
);

test('uncertain status response freezes reason and retries the identical version and operation key', async () => {
  const api = fixture(); api.changeStatus.mockRejectedValueOnce({ code: 'TIMEOUT' }); mount(api, true);
  fireEvent.click(await screen.findByRole('button', { name: 'Tạm ngưng' }));
  fireEvent.change(screen.getByLabelText('Lý do'), { target: { value: 'Lý do mẫu hợp lệ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận' }));
  await screen.findByText('Chưa hoàn tất'); expect(screen.getByLabelText('Lý do')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại cùng thao tác' }));
  await waitFor(() => expect(api.changeStatus).toHaveBeenCalledTimes(2));
  expect(api.changeStatus.mock.calls[0]).toEqual(api.changeStatus.mock.calls[1]);
  expect(api.changeStatus.mock.calls[0][0]).toMatchObject({ applicationId: appId, expectedVersion: 2, action: 'SUSPEND' });
});
test('Staff projection hides Admin commands and application link', async () => {
  const api = fixture(), data = (await api.get()).data; data.permissions = { manageStatus: false, reviewApplication: false };
  delete data.application.id; api.get.mockResolvedValue({ data }); mount(api, true);
  await screen.findByText('Kinh nghiệm mẫu');
  expect(screen.queryByRole('button', { name: 'Tạm ngưng' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Hồ sơ ứng tuyển' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Năng lực và hợp đồng' }));
  expect(screen.queryByRole('button', { name: 'Xác minh hợp đồng đã ký' })).not.toBeInTheDocument();
});
test('API adapter rejects malformed projections and status pending responses', async () => {
  const request = jest.fn().mockResolvedValue({ data: { asOf, items: [], total: -1 } }); const api = createSitterManagementApi(request);
  await expect(api.list({})).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  request.mockResolvedValue({ pending: true });
  await expect(api.changeStatus({ applicationId: appId, idempotencyKey: 'stable-key' })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('Admin records a contract for the selected sitter with the server version and retries the same uncertain command', async () => {
  const api = fixture(), data = (await api.get()).data;
  data.contracts = []; data.contractVersion = 3; api.get.mockResolvedValue({ data });
  const payroll = { contract: jest.fn().mockRejectedValueOnce({ code: 'TIMEOUT' }).mockResolvedValueOnce({ id: appId, version: 4 }) };
  mount(api, true, payroll);
  await screen.findByText('Kinh nghiệm mẫu');
  fireEvent.click(screen.getByRole('button', { name: 'Năng lực và hợp đồng' }));
  fireEvent.click(screen.getByRole('button', { name: 'Xác minh hợp đồng đã ký' }));
  expect(screen.getByLabelText('Mã nhân viên')).toHaveValue(id);
  expect(screen.getByLabelText('Mã nhân viên')).toHaveAttribute('readonly');
  expect(screen.getByLabelText('Phiên bản hợp đồng hiện tại')).toHaveValue(3);
  const form = screen.getByText('Lưu hợp đồng đã xác minh').closest('form');
  for (const [name, value] of Object.entries({ weeklyMinutes: '2400', signedAt: '2026-10-01', effectiveAt: '2026-10-30',
    contractReference: 'synthetic-signed', workplaceRegion: '1', workplaceReference: 'Synthetic verified workplace' }))
    fireEvent.change(form.elements[name], { target: { value } });
  fireEvent.submit(form);
  await screen.findByText('Chưa lưu hợp đồng');
  expect(screen.getByLabelText('Ngày ký')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra lại cùng yêu cầu' }));
  await waitFor(() => expect(payroll.contract).toHaveBeenCalledTimes(2));
  expect(payroll.contract.mock.calls[0]).toEqual(payroll.contract.mock.calls[1]);
  expect(payroll.contract.mock.calls[0][0]).toMatchObject({ employeeId: id, expectedVersion: 3 });
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
});

test('ST-ONB-04 starts with the applicant preference and still lets the Admin record a different type', async () => {
  const api = fixture(), data = (await api.get()).data;
  api.get.mockResolvedValue({ data: { ...data, employmentType: 'FULL_TIME', application: { ...data.application, employmentType: 'PART_TIME' } } });
  mount(api, true, { contract: jest.fn() });
  await screen.findByText('Kinh nghiệm mẫu');
  fireEvent.click(screen.getByRole('button', { name: 'Năng lực và hợp đồng' }));
  fireEvent.click(screen.getByRole('button', { name: 'Xác minh hợp đồng đã ký' }));
  const type = screen.getByLabelText('Hình thức làm việc');
  expect(type).toHaveValue('PART_TIME');
  expect(screen.getByLabelText('Lương gross/tháng (VND)')).toHaveValue('3000000');
  fireEvent.change(type, { target: { value: 'FULL_TIME' } });
  expect(screen.getByLabelText('Lương gross/tháng (VND)')).toHaveValue('10000000');
});

test('ST-ONB-14 shows MSG87 under end date and prior start-date conflict at top of contract form', async () => {
  const api = fixture();
  const payroll = {
    contract: jest.fn().mockRejectedValueOnce({
      status: 422,
      code: 'VALIDATION_FAILED',
      reasonCode: 'CONTRACT_EFFECTIVE_DATE_NOT_AFTER_PRIOR',
      sitterName: 'Nguyễn Hà (Demo)',
      effectiveAt: '2026-11-26T00:00:00+07:00'
    })
  };
  mount(api, true, payroll);
  await screen.findByText('Kinh nghiệm mẫu');
  fireEvent.click(screen.getByRole('button', { name: 'Năng lực và hợp đồng' }));
  fireEvent.click(screen.getByRole('button', { name: 'Xác minh hợp đồng đã ký' }));
  const form = screen.getByText('Lưu hợp đồng đã xác minh').closest('form');
  for (const [name, value] of Object.entries({
    weeklyMinutes: '2400', signedAt: '2026-11-20', effectiveAt: '2026-11-26', endsAt: '2026-11-25',
    contractReference: 'synthetic-reversed', workplaceRegion: '1', workplaceReference: 'Cầu Giấy'
  })) {
    fireEvent.change(form.elements[name], { target: { value } });
  }
  fireEvent.submit(form);
  expect(await screen.findByText('Ngày kết thúc phải sau ngày bắt đầu.')).toBeVisible();
  expect(payroll.contract).not.toHaveBeenCalled();

  fireEvent.change(form.elements.endsAt, { target: { value: '2026-12-26' } });
  expect(screen.queryByText('Ngày kết thúc phải sau ngày bắt đầu.')).not.toBeInTheDocument();
  fireEvent.submit(form);
  expect(await screen.findByText(
    'Nguyễn Hà (Demo) đã có hợp đồng từ ngày 26/11/2026. Hợp đồng mới phải bắt đầu sau ngày đó.'
  )).toBeVisible();
});

test('selected sitter reaches invitation command and cannot replace customer directed choice', async () => {
  const invite = jest.fn().mockResolvedValue({ data: { state: 'PENDING' } }), api = { invite,
    plans: async () => ({ data: { items: [] } }),
    visitBoard: async () => ({ data: { tab: 'needs-action', counts: { needsAction: 2, needsActionLimited: false }, hasMore: false, items: [
      { id: 'visit1', bookingId: '6720a1b2c3d4e5f6a7b8c911', version: 4, state: 'SCHEDULED', serviceName: 'Ca hệ thống', startAt: asOf, endAt: asOf, reasons: [{ code: 'NO_SITTER_TO_OFFER', late: false, ms: 3600000 }] },
      { id: 'visit2', bookingId: '6720a1b2c3d4e5f6a7b8c912', version: 5, state: 'SCHEDULED', serviceName: 'Ca chỉ định khác', startAt: asOf, endAt: asOf, reasons: [{ code: 'NO_SITTER_TO_OFFER', late: false, ms: 3600000 }] }
    ] } }),
    queue: async () => ({ data: { items: [
      { id: 'visit1', version: 4, dispatchState: 'NEEDS_STAFF', serviceName: 'Ca hệ thống', startAt: asOf, endAt: asOf },
      { id: 'visit2', version: 5, dispatchState: 'NEEDS_STAFF', serviceName: 'Ca chỉ định khác', requestedSitterId: appId, startAt: asOf, endAt: asOf }
    ] } }) };
  render(<MemoryRouter><EmployeeDispatchPage api={api} selectedSitter={id} /></MemoryRouter>);
  const rows = await screen.findAllByRole('button', { name: 'Giao người' });
  fireEvent.click(rows[1]);
  expect(await screen.findByRole('button', { name: 'Mời người đã chọn' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Đóng' }));
  fireEvent.click((await screen.findAllByRole('button', { name: 'Giao người' }))[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Mời người đã chọn' }));
  await waitFor(() => expect(invite).toHaveBeenCalledWith('visit1', 4, expect.any(String), id));
});


test('Admin can verify actual newcomer capability without manufacturing ratings or origins', async () => {
  const api = fixture(), data = (await api.get()).data;
  data.permissions.manageCapability = true; data.capabilities = null;
  data.serviceCatalog = [{ id: 'd'.repeat(24), code: 'nail-trimming', name: 'Cắt móng' }];
  data.traitCatalog = [{ code: 'slow-introduction', label: 'Cần làm quen chậm' }];
  api.get.mockResolvedValue({ data }); api.saveCapability = jest.fn().mockResolvedValue({ data: { userId: id, version: 1 } });
  mount(api, true); await screen.findByText('Kinh nghiệm mẫu');
  fireEvent.click(screen.getByRole('button', { name: 'Năng lực và hợp đồng' }));
  fireEvent.click(screen.getByLabelText('Cắt móng')); fireEvent.click(screen.getByLabelText('Chó'));
  fireEvent.click(screen.getByLabelText('Cần làm quen chậm'));
  fireEvent.change(screen.getByLabelText(/Căn cứ xác minh \/ lý do/), { target: { value: 'Đã kiểm tra kỹ năng thực tế' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Lưu xác minh năng lực' }).closest('form'));
  await waitFor(() => expect(api.saveCapability).toHaveBeenCalledWith(id, expect.objectContaining({ expectedVersion: 0, species: ['DOG'], serviceIds: ['d'.repeat(24)], allowedTraits: ['slow-introduction'], reason: 'Đã kiểm tra kỹ năng thực tế' }), expect.any(String)));
  expect(api.saveCapability.mock.calls[0][1]).not.toHaveProperty('starts');
  expect(api.saveCapability.mock.calls[0][1]).not.toHaveProperty('rating');
});

test('Staff sees why capability verification cannot be saved yet', async () => {
  const api = fixture(), data = (await api.get()).data;
  data.permissions.manageCapability = true; data.capabilities = null;
  data.serviceCatalog = [{ id: 'd'.repeat(24), code: 'nail-trimming', name: 'Cắt móng' }];
  api.get.mockResolvedValue({ data }); api.saveCapability = jest.fn();
  mount(api, true); await screen.findByText('Kinh nghiệm mẫu');
  fireEvent.click(screen.getByRole('button', { name: 'Năng lực và hợp đồng' }));
  fireEvent.change(screen.getByLabelText(/Căn cứ xác minh \/ lý do/), { target: { value: 'Đã kiểm tra trực tiếp' } });
  const save = screen.getByRole('button', { name: 'Lưu xác minh năng lực' });
  expect(save).toBeEnabled();
  fireEvent.click(save);
  expect(screen.getByText('Chọn ít nhất một dịch vụ đã xác minh.')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Cắt móng'));
  fireEvent.click(save);
  expect(screen.getByText('Chọn ít nhất một loài thú cưng có thể chăm sóc.')).toBeInTheDocument();
  expect(api.saveCapability).not.toHaveBeenCalled();
});

test('Staff sees when the capability service catalog is empty', async () => {
  const api = fixture(), data = (await api.get()).data;
  data.permissions.manageCapability = true; data.capabilities = null; data.serviceCatalog = [];
  api.get.mockResolvedValue({ data }); api.saveCapability = jest.fn();
  mount(api, true); await screen.findByText('Kinh nghiệm mẫu');
  fireEvent.click(screen.getByRole('button', { name: 'Năng lực và hợp đồng' }));
  expect(screen.getByText('Chưa có dịch vụ để xác minh. Cần thêm dịch vụ vào danh mục trước.')).toBeInTheDocument();
});

function mountStaff(api) {
  render(<MemoryRouter initialEntries={['/staff/sitters']}><Routes>
    <Route path="/staff/sitters" element={<SitterManagementPage api={api} />} />
  </Routes></MemoryRouter>);
}

const staffRow = { ...sitter, code: 'NV-TEST-001', workingWindows: [{ weekday: 1, startLocalTime: '08:00', endLocalTime: '12:00' }],
  upcomingDaysOff: ['2026-11-28', '2026-12-02'], shift: null, approvedLeave: null, withdrawals: null, rating: 4.5, lateCheckIns: 2 };
const staffData = { asOf, total: 24, areas: [area], tabCounts: { all: 24, partTime: 16, fullTime: 8 },
  withdrawalsAvailable: false, nextCursor: null };

test('UC-74 Staff tabs and filters combine in the list request and clear the cursor', async () => {
  const api = fixture();
  api.list.mockResolvedValue({ data: { ...staffData, items: [staffRow], nextCursor: 'next' } });
  mountStaff(api);
  expect(await screen.findByRole('button', { name: 'Tất cả (24)' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Toàn thời gian (8)' })).toBeVisible();
  expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ view: 'staffList', status: 'ACTIVE', sort: 'rating', limit: 20 }), expect.anything());
  fireEvent.click(screen.getByLabelText('Trang sau'));
  await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'next' }), expect.anything()));
  fireEvent.click(await screen.findByRole('button', { name: 'Bán thời gian (16)' }));
  const search = screen.getByPlaceholderText('Tìm theo tên, mã hoặc số điện thoại');
  fireEvent.change(search, { target: { value: '0912' } });
  fireEvent.change(screen.getByLabelText('Khu vực phục vụ'), { target: { value: area.code } });
  fireEvent.change(screen.getByLabelText('Sắp xếp'), { target: { value: 'lateCheckIns' } });
  await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({
    cursor: '', employmentType: 'PART_TIME', search: '0912', area: area.code, sort: 'lateCheckIns'
  }), expect.anything()));
  expect(await screen.findByRole('button', { name: 'Bán thời gian (16)' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('option', { name: 'Sắp xếp: rút buổi' })).toBeDisabled();
});

test('UC-74 shows real hours, upcoming days off, unavailable sources, late-count thresholds and MSG132', async () => {
  const api = fixture();
  const another = { ...staffRow, id: 'c'.repeat(24), displayName: 'Trần Bình', code: 'NV-TEST-002', employmentType: 'FULL_TIME',
    rating: null, lateCheckIns: 1, workingWindows: [
      staffRow.workingWindows[0], { weekday: 2, startLocalTime: '08:00', endLocalTime: '12:00', workLocation: 'SHOP' }
    ], upcomingDaysOff: [] };
  const missing = { ...staffRow, id: 'd'.repeat(24), displayName: 'Phạm C', code: null, workingWindows: [], upcomingDaysOff: [], lateCheckIns: 0 };
  api.list.mockImplementation(async ({ search }) => ({ data: { ...staffData,
    items: search ? [] : [staffRow, another, missing], total: search ? 0 : 3 } }));
  mountStaff(api);
  const row = await screen.findByRole('row', { name: /NV-TEST-001/ });
  expect(within(row).getByText('1 khung tại nhà khách')).toBeVisible();
  expect(within(row).getByText('28/11, 02/12')).toBeVisible();
  expect(within(row).getAllByText('Chưa có dữ liệu')).toHaveLength(1);
  expect(within(row).getByText('★ 4,5')).toBeVisible();
  expect(within(row).getByText('2')).toHaveClass('staff-sitter-count--alert');
  expect(within(row).getByRole('link', { name: /Xem/ })).toHaveAttribute('href', '/staff/sitters/' + id);
  const fullTime = screen.getByRole('row', { name: /NV-TEST-002/ });
  expect(within(fullTime).getByText('1 khung tại nhà khách')).toBeVisible();
  expect(within(fullTime).getByText('1 khung tại cửa hàng')).toBeVisible();
  expect(within(fullTime).getByText('Không có')).toBeVisible();
  expect(within(fullTime).getByText('Chưa có')).toBeVisible();
  expect(within(fullTime).getByText('1')).not.toHaveClass('staff-sitter-count--alert');
  const noHours = screen.getByRole('row', { name: /Phạm C/ });
  expect(within(noHours).getByText('Chưa có mã')).toBeVisible();
  expect(noHours).not.toHaveTextContent('DDDDDD');
  expect(within(noHours).getByText('Chưa đặt giờ làm')).toBeVisible();
  expect(within(noHours).getByText('Không có')).toBeVisible();
  expect(within(noHours).getByText('0')).not.toHaveClass('staff-sitter-count--alert');
  fireEvent.change(screen.getByPlaceholderText('Tìm theo tên, mã hoặc số điện thoại'), { target: { value: 'ZZZ' } });
  expect(await screen.findByText('Không có người chăm sóc phù hợp.')).toBeVisible();
  expect(screen.getByLabelText('Trang sau')).toBeDisabled();
});

test('UC-74 enables withdrawal sorting and highlights only counts of two or more', async () => {
  const api = fixture();
  const items = [0, 1, 2].map((withdrawals, index) => ({
    ...staffRow, id: String(index + 1).repeat(24), displayName: 'Người chăm sóc ' + index,
    code: 'NV-RUT-' + index, withdrawals, lateCheckIns: null
  }));
  api.list.mockResolvedValue({ data: { ...staffData, items, withdrawalsAvailable: true } });
  mountStaff(api);
  const option = await screen.findByRole('option', { name: 'Sắp xếp: rút buổi' });
  await waitFor(() => expect(option).toBeEnabled());
  fireEvent.change(screen.getByLabelText('Sắp xếp'), { target: { value: 'withdrawals' } });
  await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(
    expect.objectContaining({ view: 'staffList', sort: 'withdrawals', cursor: '' }), expect.anything()
  ));
  for (const count of [0, 1, 2]) {
    const row = await screen.findByRole('row', { name: new RegExp('NV-RUT-' + count) });
    const metric = within(row).getByText(String(count), { exact: true });
    expect(metric).toBeVisible();
    expect(metric.classList.contains('staff-sitter-count--alert')).toBe(count === 2);
  }
  expect(screen.getByText(
    'Rút buổi: số buổi người đó rút hoặc xin rút trong 30 ngày gần nhất, mỗi buổi tính một lần. Đến muộn: số buổi check-in trễ hơn 5 phút trong 30 ngày gần nhất. Số từ 2 trở lên được tô đỏ.'
  )).toBeVisible();
});

test('IT-N48: marks both withdrawals and late check-ins of 2+ as alert while keeping 1 normal and overrides table strong color via --pwc-error', async () => {
  const api = fixture();
  const items = [
    { ...staffRow, id: '1'.repeat(24), displayName: 'Sitter Một Lần', code: 'NV-ALERT-1', withdrawals: 1, lateCheckIns: 1 },
    { ...staffRow, id: '2'.repeat(24), displayName: 'Sitter Hai Lần', code: 'NV-ALERT-2', withdrawals: 2, lateCheckIns: 2 }
  ];
  api.list.mockResolvedValue({ data: { ...staffData, items, total: 2, withdrawalsAvailable: true } });
  mountStaff(api);

  const row1 = await screen.findByRole('row', { name: /NV-ALERT-1/ });
  const row2 = screen.getByRole('row', { name: /NV-ALERT-2/ });
  for (const label of ['Rút buổi', 'Đến muộn']) {
    const cell1 = row1.querySelector(`td[data-label="${label}"] strong`);
    const cell2 = row2.querySelector(`td[data-label="${label}"] strong`);
    expect(cell1).toHaveTextContent('1');
    expect(cell1).not.toHaveClass('staff-sitter-count--alert');
    expect(cell2).toHaveTextContent('2');
    expect(cell2).toHaveClass('staff-sitter-count--alert');
  }

  const cssPath = resolve(process.cwd(), 'src/pages/staff/sitter-management.css');
  const css = readFileSync(cssPath, 'utf8');
  expect(css).toMatch(/\.staff-sitter-table\s+td\s+strong\.staff-sitter-count--alert[\s\S]*?color:\s*var\(--pwc-error/);
});

test('UC-74 API adapter accepts nullable employeeCode and rejects non-string non-null code', async () => {
  const request = jest.fn().mockResolvedValue({
    data: { ...staffData, items: [{ ...staffRow, code: null }] }
  });
  const api = createSitterManagementApi(request);
  const res = await api.list({ view: 'staffList' });
  expect(res.data.items[0].code).toBeNull();

  request.mockResolvedValueOnce({
    data: { ...staffData, items: [{ ...staffRow, code: 12345 }] }
  });
  await expect(api.list({ view: 'staffList' })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('UC-74 shows Chưa có mã without ID suffix and collapses service areas beyond two with hover and toggle', async () => {
  const api = fixture();
  const areaCatalog = [
    { code: 'DISTRICT_TAY_HO', label: 'Khu vực Tây Hồ' },
    { code: 'DISTRICT_CAU_GIAY', label: 'Khu vực Cầu Giấy' },
    { code: 'DISTRICT_BA_DINH', label: 'Khu vực Ba Đình' },
    { code: 'DISTRICT_DONG_DA', label: 'Khu vực Đống Đa' },
    { code: 'DISTRICT_HOAN_KIEM', label: 'Khu vực Hoàn Kiếm' }
  ];
  const fullAreas = areaCatalog.map(item => item.code);
  const fullLabel = areaCatalog.map(item => item.label).join(', ');
  const manyAreasSitter = {
    ...staffRow,
    id: '1'.repeat(24),
    displayName: 'Nguyễn Minh Anh',
    code: 'NV-2026-000001',
    areas: fullAreas
  };
  const twoAreasNoCode = {
    ...staffRow,
    id: '2'.repeat(24),
    displayName: 'Trần Thu Hà',
    code: null,
    areas: ['DISTRICT_CAU_GIAY', 'DISTRICT_BA_DINH']
  };
  const noAreasBlankCode = {
    ...staffRow,
    id: '3'.repeat(24),
    displayName: 'Vũ Thảo My',
    code: '   ',
    areas: []
  };
  api.list.mockResolvedValue({
    data: { ...staffData, areas: areaCatalog, items: [manyAreasSitter, twoAreasNoCode, noAreasBlankCode], total: 3 }
  });
  mountStaff(api);

  const manyRow = await screen.findByRole('row', { name: /Nguyễn Minh Anh/ });
  expect(within(manyRow).getByText('NV-2026-000001')).toBeVisible();
  expect(within(manyRow).getByText('Khu vực Tây Hồ, Khu vực Cầu Giấy')).toBeVisible();
  expect(manyRow).not.toHaveTextContent('Khu vực Hoàn Kiếm');

  const moreButton = within(manyRow).getByRole('button', { name: '+3 khu vực' });
  expect(moreButton).toHaveAttribute('aria-expanded', 'false');
  expect(moreButton).toHaveAttribute('title', fullLabel);

  fireEvent.mouseEnter(moreButton.closest('.staff-sitter-areas'));
  const tooltip = within(manyRow).getByRole('tooltip');
  expect(tooltip).toHaveTextContent(fullLabel);
  fireEvent.mouseLeave(moreButton.closest('.staff-sitter-areas'));
  expect(within(manyRow).queryByRole('tooltip')).not.toBeInTheDocument();

  fireEvent.focus(moreButton);
  expect(within(manyRow).getByRole('tooltip')).toHaveTextContent(fullLabel);
  fireEvent.keyDown(moreButton, { key: 'Escape' });
  expect(within(manyRow).queryByRole('tooltip')).not.toBeInTheDocument();

  fireEvent.click(moreButton);
  expect(within(manyRow).getByText(fullLabel)).toBeVisible();
  const collapseButton = within(manyRow).getByRole('button', { name: 'Thu gọn' });
  expect(collapseButton).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(collapseButton);
  expect(within(manyRow).getByRole('button', { name: '+3 khu vực' })).toBeVisible();
  expect(manyRow).not.toHaveTextContent('Khu vực Hoàn Kiếm');

  const twoRow = screen.getByRole('row', { name: /Trần Thu Hà/ });
  expect(within(twoRow).getByText('Chưa có mã')).toBeVisible();
  expect(twoRow).not.toHaveTextContent('222222');
  expect(within(twoRow).getByText('Khu vực Cầu Giấy, Khu vực Ba Đình')).toBeVisible();
  expect(within(twoRow).queryByRole('button', { name: /khu vực/ })).not.toBeInTheDocument();

  const emptyRow = screen.getByRole('row', { name: /Vũ Thảo My/ });
  expect(within(emptyRow).getByText('Chưa có mã')).toBeVisible();
  expect(emptyRow).not.toHaveTextContent('333333');
  expect(within(emptyRow).getByText('Chưa đăng ký')).toBeVisible();
});

test.each([['Staff', mountStaff, false], ['Admin', mount, true]])(
  'UC-74 %s report keeps period controls and shows summary cards only in Admin',
  async (_role, renderList, showMetrics) => {
    const api = fixture();
    if (!showMetrics) api.list.mockResolvedValue({ data: { ...staffData, items: [staffRow] } });
    renderList(api);
    const report = within(screen.getByRole('region', { name: 'Báo cáo người chăm sóc' }));
    await report.findByText(/^Cập nhật /);
    for (const label of ['Người chăm sóc', 'Đang hoạt động', 'Tạm ngưng', 'Thiếu hợp đồng hiệu lực']) {
      if (showMetrics) expect(report.getByText(label, { exact: true })).toBeVisible();
      else expect(report.queryByText(label, { exact: true })).not.toBeInTheDocument();
    }
    fireEvent.click(report.getByText('Báo cáo công việc và phân bố khu vực'));
    expect(report.getByRole('button', { name: '30 ngày' })).toHaveAttribute('aria-pressed', 'true');
    for (const days of [7, 90]) {
      fireEvent.click(report.getByRole('button', { name: days + ' ngày' }));
      await waitFor(() => expect(api.reports).toHaveBeenLastCalledWith(expect.objectContaining({ days }), expect.anything()));
    }
  }
);

test('Admin sitters table uses employeeCode/Chưa có mã without ID suffix and compacts service areas', async () => {
  const api = fixture();
  const areaCatalog = [
    { code: 'DISTRICT_TAY_HO', label: 'Khu vực Tây Hồ' },
    { code: 'DISTRICT_CAU_GIAY', label: 'Khu vực Cầu Giấy' },
    { code: 'DISTRICT_BA_DINH', label: 'Khu vực Ba Đình' },
    { code: 'DISTRICT_DONG_DA', label: 'Khu vực Đống Đa' }
  ];
  const fullLabel = areaCatalog.map(item => item.label).join(', ');
  api.list.mockResolvedValue({
    data: {
      asOf,
      total: 2,
      areas: areaCatalog,
      nextCursor: null,
      items: [
        { ...sitter, id: '1'.repeat(24), code: 'NV-2026-000011', displayName: 'Nguyễn Ánh', areas: areaCatalog.map(a => a.code) },
        { ...sitter, id: '2'.repeat(24), code: null, displayName: 'Lê Bình', demo: false, areas: ['DISTRICT_CAU_GIAY'] }
      ]
    }
  });
  mount(api);

  const codedRow = await screen.findByRole('row', { name: /Nguyễn Ánh/ });
  expect(within(codedRow).getByText(/NV-2026-000011/)).toBeVisible();
  expect(codedRow).not.toHaveTextContent('111111');
  expect(within(codedRow).getByText('Khu vực Tây Hồ, Khu vực Cầu Giấy')).toBeVisible();
  expect(codedRow).not.toHaveTextContent('Khu vực Đống Đa');
  const moreButton = within(codedRow).getByRole('button', { name: '+2 khu vực' });
  fireEvent.mouseEnter(moreButton.closest('.staff-sitter-areas'));
  expect(within(codedRow).getByRole('tooltip')).toHaveTextContent(fullLabel);
  fireEvent.click(moreButton);
  expect(within(codedRow).getByText(fullLabel)).toBeVisible();
  fireEvent.click(within(codedRow).getByRole('button', { name: 'Thu gọn' }));
  expect(codedRow).not.toHaveTextContent('Khu vực Đống Đa');

  const missingRow = screen.getByRole('row', { name: /Lê Bình/ });
  expect(within(missingRow).getByText(/Chưa có mã/)).toBeVisible();
  expect(missingRow).not.toHaveTextContent('222222');
});

test.each([
  ['/admin/sitters/' + id, 'NV-2026-000042', 'Mã nhân viên: NV-2026-000042'],
  ['/staff/sitters/' + id, null, 'Mã nhân viên: Chưa có mã']
])('Sitter detail %s shows employeeCode or Chưa có mã and omits 24-char Mã hồ sơ', async (route, code, expectedHeading) => {
  const api = fixture();
  const detailData = (await api.get()).data;
  api.get.mockResolvedValue({ data: { ...detailData, code } });
  render(<MemoryRouter initialEntries={[route]}><Routes>
    <Route path="/admin/sitters/:userId" element={<SitterManagementDetailPage api={api} />} />
    <Route path="/staff/sitters/:userId" element={<SitterManagementDetailPage api={api} />} />
  </Routes></MemoryRouter>);

  expect(await screen.findByText(expectedHeading)).toBeVisible();
  expect(screen.queryByText(/Mã hồ sơ:/)).not.toBeInTheDocument();
  expect(screen.queryByText(id)).not.toBeInTheDocument();
});
