jest.mock('../../src/components/payroll/EmploymentContractEditor.jsx', () => {
  const React = jest.requireActual('react');
  return { EmploymentContractEditor: ({ onVerified }) => { React.useEffect(() => { onVerified?.(true); }, [onVerified]); return <section>Signed contract fixture; lifecycle tested separately</section>; } };
});
﻿import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { jest } from '@jest/globals';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SitterApplicationReviewPage } from '../../src/pages/admin/SitterApplicationReviewPage.jsx';

const checked = { validIdentity: true, adult: true, portrait: true, petExperience: true };
const checkLabels = ['Giấy tờ định danh hợp lệ', 'Đủ 18 tuổi', 'Có ảnh chân dung', 'Có kinh nghiệm với thú cưng'];

describe('Admin sitter application review', () => {
  test('requires a rejection reason and sends a versioned Admin decision', async () => {
    const application = { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', displayName: 'Nguyễn Văn A',
      contact: { channel: 'EMAIL', value: 'sitter@example.test' }, ageEligible: true,
      employmentType: 'PART_TIME', experience: 'Có kinh nghiệm chăm sóc chó mèo.', requestedServices: ['Cho mèo ăn'], workAreas: ['Quận 1'],
      documents: [], state: 'INTERVIEW', version: 2, decisionReason: null, rejectedAt: null, reapplyAt: null };
    const api = { get: jest.fn(async () => ({ data: application })),
      startReview: jest.fn(),
      decide: jest.fn(async () => ({ data: { state: 'REJECTED', reapplyAt: '2026-11-13T03:00:00.000Z' } })),
      documentUrl: jest.fn(() => '/api/v1/applications/document') };
    render(<MemoryRouter initialEntries={[`/admin/applications/${application.id}`]}>
      <Routes><Route path="/admin/applications/:applicationId" element={<SitterApplicationReviewPage api={api} />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('sitter@example.test');
    expect(screen.queryByText(/EMAIL/)).not.toBeInTheDocument();
    expect(screen.getByText('Bán thời gian')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối hồ sơ' }));
    expect(await screen.findByText('Nhập lý do từ chối, tối thiểu 3 ký tự.')).toBeInTheDocument();
    expect(api.decide).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Lý do quyết định'), { target: { value: 'Thiếu kinh nghiệm liên quan.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối hồ sơ' }));
    await waitFor(() => expect(api.decide).toHaveBeenCalledWith({
      applicationId: application.id, action: 'REJECT', reason: 'Thiếu kinh nghiệm liên quan.',
      interviewNote: '', expectedVersion: 2
    }));
  });

  test('requires a reason and sends versioned suspension or reinstatement for an approved Sitter', async () => {
    const application = { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', displayName: 'Nguyễn Văn A',
      contact: { channel: 'EMAIL', value: 'sitter@example.test' }, ageEligible: true,
      experience: 'Có kinh nghiệm chăm sóc chó mèo.', requestedServices: ['Cho mèo ăn'], workAreas: ['Quận 1'],
      documents: [], state: 'APPROVED', version: 1, decisionReason: 'Hồ sơ đạt yêu cầu.',
      sitterStatus: { status: 'ACTIVE', reason: null, version: 0, changedAt: '2026-10-14T00:00:00.000Z' } };
    const suspendedApplication = { ...application, sitterStatus: { ...application.sitterStatus,
      status: 'SUSPENDED', reason: 'Đang rà soát hồ sơ cập nhật.', version: 1 } };
    const api = { get: jest.fn().mockResolvedValueOnce({ data: application }).mockResolvedValueOnce({ data: suspendedApplication }),
      startReview: jest.fn(), decide: jest.fn(),
      changeSitterStatus: jest.fn(async () => ({ data: { status: 'SUSPENDED', version: 1 } })),
      documentUrl: jest.fn(() => '/api/v1/applications/document') };
    render(<MemoryRouter initialEntries={[`/admin/applications/${application.id}`]}>
      <Routes><Route path="/admin/applications/:applicationId" element={<SitterApplicationReviewPage api={api} />} /></Routes>
    </MemoryRouter>);
    await screen.findByText('Đang hoạt động');
    expect(screen.getByText('Chưa cung cấp (hồ sơ cũ)')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Tạm ngưng Sitter' }));
    expect(await screen.findByText('Nhập lý do trạng thái, tối thiểu 3 ký tự.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Lý do thay đổi trạng thái'), { target: { value: 'Đang rà soát hồ sơ cập nhật.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tạm ngưng Sitter' }));
    await waitFor(() => expect(api.changeSitterStatus).toHaveBeenCalledWith({
      applicationId: application.id, action: 'SUSPEND', reason: 'Đang rà soát hồ sơ cập nhật.', expectedVersion: 0
    }));
    expect(await screen.findByRole('button', { name: 'Khôi phục Sitter' })).toBeInTheDocument();
    expect(screen.queryByText(/Offer check đang chờ P21/)).not.toBeInTheDocument();
  });
});

test('approval requires a decision reason and describes upgrading the verified account', async () => {
  const application = { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', displayName: 'Ứng viên thử nghiệm',
    contact: { channel: 'EMAIL', value: 'applicant@example.test' }, ageEligible: true,
    experience: 'Có kinh nghiệm chăm sóc.', requestedServices: ['Chăm sóc'], workAreas: ['Hà Nội'],
    documents: [], state: 'INTERVIEW', version: 3,
    assessment: { checklist: checked, callAt: '2026-11-27T02:00:00.000Z', outcome: 'PASSED', version: 2 } };
  const api = { get: jest.fn(async () => ({ data: application })),
    decide: jest.fn(async () => ({ data: { state: 'APPROVED' } })) };
  render(<MemoryRouter initialEntries={[`/admin/applications/${application.id}`]}>
    <Routes><Route path="/admin/applications/:applicationId" element={<SitterApplicationReviewPage api={api} />} /></Routes>
  </MemoryRouter>);
  await screen.findByText('applicant@example.test');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Duyệt và cấp quyền Pet Sitter' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Duyệt và cấp quyền Pet Sitter' }));
  expect(await screen.findByText('Nhập lý do duyệt, tối thiểu 3 ký tự.')).toBeVisible();
  expect(api.decide).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Lý do quyết định'), { target: { value: 'Đã thẩm định và xác nhận hợp đồng ký.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Duyệt và cấp quyền Pet Sitter' }));
  expect(await screen.findByText('Đơn ứng tuyển đã được duyệt. Tài khoản người chăm sóc đã sẵn sàng và email chào mừng đã được gửi.')).toBeVisible();
  expect(api.decide).toHaveBeenCalledWith(expect.objectContaining({ action: 'APPROVE', expectedVersion: 3 }));
});

test('only the current workflow step is actionable before an interview decision', async () => {
  const application = { id: 'a'.repeat(24), displayName: 'Ứng viên tổng hợp', contact: { channel: 'EMAIL', value: 'applicant@example.test' },
    ageEligible: true, experience: 'Tổng hợp', requestedServices: [], workAreas: [], documents: [], state: 'PENDING', version: 0,
    timeline: [{ state: 'PENDING', occurredAt: '2026-10-30T08:00:00Z' }] };
  const api = { get: jest.fn(async () => ({ data: { ...application } })),
    startReview: jest.fn(async () => { application.state = 'UNDER_REVIEW'; application.version = 1; }),
    saveAssessment: jest.fn(async ({ checklist, callAt, outcome }) => {
      application.assessment = { checklist, callAt, outcome, version: 1 };
    }),
    startInterview: jest.fn(async () => { application.state = 'INTERVIEW'; application.version = 2; }), decide: jest.fn() };
  render(<MemoryRouter initialEntries={[`/admin/applications/${application.id}`]}><Routes>
    <Route path="/admin/applications/:applicationId" element={<SitterApplicationReviewPage api={api} />} />
  </Routes></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Bắt đầu thẩm định' }));
  expect(screen.queryByRole('button', { name: 'Duyệt và cấp quyền Pet Sitter' })).not.toBeInTheDocument();
  const move = await screen.findByRole('button', { name: 'Chuyển sang phỏng vấn' });
  expect(move).toBeDisabled();
  for (const label of checkLabels) fireEvent.click(screen.getByRole('checkbox', { name: label }));
  expect(move).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thẩm định' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Chuyển sang phỏng vấn' })).toBeEnabled());
  for (const label of checkLabels) expect(screen.getByRole('checkbox', { name: label })).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Chuyển sang phỏng vấn' }));
  expect(await screen.findByRole('button', { name: 'Duyệt và cấp quyền Pet Sitter' })).toBeVisible();
  expect(api.startReview).toHaveBeenCalledWith({ applicationId: application.id, expectedVersion: 0 });
  expect(api.saveAssessment).toHaveBeenCalledWith(expect.objectContaining({ applicationId: application.id, expectedVersion: 1,
    expectedAssessmentVersion: 0, checklist: checked, callAt: null, outcome: null }));
  expect(api.startInterview).toHaveBeenCalledWith({ applicationId: application.id, expectedVersion: 1 });
  expect(api.decide).not.toHaveBeenCalled();
});

