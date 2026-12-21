import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../../src/app/App.jsx';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { ContactPage } from '../../src/pages/public/ContactPage.jsx';
import { ApiError } from '../../src/services/api-client.js';
import { sendContactMessage } from '../../src/services/contact-api.js';
test('about is a public route with the current project team and service links', async () => {
  render(<MemoryRouter initialEntries={['/about']}><App sessionAdapter={{ resolve: async () => ({ status: 'guest' }) }} /></MemoryRouter>);
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('PawWorld Care');
  for (const name of ['Nguyễn Ngọc Thành', 'Đoàn Tiến Đạt', 'Phạm Thành Chung', 'Đặng Văn Hải', 'Nguyễn Hữu Anh Nhật']) {
    expect(screen.getByRole('heading', { name })).toBeVisible();
  }
  expect(screen.queryByText(/Meal Kit|người sáng lập|Hà Thành Vị/i)).not.toBeInTheDocument();
  const navigation = screen.getByRole('navigation', { name: 'Điều hướng chính' });
  expect(within(navigation).getByRole('link', { name: 'Về chúng tôi' })).toHaveAttribute('aria-current', 'page');
  expect(within(navigation).getByRole('link', { name: 'Liên hệ' })).toHaveAttribute('href', '/contact');
  await waitFor(() => expect(screen.queryByText('Đang kiểm tra phiên…')).not.toBeInTheDocument());
});
test('contact search and categories filter the actual expandable support answers', () => {
  render(<MemoryRouter><ContactPage /></MemoryRouter>);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'khu vuc' } });
  expect(screen.getByText('Làm sao kiểm tra địa chỉ của tôi có được phục vụ?')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Xem tất cả câu hỏi' }));
  fireEvent.click(screen.getByRole('button', { name: /Chính sách & hỗ trợ/ }));
  expect(screen.queryByText('Paw World Care hỗ trợ chó hay mèo?')).not.toBeInTheDocument();
  expect(screen.getByText('Thông tin cá nhân của tôi được xử lý thế nào?')).toBeVisible();
  const toggle = screen.getByRole('button', { name: 'Thông tin cá nhân của tôi được xử lý thế nào?' });
  const answer = document.getElementById(toggle.getAttribute('aria-controls'));
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(answer).not.toBeVisible();
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(answer).toBeVisible();
  fireEvent.click(toggle);
  expect(answer).not.toBeVisible();
});
function fillForm() {
  fireEvent.change(screen.getByRole('textbox', { name: 'Họ và tên đệm' }), { target: { value: 'Synthetic' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Tên' }), { target: { value: 'Visitor' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Email phản hồi' }), { target: { value: 'visitor@example.test' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Nội dung' }), { target: { value: 'Please explain the available pet care services.' } });
  fireEvent.click(screen.getByRole('checkbox'));
}
test('rejects a phone with no digits before sending a contact request', () => {
  const send = jest.fn();
  render(<MemoryRouter><ContactPage send={send} /></MemoryRouter>);
  fillForm();
  const phone = screen.getByRole('textbox', { name: /Số điện thoại/ });
  fireEvent.change(phone, { target: { value: '--------' } });
  fireEvent.submit(screen.getByRole('form', { name: 'Gửi lời nhắn' }));
  expect(phone).toHaveFocus();
  expect(send).not.toHaveBeenCalled();
});

test('contact sends consented details, prevents duplicate in-flight submits, and clears only after acceptance', async () => {
  let accept; const send = jest.fn(() => new Promise(resolve => { accept = resolve; }));
  render(<MemoryRouter><ContactPage send={send} /></MemoryRouter>);
  fillForm(); const form = screen.getByRole('form', { name: 'Gửi lời nhắn' });
  fireEvent.submit(form); fireEvent.submit(form);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ name: 'Synthetic Visitor', consent: true, phone: '', email: 'visitor@example.test' }));
  expect(screen.getByRole('button', { name: 'Đang gửi…' })).toBeDisabled();
  accept({ status: 'ACCEPTED' });
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Máy chủ email đã tiếp nhận'));
  expect(screen.getByRole('textbox', { name: 'Nội dung' })).toHaveValue('');
});
test('contact retains the message when delivery is uncertain', async () => {
  render(<MemoryRouter><ContactPage send={async () => { throw new ApiError('CONTACT_DELIVERY_UNCERTAIN'); }} /></MemoryRouter>);
  fillForm(); fireEvent.submit(screen.getByRole('form', { name: 'Gửi lời nhắn' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Thư có thể đã được tiếp nhận');
  expect(screen.getByRole('textbox', { name: 'Nội dung' })).not.toHaveValue('');
});
test('contact keeps form values and focuses a malformed optional phone before sending', () => {
  const send = jest.fn();
  render(<MemoryRouter><ContactPage send={send} /></MemoryRouter>);
  fillForm();
  const phone = screen.getByLabelText('Số điện thoại (không bắt buộc)');
  fireEvent.change(phone, { target: { value: '  invalid  ' } });
  fireEvent.submit(screen.getByRole('form', { name: 'Gửi lời nhắn' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Kiểm tra lại số điện thoại');
  expect(phone).toHaveAccessibleDescription('Kiểm tra lại số điện thoại.');
  expect(phone).toHaveFocus();
  expect(phone).toHaveValue('  invalid  ');
  expect(send).not.toHaveBeenCalled();
});
test.each(['STAFF', 'SALE_STAFF', 'ADMIN'])('hides contact message form and shows MSG15 for internal role %s', async role => {
  const send = jest.fn();
  render(
    <MemoryRouter initialEntries={['/contact']}>
      <SessionProvider adapter={{ resolve: async () => ({ status: 'authenticated', user: { id: 'u-' + role, roles: [role] } }) }}>
        <ContactPage send={send} />
      </SessionProvider>
    </MemoryRouter>
  );
  expect(await screen.findByRole('alert')).toHaveTextContent('Bạn không có quyền mở trang này.');
  expect(screen.queryByRole('form', { name: 'Gửi lời nhắn' })).not.toBeInTheDocument();
  expect(send).not.toHaveBeenCalled();
});
test.each(['CUSTOMER', 'PET_SITTER'])('keeps contact message form visible for %s', async role => {
  render(
    <MemoryRouter initialEntries={['/contact']}>
      <SessionProvider adapter={{ resolve: async () => ({ status: 'authenticated', user: { id: 'u-' + role, roles: [role] } }) }}>
        <ContactPage send={jest.fn()} />
      </SessionProvider>
    </MemoryRouter>
  );
  expect(await screen.findByRole('form', { name: 'Gửi lời nhắn' })).toBeVisible();
});
test('contact adapter never reports success on network loss or malformed provider receipt', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = jest.fn().mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ data: { status: 'UNKNOWN' } }) });
    await expect(sendContactMessage({})).rejects.toMatchObject({ code: 'CONTACT_DELIVERY_UNCERTAIN' });
    await expect(sendContactMessage({})).rejects.toMatchObject({ code: 'CONTACT_DELIVERY_UNCERTAIN' });
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
  } finally { globalThis.fetch = original; }
});
