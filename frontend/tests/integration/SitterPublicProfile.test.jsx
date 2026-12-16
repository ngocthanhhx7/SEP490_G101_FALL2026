import { beforeAll } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SitterPublicProfilePage } from '../../src/pages/sitter/SitterPublicProfilePage.jsx';
import { SitterProfileReviewsPage } from '../../src/pages/staff/SitterProfileReviewsPage.jsx';

test('sitter sends a separate public bio and retries an uncertain submission using its original key', async () => {
  const calls = [];
  const api = { own: async () => ({ profile: null }), submit: async (...args) => {
    calls.push(args);
    if (calls.length === 1) throw { code: 'TIMEOUT' };
    return { ...args[0], state: 'SUBMITTED', version: 1 };
  } };
  render(<SitterPublicProfilePage api={api} />);
  fireEvent.change(await screen.findByLabelText('Giới thiệu'), { target: { value: 'Public synthetic bio' } });
  fireEvent.change(screen.getByLabelText('Khu vực phục vụ'), { target: { value: 'HN-01\nHN-02' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi duyệt' }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: 'Gửi duyệt' }));
  await screen.findByText('Đã gửi hồ sơ chờ duyệt.');
  expect(calls[0]).toEqual(calls[1]);
  expect(calls[0][0]).toEqual({ bio: 'Public synthetic bio', areas: ['HN-01', 'HN-02'], expectedVersion: 0 });
});

test('an approved profile requires a meaningful edit and confirmation before going back to review', async () => {
  const profile = { bio: 'Giới thiệu hiện tại', areas: ['Hà Nội'], state: 'APPROVED', version: 3 };
  const submit = jest.fn(async body => ({ ...body, state: 'SUBMITTED', version: 4 }));
  const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  try {
    render(<MemoryRouter><SitterPublicProfilePage api={{ own: async () => ({ profile }), submit }} /></MemoryRouter>);
    const bio = await screen.findByLabelText('Giới thiệu');
    fireEvent.change(bio, { target: { value: ' Giới thiệu hiện tại ' } });
    expect(screen.queryByRole('button', { name: /Gửi duyệt/ })).not.toBeInTheDocument();
    fireEvent.change(bio, { target: { value: 'Giới thiệu mới' } });
    expect(screen.getByText('Hồ sơ sẽ tạm ngừng công bố')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Gửi duyệt lại' }));
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Gửi duyệt lại' }));
    await screen.findByText('Đang chờ duyệt');
    expect(submit).toHaveBeenCalledWith({ bio: 'Giới thiệu mới', areas: ['Hà Nội'], expectedVersion: 3 }, expect.any(String));
    expect(screen.queryByRole('button', { name: /Gửi duyệt/ })).not.toBeInTheDocument();
  } finally {
    confirm.mockRestore();
  }
});

test('review queue has empty/error states and sends versioned reviewer decision', async () => {
  const review = jest.fn(async () => { throw { code: 'VERSION_CONFLICT' }; });
  const api = { list: async () => ({ items: [{ userId: 'a'.repeat(24), bio: 'Synthetic submitted bio', areas: ['HN-01'], state:'SUBMITTED', version: 3 }], nextCursor: null }), review };
  const { unmount } = render(<SitterProfileReviewsPage api={api} />);
  fireEvent.click(await screen.findByRole('button', {name:'Xem và duyệt'}));
  fireEvent.change(await screen.findByLabelText('Lý do'), { target: { value: 'Reviewed content' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu quyết định' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('VERSION_CONFLICT');
  expect(review).toHaveBeenCalledWith('a'.repeat(24), { reason: 'Reviewed content', decision: 'APPROVE', expectedVersion: 3 }, expect.any(String));
  unmount();
  render(<SitterProfileReviewsPage api={{ list: async () => ({ items: [], nextCursor: null }) }} />);
  await waitFor(() => expect(screen.getByText('Không có hồ sơ chờ duyệt.')).toBeInTheDocument());
});

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

test('unknown review freezes decision and keeps its original key until acknowledged', async () => {
  const row = {userId:'a'.repeat(24),bio:'Synthetic public bio',areas:[],version:1,state:'SUBMITTED'};
  const api = {list:jest.fn().mockResolvedValue({items:[row]}),review:jest.fn().mockRejectedValue({code:'TIMEOUT'})};
  render(<SitterProfileReviewsPage api={api}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Xem và duyệt'}));
  fireEvent.change(screen.getByLabelText('Lý do'),{target:{value:'Synthetic review reason'}});
  fireEvent.click(screen.getByRole('button',{name:'Lưu quyết định'}));
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Lý do')).toBeDisabled();
  expect(screen.queryByRole('button',{name:'Đóng'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Kiểm tra lại cùng quyết định'}));
  await waitFor(()=>expect(api.review).toHaveBeenCalledTimes(2));
  expect(api.review.mock.calls[0]).toEqual(api.review.mock.calls[1]);
});

test('Staff sitter profiles table shows employeeCode/Chưa có mã without ID suffix and compacts service areas', async () => {
  const codedId = 'a'.repeat(24);
  const missingId = 'b'.repeat(24);
  const api = {
    list: jest.fn().mockResolvedValue({
      summary: { total: 2, SUBMITTED: 2, APPROVED: 0, REJECTED: 0 },
      items: [
        {
          userId: codedId,
          displayName: 'Nguyễn Hạnh',
          code: 'NV-2026-000009',
          bio: 'Chăm sóc thú cưng cẩn thận',
          areas: ['Cầu Giấy', 'Đống Đa', 'Ba Đình', 'Tây Hồ'],
          state: 'SUBMITTED',
          version: 1,
          updatedAt: '2026-12-01T08:00:00.000Z'
        },
        {
          userId: missingId,
          displayName: 'Phạm Quỳnh',
          code: null,
          bio: 'Chăm sóc mèo tại nhà',
          areas: ['Hoàn Kiếm'],
          state: 'SUBMITTED',
          version: 1,
          updatedAt: '2026-12-01T09:00:00.000Z'
        }
      ],
      nextCursor: null
    }),
    review: jest.fn()
  };

  render(<SitterProfileReviewsPage api={api} />);
  const codedRow = await screen.findByRole('row', { name: /Nguyễn Hạnh/ });
  expect(within(codedRow).getByText('NV-2026-000009')).toBeVisible();
  expect(codedRow).not.toHaveTextContent('aaaaaa');
  expect(within(codedRow).getByText('Cầu Giấy, Đống Đa')).toBeVisible();
  expect(codedRow).not.toHaveTextContent('Tây Hồ');
  const moreButton = within(codedRow).getByRole('button', { name: '+2 khu vực' });
  fireEvent.mouseEnter(moreButton.closest('.staff-sitter-areas'));
  expect(within(codedRow).getByRole('tooltip')).toHaveTextContent('Cầu Giấy, Đống Đa, Ba Đình, Tây Hồ');
  fireEvent.click(moreButton);
  expect(within(codedRow).getByText('Cầu Giấy, Đống Đa, Ba Đình, Tây Hồ')).toBeVisible();
  fireEvent.click(within(codedRow).getByRole('button', { name: 'Thu gọn' }));
  expect(codedRow).not.toHaveTextContent('Tây Hồ');

  const missingRow = screen.getByRole('row', { name: /Phạm Quỳnh/ });
  expect(within(missingRow).getByText('Chưa có mã')).toBeVisible();
  expect(missingRow).not.toHaveTextContent('bbbbbb');

  fireEvent.click(within(missingRow).getByRole('button', { name: 'Xem và duyệt' }));
  expect(await screen.findByText('Mã nhân viên: Chưa có mã')).toBeVisible();
  expect(screen.queryByText(missingId)).not.toBeInTheDocument();
});

test('Staff sitter profiles table and review dialog prefer resolved areaLabels and hide unresolved area codes', async () => {
  const api = {
    list: jest.fn().mockResolvedValue({
      summary: { total: 1, SUBMITTED: 1, APPROVED: 0, REJECTED: 0 },
      items: [
        {
          userId: 'c'.repeat(24),
          displayName: 'Nguyễn Minh An',
          code: 'NV-2026-000010',
          bio: 'Chăm sóc thú cưng tại nhà.',
          areas: ['COMMUNE_00256', 'COMMUNE_UNKNOWN_999'],
          areaLabels: ['Phường Hai Bà Trưng', 'COMMUNE_UNKNOWN_999'],
          state: 'SUBMITTED',
          version: 1,
          updatedAt: '2026-12-13T08:00:00.000Z'
        }
      ],
      nextCursor: null
    }),
    review: jest.fn()
  };

  render(<SitterProfileReviewsPage api={api} />);
  const row = await screen.findByRole('row', { name: /Nguyễn Minh An/ });
  expect(within(row).getByText('Phường Hai Bà Trưng, Chưa rõ khu vực')).toBeVisible();
  expect(row).not.toHaveTextContent(/COMMUNE_00256|COMMUNE_UNKNOWN_999/);

  fireEvent.click(within(row).getByRole('button', { name: 'Xem và duyệt' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Phường Hai Bà Trưng, Chưa rõ khu vực')).toBeVisible();
  expect(dialog).not.toHaveTextContent(/COMMUNE_00256|COMMUNE_UNKNOWN_999/);
});
