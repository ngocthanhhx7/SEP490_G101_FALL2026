import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AssignedCare } from '../../src/pages/sitter/AssignedCare.jsx';
import { VerifiedVisitRating } from '../../src/pages/customer/VerifiedVisitRating.jsx';

test('assigned care requires an acknowledged snapshot before requesting private notes', async () => {
  const data = { capturedAt: '2026-10-30T03:00:00Z', version: 'a'.repeat(64), acknowledged: false,
    pets: [{ id: 'pet', name: 'Milo', weightKg: 4, ageMonths: null, careProfile: { allergies: { status: 'UNKNOWN' } } }] };
  const api = { care: jest.fn().mockResolvedValueOnce({ data }).mockResolvedValue({ data: { ...data, acknowledged: true } }),
    acknowledgeCare: jest.fn().mockResolvedValue({ data: { acknowledged: true } }),
    accessNotes: jest.fn().mockResolvedValue({ data: { privateAccessNotes: 'Ghi chú riêng tổng hợp', expiresAt: '2099-01-01T00:00:00Z' } }) };
  render(<AssignedCare api={api} visitId="visit" />);
  fireEvent.click(screen.getByText('Hồ sơ chăm sóc'));
  await screen.findByText('Milo');
  expect(screen.getByText('Mở ghi chú ra vào')).toBeDisabled(); expect(api.accessNotes).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Xác nhận đã đọc hồ sơ'));
  await waitFor(() => expect(screen.getByText('Mở ghi chú ra vào')).toBeEnabled());
  expect(api.acknowledgeCare).toHaveBeenCalledWith('visit', data.version, expect.stringMatching(/^schedule:/));
  fireEvent.click(screen.getByText('Mở ghi chú ra vào'));
  await screen.findByText('Ghi chú riêng tổng hợp');
  fireEvent.click(screen.getByText('Đóng hồ sơ')); expect(screen.queryByText('Ghi chú riêng tổng hợp')).toBeNull();
});

test('assigned care keeps notes with no scheduled-end expiry visible until the Sitter closes them', async () => {
  const data = { version: 'a'.repeat(64), acknowledged: true, accessOpensAt: '2026-10-30T02:00:00Z', accessExpiresAt: null,
    pets: [{ id: 'pet', name: 'Milo', careProfile: {} }] };
  const api = { care: jest.fn().mockResolvedValue({ data }), accessNotes: jest.fn().mockResolvedValue({ data: {
    privateAccessNotes: 'Cửa bên hông', expiresAt: null } }) };
  render(<AssignedCare api={api} visitId="visit" />);
  fireEvent.click(screen.getByText('Hồ sơ chăm sóc'));
  await screen.findByText('Milo');
  expect(screen.getByText(/đến khi check-out/)).toBeInTheDocument();
  fireEvent.click(screen.getByText('Mở ghi chú ra vào'));
  await screen.findByText('Cửa bên hông');
  await waitFor(() => expect(screen.getByText('Cửa bên hông')).toBeInTheDocument());
});

test.each([false, true])('assigned care resolves pet trait labels when instructions are present: %s', async hasInstructions => {
  const data = { version: 'a'.repeat(64), acknowledged: true,
    traitCatalog: [{ code: 'fleas', label: 'Lông có bọ' }],
    pets: [{ id: 'pet', name: 'Milo', traits: ['fleas', 'unlisted-trait'], careProfile: {} }],
    ...(hasInstructions ? { careInstructions: { pets: [{ petId: 'pet', name: 'Milo' }] } } : {}) };
  const api = { care: jest.fn().mockResolvedValue({ data }) };
  render(<AssignedCare api={api} visitId="visit" defaultOpen />);
  if (hasInstructions) fireEvent.click(await screen.findByRole('button', { name: 'Xem hồ sơ thú cưng đầy đủ' }));
  expect(await screen.findByText(/Lông có bọ, Đặc điểm chưa có nhãn/)).toBeVisible();
  expect(screen.queryByText(/fleas|unlisted-trait/)).not.toBeInTheDocument();
});

test('rating preserves the same payload and key after an uncertain response', async () => {
  const api = { rateVisit: jest.fn().mockRejectedValueOnce({ code: 'TIMEOUT' }).mockResolvedValue({ data: { review: { id: 'review' } } }) };
  render(<VerifiedVisitRating api={api} visit={{ id: 'visit', version: 4, serviceName: 'Chăm sóc' }} />);
  fireEvent.change(screen.getByLabelText('Mức hài lòng'), { target: { value: '4' } });
  fireEvent.submit(screen.getByText('Gửi đánh giá').closest('form'));
  await screen.findByText('Kiểm tra lại đánh giá'); expect(screen.getByLabelText('Mức hài lòng')).toBeDisabled();
  fireEvent.submit(screen.getByText('Kiểm tra lại đánh giá').closest('form'));
  await screen.findByText('Cảm ơn bạn. Đánh giá của bạn đã được lưu.');
  expect(api.rateVisit.mock.calls[0]).toEqual(api.rateVisit.mock.calls[1]);
  expect(api.rateVisit.mock.calls[0][1]).toEqual({ rating: 4, comment: '', expectedVersion: 4 });
});
