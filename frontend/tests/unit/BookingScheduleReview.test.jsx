import { fireEvent, render, screen, within } from '@testing-library/react';
import { BookingScheduleReview } from '../../src/pages/public/BookingScheduleReview.jsx';

const starts = Array.from({ length: 60 }, (_, index) => {
  const date = new Date(Date.UTC(2026, 11, 11 + Math.floor(index / 3))).toISOString().slice(0, 10);
  return `${date}T${['09:00', '11:00', '14:00'][index % 3]}`;
});
const rows = () => within(screen.getByRole('list')).getAllByRole('listitem');

test.each([1, 2, 3])('shows all %i visits without pagination', count => {
  render(<BookingScheduleReview starts={starts.slice(0, count)} visitLength={15 * 60000} />);
  expect(rows()).toHaveLength(count);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
  expect(rows()[0]).toHaveTextContent('09:00 – 09:15');
  expect(rows()[0]).toHaveTextContent('11/12/2026');
});

test.each([4, 6, 60])('keeps %i visits compact and reaches every page without changing order or details', count => {
  const input = starts.slice(0, count);
  render(<BookingScheduleReview starts={input} visitLength={15 * 60000} renderDetails={index => `Địa điểm ${index + 1}`} />);
  expect(rows()).toHaveLength(3);
  expect(screen.queryByText('Buổi 4')).not.toBeInTheDocument();
  const toggle = screen.getByRole('button', { name: `Xem toàn bộ ${count} buổi` });
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: 'Trước' })).toBeDisabled();
  const seen = [];
  for (let offset = 0; offset < count; offset += 5) {
    expect(rows()).toHaveLength(Math.min(5, count - offset));
    rows().forEach((row, index) => {
      const number = offset + index + 1;
      expect(row).toHaveTextContent(`Buổi ${number}`);
      expect(row).toHaveTextContent(`Địa điểm ${number}`);
      seen.push(number);
    });
    if (offset + 5 < count) fireEvent.click(screen.getByRole('button', { name: 'Sau' }));
  }
  expect(seen).toEqual(Array.from({ length: count }, (_, index) => index + 1));
  expect(screen.getByRole('button', { name: 'Sau' })).toBeDisabled();
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(rows()).toHaveLength(3);
  fireEvent.click(toggle);
  expect(rows()[0]).toHaveTextContent('Buổi 1');
  expect(screen.getByRole('button', { name: 'Trước' })).toBeDisabled();
});

test('shows the correct Vietnam end date for an overnight visit and total duration', () => {
  render(<BookingScheduleReview starts={['2026-12-11T23:50', '2026-12-12T09:00']} visitLength={30 * 60000} />);
  expect(rows()[0]).toHaveTextContent('23:50 – 00:20');
  expect(rows()[0]).toHaveTextContent('Kết thúc 12/12/2026');
  expect(screen.getByText('1 giờ')).toBeVisible();
});
