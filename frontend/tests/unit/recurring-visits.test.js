import { recurringVisits } from '../../src/utils/recurring-visits.js';

const base = { frequency: 'weekly', startDay: '2027-12-31', time: '09:30', weekdays: [1,3], ending: 'count', count: 4, until: '' };
const make = rule => recurringVisits({ ...base, ...rule }, '2026-11-23T08:00');
test('weekly repeat crosses year boundaries without adding monthly schedules', () => {
  expect(make({}).visits).toHaveLength(4);
  expect(make({ frequency: 'monthly' }).error).toMatch(/Chỉ hỗ trợ lịch lặp theo tuần/);
});
test('weekly dates use multiple weekdays and include the final day', () => {
  expect(make({ frequency:'weekly', startDay:'2026-12-01', ending:'date', until:'2026-12-09' }).visits)
    .toEqual(['2026-12-02T09:30','2026-12-07T09:30','2026-12-09T09:30']);
});
test('caps a series and rejects invalid, empty or too-early ranges', () => {
  expect(make({ count:8 }).visits).toHaveLength(8);
  expect(make({ count:60 }).error).toMatch(/30 ngày/);
  for (const rule of [{count:61},{startDay:'2027-02-30'},{frequency:'weekly',weekdays:[]},
    {ending:'date',until:'2050-01-01'},{startDay:'2026-11-23',time:'07:59'}]) expect(make(rule).error).toBeTruthy();
});
