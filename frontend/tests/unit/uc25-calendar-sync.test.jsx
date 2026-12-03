import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { BookingDateTime } from '../../src/components/calendar/BookingDateTime.jsx';
import { parseBookingDateTime } from '../../src/utils/calendar-date.js';

test('UC25 calendar day, manual field and local +07:00 API instant remain synchronized', () => {
  function Example() {
    const [value, setValue] = useState('2026-12-02T09:30');
    return <BookingDateTime label="Buổi 1 (giờ Việt Nam)" value={value} onChange={setValue}
      today="2026-12-02" minimum="2026-12-02T00:00" />;
  }
  const { container } = render(<Example />);
  const field = screen.getByLabelText('Buổi 1 (giờ Việt Nam)');
  const days = container.querySelectorAll('.pwc-week-calendar__days button');
  expect(days).toHaveLength(7);
  fireEvent.click(days[3]); // Thursday 03/12/2026 in the week beginning Mon 30/11.
  expect(field).toHaveValue('03/12/2026 09:30');
  expect(new Date(parseBookingDateTime(field.value) + '+07:00').toISOString()).toBe('2026-12-03T02:30:00.000Z');
  expect(container.querySelector('.pwc-calendar-time-caption')).toHaveTextContent('09:30');
});

test('Vietnam date time input rejects impossible dates and synchronizes valid input', () => {
  function Example() {
    const [value, setValue] = useState('2026-12-02T09:30');
    return <><BookingDateTime label="Buổi 1 (giờ Việt Nam)" value={value} onChange={setValue}
      today="2026-12-02" minimum="2026-12-02T00:00" /><output data-testid="iso">{value}</output></>;
  }
  render(<Example />);
  const field = screen.getByLabelText('Buổi 1 (giờ Việt Nam)');
  fireEvent.change(field, { target: { value: '31/11/2026 21:00' } });
  fireEvent.blur(field);
  expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByTestId('iso')).toBeEmptyDOMElement();
  fireEvent.change(field, { target: { value: '03/12/2026 21:00' } });
  expect(field).toHaveValue('03/12/2026 21:00');
  expect(screen.getByTestId('iso')).toHaveTextContent('2026-12-03T21:00');
  expect(field).toHaveAttribute('aria-invalid', 'false');
  expect(parseBookingDateTime('03/12/2026 24:00')).toBe('');
});
