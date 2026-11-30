import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { BookingDateTime } from '../../src/components/calendar/BookingDateTime.jsx';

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
  expect(field).toHaveValue('2026-12-03T09:30');
  expect(new Date(field.value + '+07:00').toISOString()).toBe('2026-12-03T02:30:00.000Z');
  expect(container.querySelector('.pwc-calendar-time-caption')).toHaveTextContent('09:30');
});
