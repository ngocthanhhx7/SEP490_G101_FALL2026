import { fireEvent, render, screen } from '@testing-library/react';
import { SitterAvailabilityPage } from '../../src/pages/sitter/SitterAvailabilityPage.jsx';
import { ApiError } from '../../src/services/api-client.js';

const availability = { zone: 'Asia/Ho_Chi_Minh', expectedVersion: 0, effectiveFrom: '2026-11-30',
  workingWindows: [{ weekday: 1, startLocalTime: '09:00', endLocalTime: '17:00' }] };

test.each([
  ['CONTRACT_REQUIRED', 'FULL_TIME_REQUIRED', 'Chỉ người chăm sóc có hợp đồng toàn thời gian đã xác minh mới được đăng ký giờ tại cửa hàng.'],
  ['SERVICE_CAPABILITY_REQUIRED', undefined, 'Cần xác minh kỹ năng tắm hoặc cắt tỉa tại cửa hàng trước khi đăng ký giờ tại đó.'],
  ['CONFIRMED_VISIT_CONFLICT', undefined, 'Thay đổi này làm buổi đã nhận hoặc lịch spa nằm ngoài giờ làm.']
])('UC-29 explains %s when the sitter saves a SHOP window', async (code, reasonCode, message) => {
  const api = {
    getAvailability: async () => ({ data: availability }),
    saveAvailability: async () => { throw new ApiError(code, 409, { reasonCode }); }
  };
  render(<SitterAvailabilityPage api={api} now={new Date('2026-11-30T03:00:00Z')} />);
  const select = await screen.findByLabelText('Nơi làm việc');
  fireEvent.change(select, { target: { value: 'SHOP' } });
  fireEvent.submit(select.closest('form'));
  expect(await screen.findByText(message, { exact: false })).toBeVisible();
});
