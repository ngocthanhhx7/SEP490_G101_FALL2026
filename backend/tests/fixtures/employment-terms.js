export const employmentTerms = (overrides = {}) => ({
  employerName: 'Synthetic Paw employer', employerPhone: '0900000001', employerEmail: 'employer@example.test', employeePhone: '0900000002', employeeEmail: 'employee@example.test', employerAddress: 'Synthetic registered address', registrationNumber: 'SYNTHETIC-REGISTRY',
  representativeName: 'Synthetic representative', representativeTitle: 'Director', authorityBasis: 'Synthetic legal representative source',
  employeeName: 'Synthetic employee', nationality: 'Việt Nam', dateOfBirth: '1990-04-12', gender: 'Nam', residence: 'Synthetic residence', identityNumber: '012345678901',
  identityIssuedOn: '2020-01-01', identityIssuedBy: 'Synthetic authority', jobTitle: 'Pet care employee', duties: 'Synthetic care scope', workplace: 'Synthetic Hanoi area',
  workplaceReference: 'Synthetic region I source', signingPlace: 'Synthetic Hanoi', plannedSigningOn: '2026-10-14', effectiveOn: '2026-10-15', payMethod: 'Bank transfer',
  paySchedule: 'Ngày 05 tháng kế tiếp', salaryReview: 'Annual agreement', restRules: 'Self-register after signing; statutory breaks and weekly rest',
  protection: 'Employer-supplied protective equipment', insurance: 'Statutory insurance according to verified eligibility', training: 'Before assignment and periodically',
  monthlyBaseVnd: 10000000, monthlyAllowanceVnd: 0, workplaceRegion: 1, employmentType: 'FULL_TIME', termType: 'FIXED',
  endsOn: (overrides.effectiveOn ?? '2026-10-15').replace(/^\d{4}/, year => String(Number(year) + 1)).replace(/-02-29$/, '-02-28'),
  ...overrides
});
