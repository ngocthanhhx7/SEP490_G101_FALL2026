import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ServiceBackLink } from '../../src/components/ui/ServiceBackLink.jsx';

function Where() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}

afterEach(() => window.history.replaceState(null, ''));

test.each([
  ['/services?q=cat&page=2', '/services/abc', '/services'],
  ['/', '/services/abc', '/services'],
  ['/services/previous', '/services/abc', '/services'],
  ['/services?q=nail', '/booking/abc', '/services/abc'],
  ['/services/abc', '/booking/abc', '/services/abc']
])('Back from %s via %s preserves the actual preceding entry', (previous, current, fallback) => {
  window.history.replaceState({ idx: 1 }, '');
  render(<MemoryRouter initialEntries={[previous, current]}><Routes>
    <Route path="*" element={<><ServiceBackLink fallback={fallback} /><Where /></>} />
  </Routes></MemoryRouter>);
  fireEvent.click(screen.getByRole('link', { name: 'Quay lại' }));
  expect(screen.getByText(previous, { selector: 'output' })).toBeInTheDocument();
});

test.each([false, true])('direct entry uses a safe fallback (header=%s)', header => {
  window.history.replaceState({ idx: 0 }, '');
  render(<MemoryRouter initialEntries={['/services/abc']}><ServiceBackLink fallback="/services" header={header} /><Where /></MemoryRouter>);
  const back = screen.getByRole('link', { name: 'Quay lại' });
  expect(back).toHaveAttribute('href', '/services');
  expect(back.hasAttribute('data-page-back')).toBe(!header);
  fireEvent.click(back);
  expect(screen.getByText('/services', { selector: 'output' })).toBeInTheDocument();
});