test('an older interview opens for editing and requires a saved call time and passing result to approve', async () => {
  const application = { id: 'a'.repeat(24), displayName: 'Ứng viên cũ', contact: { channel: 'EMAIL', value: 'old@example.test' },
    requestedServices: [], workAreas: [], documents: [], state: 'INTERVIEW', version: 2 };
  const api = { get: jest.fn(async () => ({ data: { ...application } })),
    saveAssessment: jest.fn(async ({ checklist, callAt, outcome }) => {
      application.assessment = { checklist, callAt, outcome, version: (application.assessment?.version ?? 0) + 1 };
    }) };
  render(<MemoryRouter><SitterApplicationReviewPage api={api} applicationId={application.id} /></MemoryRouter>);
  const approval = () => screen.getByRole('button', { name: 'Duyệt và cấp quyền Pet Sitter' });
  expect(await screen.findByRole('button', { name: 'Duyệt và cấp quyền Pet Sitter' })).toBeDisabled();
  for (const label of checkLabels) fireEvent.click(screen.getByRole('checkbox', { name: label }));
  fireEvent.change(screen.getByLabelText('Thời gian gọi (giờ Việt Nam)'), { target: { value: '2099-01-01T09:00' } });
  fireEvent.change(screen.getByLabelText('Kết quả phỏng vấn'), { target: { value: 'PASSED' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thẩm định' }));
  expect(await screen.findByText(/Nhập thời gian đã gọi/)).toBeVisible();
  expect(api.saveAssessment).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Thời gian gọi (giờ Việt Nam)'), { target: { value: '2026-11-27T09:00' } });
  fireEvent.change(screen.getByLabelText('Kết quả phỏng vấn'), { target: { value: 'UNREACHABLE' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thẩm định' }));
  const toast = await screen.findByText('Thay đổi của bạn đã được lưu.');
  expect(toast.closest('[role="status"]')).toHaveClass('pwc-toast');
  expect(await screen.findByLabelText('Kết quả phỏng vấn')).toHaveValue('UNREACHABLE');
  expect(approval()).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Từ chối hồ sơ' })).toBeEnabled();
  fireEvent.change(screen.getByLabelText('Kết quả phỏng vấn'), { target: { value: 'PASSED' } });
  expect(approval()).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thẩm định' }));
  await waitFor(() => expect(approval()).toBeEnabled());
  expect(api.saveAssessment).toHaveBeenLastCalledWith(expect.objectContaining({ expectedVersion: 2, expectedAssessmentVersion: 1,
    checklist: checked, callAt: '2026-11-27T09:00:00+07:00', outcome: 'PASSED' }));
});

test('maps requested service codes and contact channel labels to Vietnamese text', async () => {
  const application = { id: 'b'.repeat(24), displayName: 'Nguyễn Thị Lan',
    contact: { channel: 'PHONE', value: '+84912345601' }, ageEligible: true,
    employmentType: 'FULL_TIME', experience: 'Có 3 năm kinh nghiệm chăm sóc chó mèo.',
    requestedServices: ['home-care', 'dog-walking'], workAreas: ['Quận Ba Đình'],
    documents: [], state: 'PENDING', version: 0 };
  const api = { get: jest.fn(async () => ({ data: application })) };
  render(<MemoryRouter><SitterApplicationReviewPage api={api} applicationId={application.id} /></MemoryRouter>);
  await screen.findByText('0912 345 601');
  expect(screen.getByText('Số điện thoại')).toBeVisible();
  expect(screen.getByText('Email').nextElementSibling).toHaveTextContent('—');
  expect(screen.getByText('Chăm sóc tại gia · Dắt chó đi dạo')).toBeVisible();
  expect(screen.queryByText(/home-care|dog-walking|PHONE|EMAIL/)).not.toBeInTheDocument();
});

test('UC-18 shows both contacts, passport details and Vietnam submission time without requesting images on load', async () => {
  const application = {
    id: 'a'.repeat(24), displayName: 'Nguyễn Thùy An', state: 'UNDER_REVIEW', version: 1,
    applicationCode: 'HS-DEMO123', createdAt: '2026-12-12T18:30:00Z',
    contact: { channel: 'EMAIL', value: 'an@example.test' }, phoneNumber: '+84912345601',
    identityNumber: 'DEMO12345', dateOfBirth: '1996-12-14', age: 29, ageEligible: true,
    requestedServices: ['home-care'], workAreas: ['Cầu Giấy'], experience: 'Chăm sóc mèo',
    documents: [{ documentType: 'PASSPORT', documentId: '1'.repeat(64) }, { documentType: 'PORTRAIT', documentId: '2'.repeat(64) }]
  };
  const api = { get: jest.fn(async () => ({ data: application })), readDocument: jest.fn() };
  render(<MemoryRouter><SitterApplicationReviewPage api={api} applicationId={application.id} /></MemoryRouter>);
  expect(await screen.findByText('HS-DEMO123')).toBeVisible();
  expect(screen.getByText(/Ngày nộp 13\/12\/2026 01:30/)).toBeVisible();
  expect(screen.getByText('14/12/1996 · 29 tuổi')).toBeVisible();
  expect(screen.getByText('Số hộ chiếu').nextElementSibling).toHaveTextContent('DEMO12345');
  expect(screen.getByText('0912 345 601')).toBeVisible();
  expect(screen.getByText('an@example.test')).toBeVisible();
  expect(screen.getByText('Cầu Giấy')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Xem Trang thông tin hộ chiếu' })).toBeEnabled();
  expect(screen.getByRole('checkbox', { name: 'Giấy tờ định danh hợp lệ' })).not.toBeChecked();
  expect(screen.queryByText(/CCCD/)).not.toBeInTheDocument();
  expect(api.readDocument).not.toHaveBeenCalled();
});

test('UC-18 keeps a legacy record readable without inventing age or ID data', async () => {
  const data = {
    displayName: 'Ứng viên cũ', state: 'PENDING', version: 0, contact: { channel: 'EMAIL', value: null },
    ageEligible: true, dateOfBirth: null, age: null, identityNumber: null, documents: [], workAreas: [], requestedServices: []
  };
  render(<MemoryRouter><SitterApplicationReviewPage api={{ get: async () => ({ data }) }} applicationId={'a'.repeat(24)} /></MemoryRouter>);
  expect(await screen.findByText('Không đọc được thông tin liên hệ')).toBeVisible();
  expect(screen.getByText('Ngày sinh và tuổi').nextElementSibling).toHaveTextContent('Đủ 18 tuổi');
  expect(screen.getByText('Số giấy tờ định danh').nextElementSibling).toHaveTextContent('—');
  expect(screen.getByText('Chưa có tài liệu.')).toBeVisible();
  expect(screen.queryByText(/1970|null|undefined/)).not.toBeInTheDocument();
});

test('IT-N44: Admin can save interview note alone at INTERVIEW with MSG51 toast while application stays INTERVIEW', async () => {
  const application = {
    id: 'b'.repeat(24),
    displayName: 'Ứng viên phỏng vấn',
    contact: { channel: 'EMAIL', value: 'interview@example.test' },
    ageEligible: true,
    experience: 'Có kinh nghiệm chăm sóc thú cưng.',
    requestedServices: ['Dắt chó đi dạo'],
    workAreas: ['Quận Thanh Xuân'],
    documents: [],
    state: 'INTERVIEW',
    version: 2,
    interviewNote: null,
    assessment: { checklist: checked, callAt: null, outcome: null, version: 1 }
  };
  const api = {
    get: jest.fn(async () => ({ data: { ...application } })),
    saveAssessment: jest.fn(async ({ checklist, callAt, outcome, interviewNote }) => {
      application.assessment = { checklist, callAt, outcome, version: (application.assessment?.version ?? 0) + 1 };
      application.interviewNote = interviewNote;
      return { data: { id: application.id, state: 'INTERVIEW', version: 2, assessmentVersion: application.assessment.version } };
    }),
    decide: jest.fn()
  };

  render(<MemoryRouter><SitterApplicationReviewPage api={api} applicationId={application.id} /></MemoryRouter>);

  const saveButton = await screen.findByRole('button', { name: 'Lưu thẩm định' });
  expect(saveButton).toBeDisabled();
  expect(screen.queryByLabelText('Ghi chú phỏng vấn nội bộ')).not.toBeInTheDocument();

  const noteField = screen.getByLabelText('Ghi chú');
  expect(noteField).toHaveValue('');
  fireEvent.change(noteField, { target: { value: 'Hẹn gọi lại 15h chiều mai' } });
  expect(saveButton).toBeEnabled();

  fireEvent.click(saveButton);
  const toast = await screen.findByText('Thay đổi của bạn đã được lưu.');
  expect(toast.closest('[role="status"]')).toHaveClass('pwc-toast');
  expect(api.saveAssessment).toHaveBeenCalledWith(expect.objectContaining({
    applicationId: application.id,
    expectedVersion: 2,
    expectedAssessmentVersion: 1,
    checklist: checked,
    callAt: null,
    outcome: null,
    interviewNote: 'Hẹn gọi lại 15h chiều mai'
  }));
  expect(await screen.findByText('Hẹn gọi lại 15h chiều mai', { selector: 'dd' })).toBeVisible();
  expect(screen.getByLabelText('Ghi chú')).toHaveValue('Hẹn gọi lại 15h chiều mai');
  expect(screen.getByRole('button', { name: 'Duyệt và cấp quyền Pet Sitter' })).toBeDisabled();
  expect(api.decide).not.toHaveBeenCalled();

  // 422 assessment save error mentions call time, interview outcome and note
  api.saveAssessment.mockRejectedValueOnce({ status: 422, code: 'VALIDATION_FAILED' });
  fireEvent.change(screen.getByLabelText('Ghi chú'), { target: { value: 'Cập nhật ghi chú lỗi 422' } });
  fireEvent.click(screen.getByRole('button', { name: 'Lưu thẩm định' }));
  expect(await screen.findByText('Kiểm tra lại thời gian gọi, kết quả phỏng vấn và ghi chú.')).toBeVisible();
});

test('application detail renders resolved workAreaLabels and preserves unknown raw code', async () => {
  const application = {
    id: 'd'.repeat(24),
    displayName: 'Lê Bảo Châu',
    contact: { channel: 'EMAIL', value: 'chau@example.test' },
    ageEligible: true,
    employmentType: 'FULL_TIME',
    experience: 'Có kinh nghiệm chăm sóc chó mèo.',
    requestedServices: ['HOME_CARE'],
    workAreas: ['COMMUNE_00256', 'COMMUNE_UNKNOWN_999'],
    workAreaLabels: ['Phường Hai Bà Trưng', 'COMMUNE_UNKNOWN_999'],
    documents: [],
    state: 'PENDING',
    version: 0
  };
  const api = { get: jest.fn(async () => ({ data: application })) };
  render(<MemoryRouter><SitterApplicationReviewPage api={api} applicationId={application.id} /></MemoryRouter>);

  expect(await screen.findByText('Phường Hai Bà Trưng · COMMUNE_UNKNOWN_999')).toBeVisible();
  expect(screen.queryByText(/COMMUNE_00256/)).not.toBeInTheDocument();
});
