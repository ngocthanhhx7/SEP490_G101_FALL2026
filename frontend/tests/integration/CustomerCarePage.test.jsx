import { beforeAll } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { CustomerCarePage } from '../../src/pages/customer/CustomerCarePage.jsx';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import * as avatarImage from '../../src/services/avatar-image.js';

jest.mock('../../src/components/common/VietmapView.jsx', () => ({ VietmapView: ({ onSelect }) => <button type="button" onClick={() => onSelect([105.85, 21.03])}>Synthetic map pin</button> }));
beforeAll(() => { window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); }; window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); }; });
const session = { resolve: async () => ({ status: 'authenticated', user: { id: 'a'.repeat(24), roles: ['CUSTOMER'] } }) };
const catalog = { items: [], breeds: [{ code: 'dog-test', species: 'DOG', name: 'Synthetic dog' }, { code: 'cat-test', species: 'CAT', name: 'Synthetic cat' }], traits: [], workAreas: [{ code: 'HN-TEST', label: 'Synthetic Hanoi area' }] };
const setup = (kind = 'pets', failure) => {
  const api = { load: jest.fn(async () => ({ data: catalog })), save: jest.fn().mockImplementationOnce(failure ? async () => { throw failure; } : async () => ({ data: { id: 'b'.repeat(24), version: 0 } })).mockResolvedValue({ data: { id: 'b'.repeat(24), version: 0 } }),
    searchAddress: jest.fn(async () => ({ data: { provider: 'VIETMAP', items: [{ label: 'Synthetic address', coordinates: [105.85, 21.03], commune: 'Xã Mẫu', areaCode: 'HN-TEST' }] } })), resolveAddress: jest.fn(),
    reverseAddress: jest.fn(async coordinates => ({ data: { label: 'Synthetic map address', coordinates, commune: 'Xã Mẫu', areaCode: 'HN-TEST' } })) };
  render(<MemoryRouter><SessionProvider adapter={session}><CustomerCarePage kind={kind} api={api} /></SessionProvider></MemoryRouter>);
  return api;
};

