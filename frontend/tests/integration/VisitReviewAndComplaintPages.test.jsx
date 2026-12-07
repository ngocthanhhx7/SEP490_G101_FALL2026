import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { VisitReviewPage } from '../../src/pages/customer/VisitReviewPage.jsx';
import { ComplaintDetailsPage } from '../../src/pages/customer/ComplaintDetailsPage.jsx';

const visitId = 'visit-1';
function at(path, element) { return render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/visits/:visitId/review" element={element} /><Route path="/visits/:visitId/complaint" element={element} /><Route path="/complaints/:complaintId" element={element} /></Routes></MemoryRouter>); }

test('Customer can choose an accessible rating and sees pending without success claim', async () => {
  const api = { rateVisit: jest.fn().mockResolvedValue({ pending: true, status: 202 }) };
  at(`/visits/${visitId}/review`, <VisitReviewPage api={api} />);
  fireEvent.click(screen.getByRole('button', { name: '5 sao' }));
  fireEvent.click(screen.getByRole('button', { name: 'Gửi đánh giá' }));
  await waitFor(() => expect(api.rateVisit).toHaveBeenCalledWith({ visitId, expectedVersion: undefined, rating: 5, comment: undefined }));
  expect(await screen.findByRole('heading', { name: 'Đang chờ máy chủ' })).toBeVisible();
});

test('Complaint details shows private evidence, Vietnam dd/MM/yyyy HH:mm timestamps, and permits one objection', async () => {
  const api = { get: jest.fn().mockResolvedValue({ data: { id: 'case-1', kind: 'COMPLAINT', visitId, state: 'RESOLVED', version: 2, createdAt: '2026-12-05T09:25:00Z', summary: 'Đã xử lý', description: 'Nội dung', evidenceRefs: [{ mediaId: 'media-1' }], objection: { allowed: true, count: 0 }, settlement: { state: 'ON_HOLD' } } }), disagree: jest.fn().mockResolvedValue({ data: { id: 'case-1', kind: 'COMPLAINT', visitId, state: 'UNDER_REVIEW', version: 3, objection: { allowed: false, count: 1 } } }) };
  at('/complaints/case-1', <ComplaintDetailsPage api={api} />);
  expect(await screen.findByText('media-1')).toBeVisible();
  expect(screen.getByText('05/12/2026 16:25')).toBeVisible();
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: /Lý do/ }), { target: { value: 'Tôi chưa đồng ý' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi ý kiến' }));
  await waitFor(() => expect(api.disagree).toHaveBeenCalledWith({ complaintId: 'case-1', expectedVersion: 2, reason: 'Tôi chưa đồng ý' }));
});
