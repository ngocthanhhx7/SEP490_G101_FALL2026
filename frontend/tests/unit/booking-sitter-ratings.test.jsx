import { fireEvent, render, screen, within } from '@testing-library/react';
import { BookingSitterRatings } from '../../src/pages/customer/BookingSitterRatings.jsx';

beforeEach(() => {
  window.HTMLDialogElement.prototype.showModal = jest.fn(function () { this.setAttribute('open', ''); });
  window.HTMLDialogElement.prototype.close = jest.fn(function () { this.removeAttribute('open'); });
});

const shift = (id, sitterId, sitterName, state = 'COMPLETED') => ({ id, sitterId, sitterName, state, version: 3 });
const booking = (extra = {}) => ({
  ratingDeadlineAt: '2099-01-08T00:00:00Z', ratedSitterIds: ['rated'],
  careShifts: [shift('first', 'an', 'An'), shift('second', 'an', 'An'), shift('third', 'binh', 'Bình', 'ASSIGNED'),
    shift('fourth', 'rated', 'Chi')], ...extra
});

test('ST-BKG-10: one button per pet sitter who finished a visit, hidden after the rating is saved', async () => {
  const api = { rateVisit: jest.fn(async () => ({ data: { review: { id: 'review' } } })) };
  render(<BookingSitterRatings api={api} booking={booking()} />);
  expect(screen.getAllByRole('button', { name: /^Đánh giá người chăm sóc/ })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Đánh giá người chăm sóc: An' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('button', { name: 'Để sau' })).toBeInTheDocument();
  fireEvent.submit(within(dialog).getByRole('button', { name: 'Gửi đánh giá' }).closest('form'));
  expect(within(dialog).getByText('Vui lòng chọn mức độ hài lòng.')).toBeVisible();
  expect(api.rateVisit).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('radio', { name: '5 sao' }));
  fireEvent.submit(within(dialog).getByRole('button', { name: 'Gửi đánh giá' }).closest('form'));
  expect(await screen.findByText('Cảm ơn bạn. Đánh giá của bạn đã được lưu.')).toBeInTheDocument();
  expect(api.rateVisit).toHaveBeenCalledWith('second', { rating: 5, comment: '', expectedVersion: 3 }, expect.any(String));
  expect(screen.queryByRole('button', { name: /^Đánh giá người chăm sóc/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('UC87 uses authoritative rating candidates, groups split care shifts by booked visit and shows R3 fields', () => {
  const api = { rateVisit: jest.fn() };
  const rows = [
    { ...shift('a1', 'an', 'An'), customerVisitId: 'v1' },
    { ...shift('a2', 'an', 'An'), customerVisitId: 'v1' },
    { ...shift('a3', 'an', 'An'), customerVisitId: 'v2' },
    { ...shift('b1', 'binh', 'Bình', 'STAFF_CLOSED'), customerVisitId: 'v2' }
  ];
  render(<BookingSitterRatings api={api} booking={booking({
    ratingSitterVisits: rows, visits: [{ serviceName: 'Chăm sóc tại nhà', startAt: '2099-01-01T02:00:00Z', endAt: '2099-01-02T03:00:00Z' }]
  })} />);
  expect(screen.getAllByRole('button', { name: /^Đánh giá người chăm sóc/ })).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: 'Đánh giá người chăm sóc: An' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText('Đã hoàn thành 2 buổi chăm sóc')).toBeVisible();
  expect(within(dialog).getByText(/Chăm sóc tại nhà/)).toBeVisible();
  expect(within(dialog).getByText(/01\/01\/2099 – 02\/01\/2099/)).toBeVisible();
  expect(within(dialog).getByText(/chỉ có thể đánh giá mỗi người chăm sóc một lần/)).toBeVisible();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Để sau' }));
  fireEvent.click(screen.getByRole('button', { name: 'Đánh giá người chăm sóc: Bình' }));
  expect(within(screen.getByRole('dialog')).getByText('Đã hoàn thành 1 buổi chăm sóc')).toBeVisible();
});

test('UC87 authoritative empty candidates do not fall back to stale care shifts', () => {
  render(<BookingSitterRatings api={{}} booking={booking({ ratingSitterVisits: [] })} />);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('UC87 locks the dialog during submit and hides an already-rated sitter without a false success message', async () => {
  let reject;
  const api = { rateVisit: jest.fn(() => new Promise((_resolve, fail) => { reject = fail; })) };
  render(<BookingSitterRatings api={api} booking={booking()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Đánh giá người chăm sóc: An' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('radio', { name: '4 sao' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Gửi đánh giá' }));
  expect(within(dialog).queryByRole('button', { name: 'Để sau' })).not.toBeInTheDocument();
  expect(within(dialog).getByRole('button', { name: 'Gửi đánh giá' })).toBeDisabled();
  reject({ code: 'REVIEW_ALREADY_EXISTS' });
  expect(await screen.findByText('Bạn đã đánh giá người chăm sóc này trong lịch đặt.')).toBeVisible();
  expect(screen.queryByText('Cảm ơn bạn. Đánh giá của bạn đã được lưu.')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Đánh giá người chăm sóc: An' })).not.toBeInTheDocument();
});

test('ST-BKG-10: later keeps the button without sending a rating', () => {
  const api = { rateVisit: jest.fn() };
  render(<BookingSitterRatings api={api} booking={booking()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Đánh giá người chăm sóc: An' }));
  fireEvent.click(screen.getByRole('button', { name: 'Để sau' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Đánh giá người chăm sóc: An' })).toBeInTheDocument();
  expect(api.rateVisit).not.toHaveBeenCalled();
});

test.each([
  ['the booking has not ended', { ratingDeadlineAt: null }],
  ['the seven days are over', { ratingDeadlineAt: '2020-01-01T00:00:00Z' }]
])('ST-BKG-10: no rating button when %s', (_label, extra) => {
  render(<BookingSitterRatings api={{}} booking={booking(extra)} />);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