function fillWizardToHealth() {
  fireEvent.change(screen.getByLabelText('Tên thú cưng', { exact: false }), { target: { value: 'Synthetic companion' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
  fireEvent.click(screen.getByRole('button', { name: 'Để ảnh sau, tiếp tục' }));
  fireEvent.change(screen.getByLabelText('Giống', { exact: false }), { target: { value: 'dog-test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
  fireEvent.change(screen.getByLabelText('Cân nặng gần nhất (kg)', { exact: false }), { target: { value: '4.2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
}

test('collects breed, weight, explicit unknown health and care information; retries with the same command', async () => {
  const api = setup('pets', { code: 'NETWORK_ERROR' });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Thêm thú cưng' })).toBeEnabled());
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm thú cưng' }));
  fillWizardToHealth();
  fireEvent.click(screen.getByRole('button', { name: /Mình sẽ tự điền/ }));
  fireEvent.change(screen.getByLabelText('Tình trạng thông tin: Dị ứng'), { target: { value: 'UNKNOWN' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Mình đã xem lại thông tin của bé/ }));
  fireEvent.submit(screen.getByRole('form', { name: 'Hồ sơ thú cưng từng bước' }));
  await screen.findByText(/Chưa nhận được xác nhận tạo hồ sơ/);
  expect(screen.queryByRole('button', { name: 'Lưu hồ sơ của bé' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại cùng yêu cầu' }));
  await screen.findByRole('heading', { name: /Đã lưu thú cưng/ });
  expect(api.save).toHaveBeenCalledTimes(2);
  expect(api.save.mock.calls[0]).toEqual(api.save.mock.calls[1]);
  expect(api.save.mock.calls[0][2]).toMatchObject({ weightKg: 4.2, breedCode: 'dog-test', careNeedsConfirmed: true, careProfile: { allergies: { status: 'UNKNOWN' } } });
});

test('address search and map selection reset confirmation and save one shared confirmed address', async () => {
  const api = setup('addresses');
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  expect(within(screen.getByRole('dialog', { name: 'Thêm địa chỉ' })).getByRole('textbox', { name: /^Tên người liên hệ/ })).toBeVisible();
  expect(screen.queryByLabelText('Kinh độ')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Vĩ độ')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Tìm địa chỉ'), { target: { value: 'Synthetic' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tìm địa chỉ' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Synthetic address' }));
  expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('Synthetic address');
  expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveAttribute('readonly');
  expect(screen.getByLabelText('Khu vực phục vụ')).toHaveValue('Xã Mẫu');
  expect(screen.getByLabelText('Khu vực phục vụ')).toHaveAttribute('readonly');
  expect(screen.getByLabelText('Số điện thoại', { exact: false })).toBeRequired();
  const confirmation = screen.getByRole('checkbox', { name: /Tôi xác nhận địa chỉ/ });
  fireEvent.click(confirmation); expect(confirmation).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' })); expect(confirmation).not.toBeChecked();
  await waitFor(() => expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('Synthetic map address'));
  fireEvent.change(screen.getByLabelText(/Tên gợi nhớ/), { target: { value: 'Synthetic home' } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Tên người liên hệ/ }), { target: { value: 'Nguyễn An' } });
  fireEvent.change(screen.getByLabelText('Số điện thoại', { exact: false }), { target: { value: ' 0912345678 ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu địa chỉ' }));
  expect(screen.getByRole('heading', { name: 'Vui lòng tích xác nhận địa chỉ, khu vực và vị trí ghim chính xác trước khi lưu.' })).toBeVisible();
  expect(api.save).not.toHaveBeenCalled();
  fireEvent.click(confirmation);
  fireEvent.submit(screen.getByRole('button', { name: 'Lưu địa chỉ' }).closest('form'));
  await waitFor(() => expect(api.save).toHaveBeenCalledWith('addresses', undefined, expect.objectContaining({ coordinates: [105.85, 21.03], pointConfirmed: true, areaCode: 'HN-TEST', contactName: 'Nguyễn An', contactPhone: '0912345678' }), expect.any(String)));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Thêm địa chỉ' })).not.toBeInTheDocument());
});

test('the add-address popup closes without saving using its close button', async () => {
  const api = setup('addresses');
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  const popup = screen.getByRole('dialog', { name: 'Thêm địa chỉ' });
  fireEvent.click(within(popup).getByRole('button', { name: 'Đóng' }));
  expect(screen.queryByRole('dialog', { name: 'Thêm địa chỉ' })).not.toBeInTheDocument();
  expect(api.save).not.toHaveBeenCalled();
});

test('the saved address message remains for five seconds then disappears', async () => {
  setup('addresses');
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
  await waitFor(() => expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('Synthetic map address'));
  fireEvent.change(screen.getByLabelText(/Tên gợi nhớ/), { target: { value: 'Nhà' } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Tên người liên hệ/ }), { target: { value: 'Nguyễn An' } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Số điện thoại/ }), { target: { value: '0912345678' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Tôi xác nhận địa chỉ/ }));
  jest.useFakeTimers();
  try {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Lưu địa chỉ' })); });
    expect(screen.getByRole('heading', { name: 'Đã lưu thay đổi.' })).toBeVisible();
    act(() => { jest.advanceTimersByTime(4999); });
    expect(screen.getByRole('heading', { name: 'Đã lưu thay đổi.' })).toBeVisible();
    act(() => { jest.advanceTimersByTime(1); });
    expect(screen.queryByRole('heading', { name: 'Đã lưu thay đổi.' })).not.toBeInTheDocument();
  } finally { jest.useRealTimers(); }
});

test('the archived address message disappears after five seconds', async () => {
  const row = { id: 'b'.repeat(24), label: 'Nhà', location: 'Synthetic address', version: 0 };
  const api = { load: jest.fn(async () => ({ data: { ...catalog, items: [row] } })),
    archive: jest.fn(async () => ({ data: { id: row.id, version: 1 } })) };
  render(<MemoryRouter><SessionProvider adapter={session}><CustomerCarePage kind="addresses" api={api} /></SessionProvider></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Xóa địa chỉ', exact: true }));
  jest.useFakeTimers();
  try {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Xác nhận xóa' })); });
    const name = 'Đã xóa địa chỉ khỏi danh sách. Lịch sử đặt dịch vụ được giữ nguyên.';
    expect(screen.getByRole('heading', { name })).toBeVisible();
    act(() => { jest.advanceTimersByTime(4999); });
    expect(screen.getByRole('heading', { name })).toBeVisible();
    act(() => { jest.advanceTimersByTime(1); });
    expect(screen.queryByRole('heading', { name })).not.toBeInTheDocument();
  } finally { jest.useRealTimers(); }
});

test('an unserved map pin shows MSG18 under the full address and prevents saving', async () => {
  const api = setup('addresses');
  api.reverseAddress.mockResolvedValueOnce({ data: { label: 'Synthetic map address', coordinates: [105.85, 21.03], commune: 'Xã Mẫu', areaCode: '' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
  await waitFor(() => expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('Synthetic map address'));
  fireEvent.change(screen.getByLabelText(/Tên gợi nhớ/), { target: { value: 'Nhà' } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Tên người liên hệ/ }), { target: { value: 'Nguyễn An' } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Số điện thoại/ }), { target: { value: '0912345678' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Tôi xác nhận địa chỉ/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu địa chỉ' }));
  expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveAccessibleDescription('Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.');
  expect(api.save).not.toHaveBeenCalled();
});

test.each(['pin', 'search'])('a 422 coverage error appears under the address and clears on a new %s selection', async source => {
  const api = setup('addresses', { status: 422, code: 'ADDRESS_OUT_OF_SERVICE_AREA' });
  api.reverseAddress.mockResolvedValueOnce({ data: { label: 'Outside', coordinates: [108.224, 16.067], commune: 'Xã Mẫu', areaCode: 'HN-TEST' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
  await waitFor(() => expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('Outside'));
  fireEvent.change(screen.getByLabelText(/Tên gợi nhớ/), { target: { value: 'Nhà' } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Tên người liên hệ/ }), { target: { value: 'Nguyễn An' } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Số điện thoại/ }), { target: { value: '0912345678' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Tôi xác nhận địa chỉ/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu địa chỉ' }));
  const address = screen.getByLabelText(/Địa chỉ đầy đủ/);
  const message = 'Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.';
  await waitFor(() => expect(address).toHaveAccessibleDescription(message));
  expect(screen.queryByText(/Chưa nhận được kết quả từ máy chủ/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/Tên gợi nhớ/), { target: { value: 'Nhà mới' } });
  expect(address).toHaveAccessibleDescription(message);
  if (source === 'pin') {
    fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
    await waitFor(() => expect(address).toHaveValue('Synthetic map address'));
  } else {
    fireEvent.change(screen.getByLabelText('Tìm địa chỉ'), { target: { value: 'Synthetic' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tìm địa chỉ' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Synthetic address' }));
    await waitFor(() => expect(address).toHaveValue('Synthetic address'));
  }
  expect(screen.queryByText(message)).not.toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: /Tôi xác nhận địa chỉ/ })).not.toBeChecked();
});

test('the address popup retains an uncertain save and retries the same command', async () => {
  const api = setup('addresses', { code: 'NETWORK_ERROR' });
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
  await waitFor(() => expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('Synthetic map address'));
  fireEvent.change(screen.getByLabelText(/Tên gợi nhớ/), { target: { value: 'Nhà' } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Tên người liên hệ/ }), { target: { value: 'Nguyễn An' } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Số điện thoại/ }), { target: { value: '0912345678' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Tôi xác nhận địa chỉ/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu địa chỉ' }));
  const popup = screen.getByRole('dialog', { name: 'Thêm địa chỉ' });
  const retry = await within(popup).findByRole('button', { name: 'Kiểm tra lại cùng yêu cầu' });
  expect(within(popup).queryByRole('button', { name: 'Đóng' })).not.toBeInTheDocument();
  expect(within(popup).getByRole('button', { name: 'Hủy' })).toBeDisabled();
  fireEvent(popup, new window.Event('cancel', { bubbles: true, cancelable: true }));
  expect(popup).toHaveAttribute('open');
  fireEvent.click(retry);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Thêm địa chỉ' })).not.toBeInTheDocument());
  expect(api.save).toHaveBeenCalledTimes(2);
  expect(api.save.mock.calls[1]).toEqual(api.save.mock.calls[0]);
});

test('a duplicate address keeps the popup open and shows the exact backend validation message', async () => {
  const api = setup('addresses', { code: 'ADDRESS_ALREADY_SAVED', status: 409 });
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
  await waitFor(() => expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('Synthetic map address'));
  fireEvent.change(screen.getByLabelText(/Tên gợi nhớ/), { target: { value: 'Nhà' } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Tên người liên hệ/ }), { target: { value: 'Nguyễn An' } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Số điện thoại/ }), { target: { value: '0912345678' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Tôi xác nhận địa chỉ/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu địa chỉ' }));
  const popup = screen.getByRole('dialog', { name: 'Thêm địa chỉ' });
  expect(await within(popup).findByRole('heading', { name: 'Địa chỉ này đã được lưu' })).toBeVisible();
  expect(within(popup).getByRole('textbox', { name: /^Tên người liên hệ/ })).toHaveValue('Nguyễn An');
  expect(within(popup).getByRole('button', { name: 'Lưu địa chỉ' })).toBeEnabled();
  expect(api.save).toHaveBeenCalledTimes(1);
});

test.each([true, false])('edits address contact details, including legacy records: %s', async legacy => {
  const row = { id: 'b'.repeat(24), label: 'Nhà', location: 'Synthetic address', areaCode: 'HN-TEST',
    coordinates: [105.85, 21.03], version: 2,
    ...(!legacy && { contactName: 'Nguyễn An', contactPhone: '0912345678' }) };
  const api = { load: jest.fn(async () => ({ data: { ...catalog, items: [row] } })),
    save: jest.fn(async () => ({ data: { id: row.id, version: 3 } })) };
  render(<MemoryRouter><SessionProvider adapter={session}><CustomerCarePage kind="addresses" api={api} /></SessionProvider></MemoryRouter>);
  expect(await screen.findByRole('heading', { name: 'Nhà', exact: true })).toBeVisible();
  expect(screen.getByText('Địa chỉ: Synthetic address')).toBeVisible();
  expect(screen.getByText(`Người liên hệ: ${legacy ? 'Chưa cung cấp' : 'Nguyễn An'}`)).toBeVisible();
  expect(screen.getByText(`Số điện thoại: ${legacy ? 'Chưa cung cấp' : '0912345678'}`)).toBeVisible();
  expect(screen.getByText('Ghi chú: Không có')).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: 'Sửa hồ sơ' }));
  const editPopup = screen.getByRole('dialog', { name: 'Cập nhật địa chỉ' });
  expect(within(editPopup).getByRole('textbox', { name: /^Tên người liên hệ/ })).toBeVisible();
  expect(screen.getByRole('textbox', { name: /^Tên người liên hệ/ })).toHaveValue(legacy ? '' : 'Nguyễn An');
  const phone = screen.getByLabelText('Số điện thoại', { exact: false });
  expect(phone).toHaveValue(legacy ? '' : '0912345678');
  expect(screen.queryByText('Nhập số di động đầu 03, 05, 07, 08, 09 (10 chữ số) hoặc dạng +84 tương ứng.')).not.toBeInTheDocument();
  fireEvent.change(phone, { target: { value: 'abc' } });
  expect(phone).toBeInvalid();
  expect(screen.queryByText('Nhập số di động đầu 03, 05, 07, 08, 09 (10 chữ số) hoặc dạng +84 tương ứng.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Lưu địa chỉ' }));
  expect(api.save).not.toHaveBeenCalled();
  expect(screen.getByText('Nhập số di động đầu 03, 05, 07, 08, 09 (10 chữ số) hoặc dạng +84 tương ứng.')).toBeVisible();
  fireEvent.change(screen.getByRole('textbox', { name: /^Tên người liên hệ/ }), { target: { value: 'Trần Bình' } });
  fireEvent.change(phone, { target: { value: '+84987654321' } });
  expect(screen.queryByText('Nhập số di động đầu 03, 05, 07, 08, 09 (10 chữ số) hoặc dạng +84 tương ứng.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: /Tôi xác nhận địa chỉ/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu địa chỉ' }));
  await waitFor(() => expect(api.save).toHaveBeenCalledWith('addresses', row.id,
    expect.objectContaining({ contactName: 'Trần Bình', contactPhone: '+84987654321', expectedVersion: 2 }), expect.any(String)));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Cập nhật địa chỉ' })).not.toBeInTheDocument());
});

test('required field errors appear only after Save and reset when reopening the form', async () => {
  const api = setup('addresses');
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  expect(screen.queryByText('Vui lòng nhập số điện thoại.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Lưu địa chỉ' }));
  expect(screen.getByText('Vui lòng nhập số điện thoại.')).toBeVisible();
  expect(screen.getByText('Vui lòng nhập tên gợi nhớ.')).toBeVisible();
  expect(screen.getByRole('textbox', { name: /^Tên người liên hệ/ })).toBeRequired();
  expect(screen.getByText('Vui lòng nhập tên người liên hệ.')).toBeVisible();
  fireEvent.change(screen.getByRole('textbox', { name: /^Tên người liên hệ/ }), { target: { value: '   ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu địa chỉ' }));
  expect(screen.getByText('Vui lòng nhập tên người liên hệ.')).toBeVisible();
  expect(api.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Hủy', exact: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Thêm địa chỉ' }));
  expect(screen.queryByText('Vui lòng nhập số điện thoại.')).not.toBeInTheDocument();
});

test.each(['0212345678', '+840912345678', '+85912345678', '0912 345678'])('rejects invalid mobile %s only after Save', async phone => {
  const api = setup('addresses');
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  const input = screen.getByRole('textbox', { name: /^Số điện thoại/ });
  fireEvent.change(input, { target: { value: phone } });
  const message = 'Nhập số di động đầu 03, 05, 07, 08, 09 (10 chữ số) hoặc dạng +84 tương ứng.';
  expect(screen.queryByText(message)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Lưu địa chỉ' }));
  expect(screen.getByText(message)).toBeVisible();
  expect(api.save).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '+84912345678' } });
  expect(screen.queryByText(message)).not.toBeInTheDocument();
});

test('map lookup clears stale address data and blocks saving on lookup failure', async () => {
  const api = setup('addresses');
  api.reverseAddress.mockRejectedValue(new Error('Synthetic lookup failure'));
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
  expect(await screen.findByText(/Chưa xác định được địa chỉ từ vị trí ghim/)).toBeVisible();
  expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('');
  expect(screen.getByLabelText('Khu vực phục vụ')).toHaveValue('');
  expect(screen.getByRole('checkbox', { name: /Tôi xác nhận địa chỉ/ })).toBeDisabled();
  fireEvent.submit(screen.getByRole('button', { name: 'Lưu địa chỉ' }).closest('form'));
  expect(api.save).not.toHaveBeenCalled();
});

test('ST-BKG-54: shows missing ward error in red right under the address input and clears after valid selection', async () => {
  const api = setup('addresses');
  let finishPending;
  api.reverseAddress
    .mockImplementationOnce(() => new Promise(resolve => { finishPending = resolve; }))
    .mockResolvedValueOnce({ data: { label: 'Địa chỉ có xã', coordinates: [105.85, 21.03], commune: 'Xã Mẫu', areaCode: 'HN-TEST' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  const addressInput = screen.getByLabelText(/Địa chỉ đầy đủ/);
  const addressField = addressInput.closest('.pwc-field');

  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
  const pendingStatus = await screen.findByRole('status');
  expect(pendingStatus).toHaveTextContent('Đang xác định địa chỉ và xã/phường…');
  expect(pendingStatus).not.toHaveClass('pwc-field-error');
  expect(addressInput).not.toHaveAttribute('aria-invalid', 'true');

  await act(async () => {
    finishPending({ data: { label: 'Địa chỉ thiếu xã', coordinates: [105.85, 21.03], commune: '', areaCode: '' } });
  });

  const errorText = await within(addressField).findByText('Chưa xác định được xã/phường. Hãy tìm hoặc chọn lại địa chỉ.');
  expect(errorText).toBeVisible();
  expect(errorText).toHaveClass('pwc-field-error');
  expect(addressInput).toHaveAttribute('aria-invalid', 'true');
  expect(addressInput).toHaveAttribute('aria-describedby', errorText.id);

  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
  await waitFor(() => expect(addressInput).toHaveValue('Địa chỉ có xã'));
  expect(within(addressField).queryByText('Chưa xác định được xã/phường. Hãy tìm hoặc chọn lại địa chỉ.')).not.toBeInTheDocument();
  expect(addressInput).not.toHaveAttribute('aria-invalid', 'true');
});

test('a resolved commune with legacy city coverage clears the submitted area error', async () => {
  const api = setup('addresses');
  api.reverseAddress.mockResolvedValue({ data: { label: 'Synthetic address', coordinates: [105.85, 21.03],
    commune: 'Xã Mẫu', areaCode: 'CITY_HANOI' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu địa chỉ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
  await waitFor(() => expect(screen.getByLabelText('Khu vực phục vụ')).toHaveValue('Xã Mẫu'));
  expect(screen.getByLabelText('Khu vực phục vụ')).not.toHaveAttribute('aria-invalid', 'true');
  fireEvent.change(screen.getByRole('textbox', { name: /^Tên người liên hệ/ }), { target: { value: 'Nguyễn An' } });
  fireEvent.change(screen.getByLabelText(/Tên gợi nhớ/), { target: { value: 'Nhà' } });
  fireEvent.change(screen.getByLabelText('Số điện thoại', { exact: false }), { target: { value: '0912345678' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Tôi xác nhận địa chỉ/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu địa chỉ' }));
  await waitFor(() => expect(api.save).toHaveBeenCalledWith('addresses', undefined,
    expect.objectContaining({ areaCode: 'CITY_HANOI' }), expect.any(String)));
});

test.each(['success', 'failure'])('a delayed Place %s cannot overwrite a newer map pin or its confirmation', async outcome => {
  const api = setup('addresses');
  let finish, fail;
  api.searchAddress.mockResolvedValue({ data: { provider: 'VIETMAP', items: [
    { label: 'Old suggestion', provider: 'VIETMAP', refId: 'geocode:old' }
  ] } });
  api.resolveAddress.mockImplementation(() => new Promise((resolve, reject) => { finish = resolve; fail = reject; }));
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  fireEvent.change(screen.getByLabelText('Tìm địa chỉ'), { target: { value: 'Old address' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tìm địa chỉ' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Old suggestion' }));
  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
  await waitFor(() => expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('Synthetic map address'));
  const confirmation = screen.getByRole('checkbox', { name: /Tôi xác nhận địa chỉ/ });
  fireEvent.click(confirmation);
  await act(async () => {
    if (outcome === 'failure') fail(new Error('Old request failed'));
    else finish({ data: { label: 'Old address', coordinates: [105, 20], commune: 'Old commune', areaCode: 'OLD' } });
  });
  expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('Synthetic map address');
  expect(screen.getByLabelText('Khu vực phục vụ')).toHaveValue('Xã Mẫu');
  expect(confirmation).toBeChecked();
  expect(screen.queryByText('Chưa xác định được vị trí địa chỉ đã chọn.')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/Tên gợi nhớ/), { target: { value: 'Nhà' } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Tên người liên hệ/ }), { target: { value: 'Nguyễn An' } });
  fireEvent.change(screen.getByRole('textbox', { name: /^Số điện thoại/ }), { target: { value: '0912345678' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu địa chỉ' }));
  await waitFor(() => expect(api.save).toHaveBeenCalledWith('addresses', undefined, expect.objectContaining({
    location: 'Synthetic map address', coordinates: [105.85, 21.03], areaCode: 'HN-TEST', pointConfirmed: true
  }), expect.any(String)));
});

test('a new Place intent invalidates a pending reverse before the Place response arrives', async () => {
  const api = setup('addresses');
  let finishReverse, finishPlace;
  api.reverseAddress.mockImplementation(() => new Promise(resolve => { finishReverse = resolve; }));
  api.searchAddress.mockResolvedValue({ data: { provider: 'VIETMAP', items: [
    { label: 'New suggestion', provider: 'VIETMAP', refId: 'geocode:new' }
  ] } });
  api.resolveAddress.mockImplementation(() => new Promise(resolve => { finishPlace = resolve; }));
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
  fireEvent.change(screen.getByLabelText('Tìm địa chỉ'), { target: { value: 'New address' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tìm địa chỉ' }));
  fireEvent.click(await screen.findByRole('button', { name: 'New suggestion' }));
  await act(async () => { finishReverse({ data: { label: 'Stale reverse', coordinates: [105.85, 21.03], commune: 'Stale commune', areaCode: 'OLD' } }); });
  expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).not.toHaveValue('Stale reverse');
  await act(async () => { finishPlace({ data: { label: 'New selected address', coordinates: [106, 21], commune: 'New commune', areaCode: 'HN-TEST' } }); });
  expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('New selected address');
});

test('does not save the previously confirmed address while a new Place is pending', async () => {
  const api = setup('addresses');
  let finishPlace;
  api.searchAddress.mockResolvedValue({ data: { provider: 'VIETMAP', items: [{ label: 'New Place', provider: 'VIETMAP', refId: 'new' }] } });
  api.resolveAddress.mockImplementation(() => new Promise(resolve => { finishPlace = resolve; }));
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
  await waitFor(() => expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('Synthetic map address'));
  const confirmation = screen.getByRole('checkbox', { name: /Tôi xác nhận địa chỉ/ });
  fireEvent.click(confirmation);
  fireEvent.change(screen.getByLabelText('Tìm địa chỉ'), { target: { value: 'New' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tìm địa chỉ' }));
  fireEvent.click(await screen.findByRole('button', { name: 'New Place' }));
  expect(confirmation).not.toBeChecked();
  expect(confirmation).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Lưu địa chỉ' })).toBeDisabled();
  expect(api.save).not.toHaveBeenCalled();
  await act(async () => { finishPlace({ data: { label: 'New address', coordinates: [106, 21], commune: 'Xã mới', areaCode: 'HN-TEST' } }); });
  expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('New address');
  expect(confirmation).not.toBeChecked();
  expect(confirmation).toBeEnabled();
});

test('keeps the old address unconfirmed when a new Place fails to resolve', async () => {
  const api = setup('addresses');
  let failPlace;
  api.searchAddress.mockResolvedValue({ data: { provider: 'VIETMAP', items: [{ label: 'Unresolvable Place', provider: 'VIETMAP', refId: 'bad' }] } });
  api.resolveAddress.mockImplementation(() => new Promise((_resolve, reject) => { failPlace = reject; }));
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
  await waitFor(() => expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('Synthetic map address'));
  const confirmation = screen.getByRole('checkbox', { name: /Tôi xác nhận địa chỉ/ });
  fireEvent.click(confirmation);
  fireEvent.change(screen.getByLabelText('Tìm địa chỉ'), { target: { value: 'Bad' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tìm địa chỉ' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Unresolvable Place' }));
  await act(async () => { failPlace(new Error('Synthetic resolve failure')); });
  expect(screen.getByText('Chưa xác định được vị trí địa chỉ đã chọn.')).toBeVisible();
  expect(confirmation).not.toBeChecked();
  expect(confirmation).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Lưu địa chỉ' })).toBeDisabled();
  expect(api.save).not.toHaveBeenCalled();
});

test('a stale reverse lookup cannot replace a newer selected address', async () => {
  const api = setup('addresses');
  let finish;
  api.reverseAddress.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.click(await screen.findByRole('button', { name: 'Thêm địa chỉ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Synthetic map pin' }));
  fireEvent.change(screen.getByLabelText('Tìm địa chỉ'), { target: { value: 'Synthetic' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tìm địa chỉ' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Synthetic address' }));
  finish({ data: { label: 'Old location', coordinates: [105, 20], commune: 'Old commune', areaCode: 'OLD' } });
  await waitFor(() => expect(screen.getByLabelText(/Địa chỉ đầy đủ/)).toHaveValue('Synthetic address'));
  expect(screen.getByLabelText('Khu vực phục vụ')).toHaveValue('Xã Mẫu');
});

test('unavailable care source does not become an empty list and prevents creation', async () => {
  const api = { load: jest.fn().mockRejectedValue({ code: 'NETWORK_ERROR' }) };
  render(<MemoryRouter><SessionProvider adapter={session}><CustomerCarePage api={api} /></SessionProvider></MemoryRouter>);
  expect(await screen.findByText('Chưa tải được thú cưng')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Thêm thú cưng' })).toBeDisabled();
  expect(screen.queryByText('Chưa có thú cưng')).not.toBeInTheDocument();
});


test('mounted pet list links to the owned avatar workspace',async()=>{
  const pet={id:'b'.repeat(24),name:'Mây',species:'DOG',breedCode:'dog-test',weightKg:5,version:0};
  const api={load:jest.fn().mockResolvedValue({data:{...catalog,items:[pet]}})};
  render(<MemoryRouter><SessionProvider adapter={session}><CustomerCarePage api={api}/></SessionProvider></MemoryRouter>);
  expect(await screen.findByRole('link',{name:/Ảnh và hồ sơ Mây/})).toHaveAttribute('href','/account/pets/'+pet.id);
  expect(screen.queryByRole('form', { name: 'Hồ sơ thú cưng' })).not.toBeInTheDocument();
});


test('editing uses a focused dialog and refuses to discard a changed draft silently', async()=>{
  const api=setup(); await waitFor(()=>expect(screen.getByRole('button',{name:'Thêm thú cưng'})).toBeEnabled()); fireEvent.click(screen.getByRole('button',{name:'Thêm thú cưng'}));
  fireEvent.change(screen.getByLabelText('Tên thú cưng',{exact:false}),{target:{value:'Mây mới'}});
  fireEvent.click(screen.getByRole('button',{name:'Đóng',exact:true})); expect(screen.getByRole('dialog',{name:'Để bé chờ một chút nhé?'})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Tiếp tục cùng bé'})); expect(screen.getByLabelText('Tên thú cưng',{exact:false})).toHaveValue('Mây mới'); expect(api.save).not.toHaveBeenCalled();
});


test('a malformed successful create acknowledgement keeps the original command to avoid duplicate pets',async()=>{
  const api=setup('pets',{code:'INVALID_RESPONSE',status:200});await waitFor(()=>expect(screen.getByRole('button',{name:'Thêm thú cưng'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:'Thêm thú cưng'}));
  fillWizardToHealth();fireEvent.click(screen.getByRole('button',{name:/Bổ sung sau nhé/}));fireEvent.click(screen.getByRole('button',{name:'Tiếp theo'}));
  fireEvent.click(screen.getByRole('checkbox',{name:/Mình đã xem lại thông tin của bé/}));
  fireEvent.submit(screen.getByRole('form',{name:'Hồ sơ thú cưng từng bước'}));await screen.findByText(/Chưa nhận được xác nhận tạo hồ sơ/);
  fireEvent.click(screen.getByRole('button',{name:'Thử lại cùng yêu cầu'}));await screen.findByRole('heading',{name:/Đã lưu thú cưng/});
  expect(api.save.mock.calls[1]).toEqual(api.save.mock.calls[0]);
});

test('does not create a pet until the owner confirms the reviewed information',async()=>{
  const api=setup();await waitFor(()=>expect(screen.getByRole('button',{name:'Thêm thú cưng'})).toBeEnabled());
  fireEvent.click(screen.getByRole('button',{name:'Thêm thú cưng'}));
  fillWizardToHealth();fireEvent.click(screen.getByRole('button',{name:/Bổ sung sau nhé/}));fireEvent.click(screen.getByRole('button',{name:'Tiếp theo'}));
  fireEvent.click(screen.getByRole('button',{name:'Lưu hồ sơ của bé'}));
  expect(screen.getByRole('checkbox',{name:/Mình đã xem lại thông tin của bé/})).toBeInvalid();
  expect(screen.getByRole('alert')).toHaveTextContent('Vui lòng xác nhận đã kiểm tra thông tin và nhu cầu chăm sóc trước khi lưu hồ sơ.');
  expect(api.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox',{name:/Mình đã xem lại thông tin của bé/}));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('pet editing shows a Vietnamese warning until care information is confirmed',async()=>{
  const pet={id:'b'.repeat(24),name:'Mây',species:'DOG',breedCode:'dog-test',weightKg:5,version:0,careNeedsConfirmed:true};
  const api={load:jest.fn().mockResolvedValue({data:{...catalog,items:[pet]}}),save:jest.fn()};
  render(<MemoryRouter><SessionProvider adapter={session}><CustomerCarePage api={api}/></SessionProvider></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button',{name:'Sửa hồ sơ'}));
  fireEvent.change(screen.getByLabelText('Tên thú cưng',{exact:false}),{target:{value:'Mây mới'}});
  fireEvent.click(screen.getByRole('button',{name:'Lưu thú cưng'}));
  expect(screen.getByRole('alert')).toHaveTextContent('Vui lòng xác nhận đã kiểm tra thông tin và nhu cầu chăm sóc trước khi lưu hồ sơ.');
  expect(api.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox',{name:/Tôi đã kiểm tra thông tin và nhu cầu chăm sóc/}));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});


async function editLegacyPet() {
  const pet = { id: 'b'.repeat(24), name: 'Mây', species: 'DOG', breedCode: 'dog-test', weightKg: 5, ageMonths: 0, version: 3 };
  const api = {
    load: jest.fn().mockResolvedValue({ data: { ...catalog, items: [pet] } }),
    save: jest.fn().mockResolvedValue({ data: { id: pet.id, version: 4 } })
  };
  render(<MemoryRouter><SessionProvider adapter={session}><CustomerCarePage api={api} /></SessionProvider></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Sửa hồ sơ' }));
  return api;
}

function confirmPetEdit() {
  fireEvent.click(screen.getByRole('checkbox', { name: /Tôi đã kiểm tra thông tin và nhu cầu chăm sóc/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thú cưng' }));
}

test('UC-15 changing only the name preserves an untouched legacy age of zero', async () => {
  const api = await editLegacyPet();
  const age = screen.getByLabelText('Tuổi ước tính (tháng)');
  expect(age).toHaveValue(0);
  expect(age).toBeValid();
  fireEvent.change(screen.getByLabelText('Tên thú cưng', { exact: false }), { target: { value: 'Mây mới' } });
  confirmPetEdit();
  expect(await screen.findByText('Đã lưu thú cưng.')).toBeVisible();
  expect(api.save.mock.calls[0][2]).toMatchObject({ name: 'Mây mới', ageMonths: 0, expectedVersion: 3 });
});

test('UC-15 re-entering zero is invalid and one month is accepted', async () => {
  const api = await editLegacyPet();
  const age = screen.getByLabelText('Tuổi ước tính (tháng)');
  fireEvent.change(age, { target: { value: '' } });
  fireEvent.change(age, { target: { value: '0' } });
  confirmPetEdit();
  expect(age).toHaveAccessibleDescription('Tuổi ước tính phải ít nhất 1 tháng và không vượt quá 600 tháng.');
  expect(api.save).not.toHaveBeenCalled();
  fireEvent.change(age, { target: { value: '1' } });
  confirmPetEdit();
  expect(await screen.findByText('Đã lưu thú cưng.')).toBeVisible();
  expect(api.save.mock.calls[0][2].ageMonths).toBe(1);
});

test('stale pet edits offer a confirmed reload instead of trapping the owner on the old version',async()=>{
  const pet={id:'b'.repeat(24),name:'Mây',species:'DOG',breedCode:'dog-test',weightKg:5,version:0};
  const api={load:jest.fn().mockResolvedValue({data:{...catalog,items:[pet]}}),save:jest.fn().mockRejectedValue({code:'VERSION_CONFLICT',status:409})};
  render(<MemoryRouter><SessionProvider adapter={session}><CustomerCarePage api={api}/></SessionProvider></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button',{name:'Sửa hồ sơ'}));
  fireEvent.change(screen.getByLabelText('Tên thú cưng',{exact:false}),{target:{value:'Mây mới'}});
  fireEvent.submit(screen.getByRole('form',{name:'Hồ sơ thú cưng'}));
  fireEvent.click(await screen.findByRole('button',{name:'Tải lại hồ sơ'}));
  expect(api.load).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:'Tải lại và bỏ bản sửa'}));
  await waitFor(()=>expect(api.load).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('form',{name:'Hồ sơ thú cưng'})).not.toBeInTheDocument();
});


test('wizard keeps typed values when going back and validates one phase at a time',async()=>{
  setup();await waitFor(()=>expect(screen.getByRole('button',{name:'Thêm thú cưng'})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:'Thêm thú cưng'}));
  fireEvent.change(screen.getByLabelText('Tên thú cưng',{exact:false}),{target:{value:'Mây'}});
  fireEvent.click(screen.getByRole('button',{name:'Tiếp theo'}));
  expect(screen.getByLabelText('Ảnh thú cưng')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Quay lại'}));
  expect(screen.getByLabelText('Tên thú cưng',{exact:false})).toHaveValue('Mây');
});


function setupOwnedProfile() {
  const pet={id:'b'.repeat(24),name:'Mây',species:'DOG',breedCode:'dog-test',weightKg:5,version:3,careNeedsConfirmed:true,
    careProfile:{feeding:{status:'KNOWN',value:'Ăn hạt mềm hai bữa; chủ nuôi đã cung cấp.'},allergies:{status:'UNKNOWN'},vaccination:{status:'NOT_PROVIDED'}}};
  const api={load:jest.fn().mockResolvedValue({data:{...catalog,items:[pet]}}),save:jest.fn()};
  render(<MemoryRouter initialEntries={['/account/pets/'+pet.id]}><SessionProvider adapter={session}><Routes><Route path="/account/pets/:petId" element={<CustomerCarePage api={api}/>}/></Routes></SessionProvider></MemoryRouter>);
  return api;
}

test('owned profile preserves customer notes and unknown health; contextual edit opens the health group',async()=>{
  const api=setupOwnedProfile();
  expect(await screen.findByRole('heading',{name:'Mây',level:1})).toBeVisible();
  expect(screen.getByText('Ăn hạt mềm hai bữa; chủ nuôi đã cung cấp.')).toBeVisible();
  expect(screen.getAllByText('Chưa biết').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Chưa cung cấp').length).toBeGreaterThan(0);
  expect(screen.queryByText('Khỏe mạnh')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Sửa sức khỏe và an toàn'}));
  expect(screen.getByLabelText('Tình trạng thông tin: Dị ứng')).toBeVisible();
  expect(screen.getByLabelText('Tình trạng thông tin: Dị ứng')).toHaveValue('UNKNOWN');
  const vaccinationStatus = screen.getByLabelText('Tình trạng thông tin: Vaccine và ngày tiêm');
  expect(vaccinationStatus).toHaveValue('NOT_PROVIDED');
  expect(vaccinationStatus.querySelector('option[value="NOT_PROVIDED"]')).toBeDisabled();
  expect(screen.queryByRole('option',{name:'Để bổ sung sau'})).not.toBeInTheDocument();
  expect(screen.getByLabelText('Tên thú cưng',{exact:false})).not.toBeVisible();
  expect(api.save).not.toHaveBeenCalled();
});

test('profile AI entry opens the existing consent and draft workflow without saving',async()=>{
  const api=setupOwnedProfile();
  fireEvent.click(await screen.findByRole('button',{name:'Đọc sổ bằng AI'}));
  expect(screen.getByText('Điền nhanh từ ảnh hoặc PDF sổ thú cưng').closest('details')).toHaveAttribute('open');
  expect(screen.getByLabelText('Tình trạng thông tin: Vaccine và ngày tiêm')).toBeVisible();
  expect(api.save).not.toHaveBeenCalled();
});

test('existing profile edit still preserves hidden-group text and reveals an invalid care field',async()=>{
  setupOwnedProfile();fireEvent.click(await screen.findByRole('button',{name:'Sửa sức khỏe và an toàn'}));
  fireEvent.change(screen.getByLabelText('Tình trạng thông tin: Dị ứng'),{target:{value:'KNOWN'}});
  const note=screen.getByLabelText('Chi tiết dị ứng');fireEvent.change(note,{target:{value:'Ghi chú mẫu'}});
  fireEvent.click(screen.getByRole('button',{name:'Cơ bản',exact:true}));
  expect(note).not.toBeVisible();fireEvent.invalid(note);
  await waitFor(()=>expect(note).toHaveFocus());expect(note).toBeVisible();expect(note).toHaveValue('Ghi chú mẫu');
  fireEvent.change(screen.getByLabelText('Tình trạng thông tin: Dị ứng'),{target:{value:'KNOWN'}});
  const emptyNote=screen.getByLabelText('Chi tiết dị ứng');fireEvent.invalid(emptyNote);
  expect(screen.getByText('Trường này là bắt buộc.')).toHaveAttribute('role', 'alert');
});

test('GBR-10 displays Not served label on saved addresses whose service area was paused', async () => {
  const rows = [
    { id: 'c'.repeat(24), label: 'Nhà đang phục vụ', location: '12 Phố Huế', areaCode: 'HN-TEST', areaLabel: 'Quận Hai Bà Trưng', served: true, version: 0 },
    { id: 'd'.repeat(24), label: 'Nhà tạm dừng', location: '99 Đường Tạm Dừng', areaCode: 'HN-PAUSED', areaLabel: null, served: false, version: 0 }
  ];
  const api = { load: jest.fn(async () => ({ data: { ...catalog, items: rows } })) };
  render(<MemoryRouter><SessionProvider adapter={session}><CustomerCarePage kind="addresses" api={api} /></SessionProvider></MemoryRouter>);

  expect(await screen.findByRole('heading', { name: 'Nhà đang phục vụ', exact: true })).toBeVisible();
  expect(screen.getByText('Khu vực phục vụ: Quận Hai Bà Trưng')).toBeVisible();
  const pausedHeading = screen.getByRole('heading', { name: 'Nhà tạm dừng', exact: true });
  const pausedCard = pausedHeading.closest('li');
  expect(within(pausedCard).getByText('Khu vực phục vụ: Ngoài khu vực phục vụ')).toBeVisible();
  expect(within(pausedCard).getByText('Ngoài khu vực phục vụ')).toBeVisible();
});

test('UC-12 shows booking codes, disables address removal while booked, and uses MSG73 for removable addresses', async () => {
  const rows = [
    {
      id: 'c'.repeat(24), label: 'Nhà đang đặt', location: '12 Phố Huế', areaCode: 'HN-TEST',
      areaLabel: 'Quận Hai Bà Trưng', served: true, version: 0,
      hasActiveBooking: true,
      activeBookings: [
        { id: '112233445566778899aabbcc', code: null },
        { id: 'aabbccddeeff001122334455', code: 'GR-1001' }
      ]
    },
    {
      id: 'd'.repeat(24), label: 'Nhà trống', location: '34 Phố Mới', areaCode: 'HN-TEST',
      areaLabel: 'Quận Hai Bà Trưng', served: true, version: 0,
      hasActiveBooking: false, activeBookings: []
    }
  ];
  const api = { load: jest.fn(async () => ({ data: { ...catalog, items: rows } })), archive: jest.fn() };
  render(<MemoryRouter><SessionProvider adapter={session}><CustomerCarePage kind="addresses" api={api} /></SessionProvider></MemoryRouter>);

  const busyCard = (await screen.findByRole('heading', { name: 'Nhà đang đặt', exact: true })).closest('li');
  expect(within(busyCard).getByText(/#99AABBCC, GR-1001/)).toBeVisible();
  expect(within(busyCard).getByRole('button', { name: 'Xóa địa chỉ' })).toBeDisabled();
  expect(within(busyCard).getByText('Không thể xóa địa chỉ đang dùng trong lịch đặt chưa kết thúc.')).toBeVisible();

  const freeCard = screen.getByRole('heading', { name: 'Nhà trống', exact: true }).closest('li');
  fireEvent.click(within(freeCard).getByRole('button', { name: 'Xóa địa chỉ' }));
  expect(screen.getByRole('dialog', { name: 'Xoá Nhà trống? Thao tác này không thể hoàn tác.' })).toBeVisible();
});

test('UC-13 shows Has a booking badge, disables pet removal with note, and uses MSG73 when removable', async () => {
  const rows = [
    { id: 'b'.repeat(24), name: 'Milo', species: 'DOG', breedCode: 'dog-test', weightKg: 5, version: 0, hasActiveBooking: true, activeBookings: [{ id: '112233445566778899aabbcc', code: null }] },
    { id: 'e'.repeat(24), name: 'Mây', species: 'CAT', breedCode: 'cat-test', weightKg: 3.5, version: 0, hasActiveBooking: false, activeBookings: [] }
  ];
  const api = { load: jest.fn(async () => ({ data: { ...catalog, items: rows } })), archive: jest.fn() };
  render(<MemoryRouter><SessionProvider adapter={session}><CustomerCarePage kind="pets" api={api} /></SessionProvider></MemoryRouter>);

  const miloCard = (await screen.findByRole('heading', { name: 'Milo' })).closest('li');
  expect(within(miloCard).getByText('Đang có lịch đặt')).toBeVisible();
  expect(within(miloCard).getByRole('button', { name: 'Xóa thú cưng Milo' })).toBeDisabled();
  expect(within(miloCard).getByText('Không thể xóa khi thú cưng đang có lịch đặt chưa kết thúc.')).toBeVisible();

  const mayCard = screen.getByRole('heading', { name: 'Mây' }).closest('li');
  fireEvent.click(within(mayCard).getByRole('button', { name: 'Xóa thú cưng Mây' }));
  expect(screen.getByRole('alertdialog', { name: 'Xoá Mây? Thao tác này không thể hoàn tác.' })).toBeVisible();
});

test('UC-14/UC-15 collects and edits optional Care requirements in wizard and edit form', async () => {
  const api = setup('pets');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Thêm thú cưng' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Thêm thú cưng' }));
  fireEvent.change(screen.getByLabelText('Tên thú cưng', { exact: false }), { target: { value: 'Bông' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
  fireEvent.click(screen.getByRole('button', { name: 'Để ảnh sau, tiếp tục' }));
  fireEvent.change(screen.getByLabelText('Giống', { exact: false }), { target: { value: 'dog-test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
  fireEvent.change(screen.getByLabelText('Cân nặng gần nhất (kg)', { exact: false }), { target: { value: '6.0' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));

  fireEvent.change(screen.getByLabelText('Tình trạng thông tin: Yêu cầu chăm sóc'), { target: { value: 'KNOWN' } });
  fireEvent.change(screen.getByLabelText('Chi tiết yêu cầu chăm sóc'), { target: { value: 'Chải lông sau khi đi dạo' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
  fireEvent.click(screen.getByRole('button', { name: /Bổ sung sau nhé/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp theo' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Mình đã xem lại thông tin của bé/ }));
  fireEvent.submit(screen.getByRole('form', { name: 'Hồ sơ thú cưng từng bước' }));

  await screen.findByRole('heading', { name: /Đã lưu thú cưng/ });
  expect(api.save).toHaveBeenCalledWith('pets', undefined, expect.objectContaining({
    careProfile: expect.objectContaining({
      careRequirements: { status: 'KNOWN', value: 'Chải lông sau khi đi dạo' }
    })
  }), expect.any(String));
});

test('UC-14/UC-15 renders vaccination status on pet cards and allows setting status and last date while keeping vaccine rows', async () => {
  const rows = [
    { id: 'b'.repeat(24), name: 'Milo', species: 'DOG', breedCode: 'dog-test', weightKg: 5, version: 0 },
    { id: 'e'.repeat(24), name: 'Mây', species: 'CAT', breedCode: 'cat-test', weightKg: 3.5, version: 0, vaccinationStatus: 'COMPLETE', lastVaccinationDate: '2026-10-15' },
    { id: 'f'.repeat(24), name: 'Cà phê', species: 'DOG', breedCode: 'dog-test', weightKg: 7, version: 0, vaccinationStatus: 'NOT_COMPLETE' }
  ];
  const api = { load: jest.fn(async () => ({ data: { ...catalog, items: rows } })), save: jest.fn(async () => ({ data: { id: rows[0].id, version: 1 } })) };
  render(<MemoryRouter><SessionProvider adapter={session}><CustomerCarePage kind="pets" api={api} /></SessionProvider></MemoryRouter>);

  const miloCard = (await screen.findByRole('heading', { name: 'Milo' })).closest('li');
  expect(within(miloCard).getByText('Không rõ')).toBeVisible();
  const mayCard = screen.getByRole('heading', { name: 'Mây' }).closest('li');
  expect(within(mayCard).getByText('Đủ mũi')).toBeVisible();
  const cafeCard = screen.getByRole('heading', { name: 'Cà phê' }).closest('li');
  expect(within(cafeCard).getByText('Chưa đủ mũi')).toBeVisible();

  fireEvent.click(within(miloCard).getByRole('button', { name: 'Sửa hồ sơ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Sức khỏe', exact: true }));
  fireEvent.change(screen.getByLabelText('Tình trạng tiêm chủng'), { target: { value: 'COMPLETE' } });
  fireEvent.change(screen.getByLabelText('Ngày tiêm gần nhất'), { target: { value: '2026-10-15' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Tôi đã kiểm tra thông tin và nhu cầu chăm sóc/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thú cưng' }));

  await waitFor(() => expect(api.save).toHaveBeenCalledWith('pets', rows[0].id, expect.objectContaining({
    vaccinationStatus: 'COMPLETE',
    lastVaccinationDate: '2026-10-15',
    expectedVersion: 0
  }), expect.any(String)));
});

test('UC-14/UC-15 blocks future vaccination dates in both last date and vaccine rows without submitting', async () => {
  const rows = [
    { id: 'b'.repeat(24), name: 'Milo', species: 'DOG', breedCode: 'dog-test', weightKg: 5, version: 0, vaccinationStatus: 'COMPLETE', lastVaccinationDate: '2026-10-15' }
  ];
  const api = { load: jest.fn(async () => ({ data: { ...catalog, items: rows } })), save: jest.fn() };
  render(<MemoryRouter><SessionProvider adapter={session}><CustomerCarePage kind="pets" api={api} /></SessionProvider></MemoryRouter>);

  fireEvent.click(await screen.findByRole('button', { name: 'Sửa hồ sơ' }));
  fireEvent.click(screen.getByRole('button', { name: 'Sức khỏe', exact: true }));
  fireEvent.change(screen.getByLabelText('Ngày tiêm gần nhất'), { target: { value: '2099-01-01' } });
  expect(screen.getByText('Ngày tiêm không được sau ngày hôm nay.')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /Tôi đã kiểm tra thông tin và nhu cầu chăm sóc/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thú cưng' }));
  expect(api.save).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText('Ngày tiêm gần nhất'), { target: { value: '2026-10-15' } });
  fireEvent.change(screen.getByLabelText('Tình trạng thông tin: Vaccine và ngày tiêm'), { target: { value: 'KNOWN' } });
  fireEvent.change(screen.getByLabelText('Tên vaccine 1', { exact: false }), { target: { value: '5in1' } });
  fireEvent.change(screen.getByLabelText('Ngày tiêm 1'), { target: { value: '2099-01-01' } });
  expect(screen.getByText('Ngày tiêm không được sau ngày hôm nay.')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /Tôi đã kiểm tra thông tin và nhu cầu chăm sóc/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thú cưng' }));
  expect(api.save).not.toHaveBeenCalled();
});

test('UC-14/UC-15 provides a dedicated vaccination book photo section alongside AI record import', async () => {
  setupOwnedProfile();
  expect(await screen.findByRole('heading', { name: 'Ảnh sổ tiêm' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Đọc sổ bằng AI' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Quản lý ảnh sổ tiêm' }));
  expect(await screen.findByText('Chọn ảnh JPG hoặc PNG, tối đa 5 MB.')).toBeVisible();
});

test('saving vaccination photo inside edit modal preserves mounted form, active tab, toast, import state, and blocks Escape from closing parent dialog', async () => {
  const petId = 'b'.repeat(24);
  let petVersion = 0;
  let avatarMeta = { version: 0, present: false };
  const origFetch = globalThis.fetch;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = jest.fn(() => 'blob:synthetic-book');
  URL.revokeObjectURL = jest.fn();
  const prepareSpy = jest.spyOn(avatarImage, 'prepareVaccinationBookImage').mockImplementation(async file => file);
  const okJson = body => ({ ok: true, status: 200, headers: new Headers({ 'Content-Type': 'application/json' }), json: async () => ({ ...body, meta: { schemaVersion: 1 } }) });
  const okJpeg = () => ({ ok: true, status: 200, headers: new Headers({ 'Content-Type': 'image/jpeg' }), blob: async () => new globalThis.Blob(['jpg'], { type: 'image/jpeg' }) });
  globalThis.fetch = jest.fn(async (url, options = {}) => {
    const target = String(url);
    if (target.includes('/pet-record-import')) return okJson({ data: { enabled: true } });
    if (target.endsWith('/vaccination-book/content')) return okJpeg();
    if (target.includes('/vaccination-book') && options.method === 'PUT') {
      avatarMeta = { version: avatarMeta.version + 1, present: true };
      petVersion += 1;
      return okJson({ data: avatarMeta });
    }
    if (target.includes('/vaccination-book')) return okJson({ data: avatarMeta });
    return okJson({ data: { version: 0, present: false } });
  });
  let resolveReload;
  const api = {
    load: jest.fn()
      .mockResolvedValueOnce({ data: { ...catalog, items: [{ id: petId, name: 'Milo', species: 'DOG', breedCode: 'dog-test', weightKg: 5, version: 0, careNeedsConfirmed: true }] } })
      .mockImplementationOnce(() => new Promise(resolve => { resolveReload = resolve; })),
    save: jest.fn(async (_kind, id, body) => ({ data: { id, version: body.expectedVersion + 1 } }))
  };
  let view;
  try {
    view = render(<MemoryRouter><SessionProvider adapter={{ resolve: async () => ({ status: 'authenticated', user: { id: 'a'.repeat(24), roles: ['CUSTOMER'] } }), getCsrfToken: () => 'synthetic-csrf' }}><CustomerCarePage kind="pets" api={api} /></SessionProvider></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Sửa hồ sơ' }));
    const editDialog = document.querySelector('dialog.pet-editor-dialog');
    expect(editDialog).toHaveAttribute('open');
    const importDetails = editDialog.querySelector('details');
    if (importDetails) importDetails.open = true;

    fireEvent.click(screen.getByRole('button', { name: 'Sức khỏe', exact: true }));
    const input = screen.getByLabelText('Chọn hoặc thay ảnh sổ tiêm');
    await waitFor(() => expect(input).not.toBeDisabled());
    fireEvent.change(input, { target: { files: [new globalThis.File(['book'], 'book.png', { type: 'image/png' })] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Lưu ảnh sổ tiêm' }));

    await screen.findByText('Đã lưu ảnh sổ tiêm.');
    // Even while background reload is still pending, modal form stays mounted on Sức khỏe tab and import details stays open
    expect(screen.getByRole('button', { name: 'Sức khỏe', exact: true })).toHaveAttribute('aria-pressed', 'true');
    if (importDetails) expect(importDetails.open).toBe(true);

    await act(async () => {
      resolveReload({ data: { ...catalog, items: [{ id: petId, name: 'Milo', species: 'DOG', breedCode: 'dog-test', weightKg: 5, version: petVersion, careNeedsConfirmed: true }] } });
    });
    expect(screen.getByText('Đã lưu ảnh sổ tiêm.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Sức khỏe', exact: true })).toHaveAttribute('aria-pressed', 'true');

    // Escape (cancel event) on nested delete-photo dialog must not close the outer edit-pet modal
    fireEvent.click(screen.getByRole('button', { name: 'Xóa ảnh sổ tiêm' }));
    const innerDeleteDialog = screen.getByRole('alertdialog');
    fireEvent(innerDeleteDialog, new window.Event('cancel', { bubbles: true, cancelable: true }));
    expect(innerDeleteDialog).not.toHaveAttribute('open');
    expect(editDialog).toHaveAttribute('open');
    expect(screen.getByText('Bỏ thay đổi chưa lưu?').closest('dialog')).not.toHaveAttribute('open');
  } finally {
    view?.unmount();
    prepareSpy.mockRestore();
    globalThis.fetch = origFetch;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  }
});

test('syncs editor.version after 504 + idempotent replay and after 504 + reload so saving pet avoids 409', async () => {
  const petId = 'b'.repeat(24);
  const origFetch = globalThis.fetch;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = jest.fn(() => 'blob:synthetic-book');
  URL.revokeObjectURL = jest.fn();
  const prepareSpy = jest.spyOn(avatarImage, 'prepareVaccinationBookImage').mockImplementation(async file => file);
  const okJson = body => ({ ok: true, status: 200, headers: new Headers({ 'Content-Type': 'application/json' }), json: async () => ({ ...body, meta: { schemaVersion: 1 } }) });
  const fail504 = () => ({ ok: false, status: 504, headers: new Headers({ 'Content-Type': 'application/json' }), text: async () => JSON.stringify({ error: { code: 'GATEWAY_TIMEOUT' } }), json: async () => ({ error: { code: 'GATEWAY_TIMEOUT' } }) });
  const okJpeg = () => ({ ok: true, status: 200, headers: new Headers({ 'Content-Type': 'image/jpeg' }), blob: async () => new globalThis.Blob(['jpg'], { type: 'image/jpeg' }) });

  try {
    // Path A: 504 on first PUT (server wrote & bumped pet version 0 -> 1), then idempotent replay returns replayed: true
    let serverPetVersion = 0;
    let putCalls = 0;
    globalThis.fetch = jest.fn(async (url, options = {}) => {
      const target = String(url);
      if (target.includes('/pet-record-import')) return okJson({ data: { enabled: false } });
      if (target.endsWith('/vaccination-book/content')) return okJpeg();
      if (target.includes('/vaccination-book') && options.method === 'PUT') {
        putCalls += 1;
        if (putCalls === 1) { serverPetVersion = 1; return fail504(); }
        return okJson({ data: { version: 1, present: true, replayed: true } });
      }
      return okJson({ data: { version: 0, present: false } });
    });
    const apiA = {
      load: jest.fn(async () => ({ data: { ...catalog, items: [{ id: petId, name: 'Milo', species: 'DOG', breedCode: 'dog-test', weightKg: 5, version: serverPetVersion, careNeedsConfirmed: true }] } })),
      save: jest.fn(async (_kind, id, body) => ({ data: { id, version: body.expectedVersion + 1 } }))
    };
    const viewA = render(<MemoryRouter><SessionProvider adapter={{ resolve: async () => ({ status: 'authenticated', user: { id: 'a'.repeat(24), roles: ['CUSTOMER'] } }), getCsrfToken: () => 'synthetic-csrf' }}><CustomerCarePage kind="pets" api={apiA} /></SessionProvider></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Sửa hồ sơ' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sức khỏe', exact: true }));
    const inputA = screen.getByLabelText('Chọn hoặc thay ảnh sổ tiêm');
    await waitFor(() => expect(inputA).not.toBeDisabled());
    fireEvent.change(inputA, { target: { files: [new globalThis.File(['book'], 'book.png', { type: 'image/png' })] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Lưu ảnh sổ tiêm' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Thử lại cùng yêu cầu' }));
    await screen.findByText('Đã lưu ảnh sổ tiêm.');
    fireEvent.click(screen.getByRole('checkbox', { name: /Tôi đã kiểm tra thông tin và nhu cầu chăm sóc/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu thú cưng' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thú cưng' }));
    await waitFor(() => expect(apiA.save).toHaveBeenCalledWith('pets', petId, expect.objectContaining({ expectedVersion: 1 }), expect.any(String)));
    viewA.unmount();

    // Path B: 504 on first PUT (server wrote & bumped pet version 0 -> 1), then user clicks "Tải lại ảnh"
    serverPetVersion = 0;
    let avatarVersion = 0;
    globalThis.fetch = jest.fn(async (url, options = {}) => {
      const target = String(url);
      if (target.includes('/pet-record-import')) return okJson({ data: { enabled: false } });
      if (target.endsWith('/vaccination-book/content')) return okJpeg();
      if (target.includes('/vaccination-book') && options.method === 'PUT') {
        serverPetVersion = 1;
        avatarVersion = 1;
        return fail504();
      }
      if (target.includes('/vaccination-book')) return okJson({ data: { version: avatarVersion, present: avatarVersion > 0 } });
      return okJson({ data: { version: 0, present: false } });
    });
    const apiB = {
      load: jest.fn(async () => ({ data: { ...catalog, items: [{ id: petId, name: 'Milo', species: 'DOG', breedCode: 'dog-test', weightKg: 5, version: serverPetVersion, careNeedsConfirmed: true }] } })),
      save: jest.fn(async (_kind, id, body) => ({ data: { id, version: body.expectedVersion + 1 } }))
    };
    const viewB = render(<MemoryRouter><SessionProvider adapter={{ resolve: async () => ({ status: 'authenticated', user: { id: 'a'.repeat(24), roles: ['CUSTOMER'] } }), getCsrfToken: () => 'synthetic-csrf' }}><CustomerCarePage kind="pets" api={apiB} /></SessionProvider></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Sửa hồ sơ' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sức khỏe', exact: true }));
    const inputB = screen.getByLabelText('Chọn hoặc thay ảnh sổ tiêm');
    await waitFor(() => expect(inputB).not.toBeDisabled());
    fireEvent.change(inputB, { target: { files: [new globalThis.File(['book'], 'book.png', { type: 'image/png' })] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Lưu ảnh sổ tiêm' }));
    await screen.findByRole('button', { name: 'Thử lại cùng yêu cầu' });
    fireEvent.click(screen.getByRole('button', { name: 'Tải lại ảnh' }));
    await screen.findByText('Đã tải lại ảnh hiện tại.');
    await waitFor(() => expect(apiB.load).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('checkbox', { name: /Tôi đã kiểm tra thông tin và nhu cầu chăm sóc/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu thú cưng' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thú cưng' }));
    await waitFor(() => expect(apiB.save).toHaveBeenCalledWith('pets', petId, expect.objectContaining({ expectedVersion: 1 }), expect.any(String)));
    viewB.unmount();
  } finally {
    prepareSpy.mockRestore();
    globalThis.fetch = origFetch;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  }
});
