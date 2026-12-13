import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { EmploymentContractEditor } from '../../src/components/payroll/EmploymentContractEditor.jsx';

jest.mock('../../src/contexts/SessionContext.jsx', () => ({
  useSession: () => ({ getCsrfToken: () => 'synthetic-csrf' })
}));

afterEach(cleanup);

const application = {
  id: 'a'.repeat(24),
  version: 2,
  state: 'INTERVIEW',
  displayName: 'Synthetic Part-Time Applicant',
  employmentType: 'PART_TIME'
};

test('ST-ONB-17 EmploymentContractEditor keeps monthlyBaseVnd read-only from payPolicy and updates on contract type change', async () => {
  const api = {
    get: jest.fn().mockResolvedValue({
      current: null,
      history: [],
      payPolicy: {
        ready: true,
        version: 'PWC-POLICY-TEST',
        fullTimeMonthlyBaseVnd: 11500000,
        partTimeMonthlyBaseVnd: 4200000
      }
    }),
    save: jest.fn().mockResolvedValue({ state: 'DRAFT' })
  };

  render(<EmploymentContractEditor application={application} api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Soạn hợp đồng' }));

  const baseInput = screen.getByLabelText('Lương gross theo công việc/tháng (VND)');
  expect(baseInput).toHaveAttribute('readonly');
  expect(baseInput).toHaveValue(4200000);

  const allowanceInput = screen.getByLabelText('Phụ cấp cố định/tháng (VND)');
  expect(allowanceInput).not.toHaveAttribute('readonly');
  expect(allowanceInput).toHaveValue(0);
  expect(allowanceInput).not.toHaveAttribute('min');

  // Switch contract type to FULL_TIME -> read-only base pay switches automatically to policy full-time value
  fireEvent.change(screen.getByLabelText('Hình thức làm việc'), { target: { value: 'FULL_TIME' } });
  const updatedBaseInput = screen.getByLabelText('Lương gross theo công việc/tháng (VND)');
  expect(updatedBaseInput).toHaveAttribute('readonly');
  expect(updatedBaseInput).toHaveValue(11500000);
});

test('ST-ONB-23 shows MSG51 when saving a contract draft while keeping the status notice for issuing print', async () => {
  const draftDoc = {
    id: 'c'.repeat(24),
    reference: 'HD-001-02',
    employeeCode: 'PS-001',
    state: 'DRAFT',
    revision: 1,
    termsHash: 'h'.repeat(64),
    terms: {
      employerName: 'Paw World Care',
      registrationNumber: '0101234567',
      employerAddress: '18 Phố Huế, Hà Nội',
      employerPhone: '0901234567',
      employerEmail: 'hr@pawworld.test',
      representativeName: 'Nguyễn Ngọc Thành',
      representativeTitle: 'Giám đốc',
      authorityBasis: 'Điều lệ công ty',
      employeeName: 'Trần Minh An',
      employeePhone: '0912345678',
      employeeEmail: 'an@pawworld.test',
      nationality: 'Việt Nam',
      dateOfBirth: '1999-01-01',
      gender: 'Nam',
      residence: '12 Phố Huế, Hà Nội',
      identityNumber: '001099012345',
      identityIssuedOn: '2022-01-01',
      identityIssuedBy: 'Cục CSQLHC',
      jobTitle: 'Nhân viên chăm sóc thú cưng',
      duties: 'Chăm sóc thú cưng',
      workplace: 'Phường Hai Bà Trưng',
      workplaceReference: 'Phường Hai Bà Trưng',
      signingPlace: 'Hà Nội',
      plannedSigningOn: '2026-12-13',
      effectiveOn: '2027-01-13',
      endsOn: '2028-01-13',
      monthlyBaseVnd: 11500000,
      monthlyAllowanceVnd: 0,
      payMethod: 'Chuyển khoản',
      paySchedule: 'Ngày 15 hàng tháng',
      salaryReview: 'Hằng năm',
      restRules: 'Theo luật',
      protection: 'Đầy đủ',
      insurance: 'Theo luật',
      training: 'Định kỳ',
      workplaceRegion: 1,
      employmentType: 'FULL_TIME',
      termType: 'FIXED',
      workScheduleMode: 'SELF_REGISTERED',
      minimumWeeklyMinutes: 2400
    }
  };
  const api = {
    get: jest.fn()
      .mockResolvedValueOnce({
        current: draftDoc,
        history: [],
        payPolicy: { ready: true, version: 'PWC-POLICY-TEST', fullTimeMonthlyBaseVnd: 11500000, partTimeMonthlyBaseVnd: 4200000 }
      })
      .mockResolvedValue({
        current: { ...draftDoc, revision: 2 },
        history: [],
        payPolicy: { ready: true, version: 'PWC-POLICY-TEST', fullTimeMonthlyBaseVnd: 11500000, partTimeMonthlyBaseVnd: 4200000 }
      }),
    save: jest.fn().mockResolvedValue({ ...draftDoc, revision: 2 }),
    decide: jest.fn().mockResolvedValue({ ...draftDoc, state: 'ISSUED', revision: 3 })
  };

  render(<EmploymentContractEditor application={application} api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Tạo bản sửa hợp đồng' }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp hợp đồng' }));
  expect(await screen.findByText('Đã lưu thay đổi.')).toBeInTheDocument();

  fireEvent.click(await screen.findByRole('button', { name: 'Chốt nội dung bản in để ký' }));
  expect(await screen.findByText('Đã lưu trạng thái hợp đồng.')).toBeInTheDocument();
});
