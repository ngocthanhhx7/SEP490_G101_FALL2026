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
  expect(allowanceInput).toHaveAttribute('min', '0');

  // Switch contract type to FULL_TIME -> read-only base pay switches automatically to policy full-time value
  fireEvent.change(screen.getByLabelText('Hình thức làm việc'), { target: { value: 'FULL_TIME' } });
  const updatedBaseInput = screen.getByLabelText('Lương gross theo công việc/tháng (VND)');
  expect(updatedBaseInput).toHaveAttribute('readonly');
  expect(updatedBaseInput).toHaveValue(11500000);
});
