import {
  actorPresentation,
  formatAuditChangeValue,
  formatAuditTimestampParts,
  resolveAuditTargetLink,
  resolveDatePresetRange,
  resolveTargetPrimaryLabel
} from '../../src/utils/audit-log-format.js';

test('formats actor presentation accurately for user, locked, unverified, changed email, system, migration, and unknown', () => {
  expect(actorPresentation({
    type: 'USER',
    displayName: 'Nguyễn Văn A',
    email: 'admin@example.com',
    accountState: 'LOCKED',
    emailVerified: false,
    emailChangedSinceEvent: true,
    roleAtEvent: 'ADMIN'
  })).toMatchObject({
    title: 'Nguyễn Văn A',
    subtitle: 'admin@example.com',
    roleLabel: 'Quản trị viên',
    badges: [
      { label: 'Đã khóa', tone: 'danger' },
      { label: 'Email chưa xác minh', tone: 'warning' },
      { label: 'Email đã đổi sau sự kiện', tone: 'info' }
    ]
  });

  expect(actorPresentation({ type: 'SYSTEM', subtype: 'MIGRATION' })).toMatchObject({
    title: 'Khởi tạo dữ liệu hệ thống',
    roleLabel: 'Hệ thống'
  });

  expect(actorPresentation({ type: 'SYSTEM', displayName: 'Hệ thống tự động' })).toMatchObject({
    title: 'Hệ thống tự động',
    roleLabel: 'Hệ thống'
  });

  expect(actorPresentation({ type: 'UNKNOWN', roleAtEvent: null })).toMatchObject({
    title: 'Tài khoản không còn khả dụng',
    roleLabel: 'Chưa xác định'
  });
});

test('formats change values, timestamps, date presets, and target links', () => {
  expect(formatAuditChangeValue('valueDays', 7)).toBe('7 ngày');
  expect(formatAuditChangeValue('valueDays', null)).toBe('Chưa có dữ liệu trước');
  expect(formatAuditChangeValue('enabled', false)).toBe('Đang tắt');
  expect(formatAuditChangeValue('amountVnd', 180000)).toMatch(/180[.,]000 VND/);
  expect(formatAuditChangeValue('roles', ['STAFF'])).toBe('Nhân viên');

  const parts = formatAuditTimestampParts('2026-12-02T14:54:00.000Z');
  expect(parts.time).toContain('21:54');
  expect(parts.date).toBe('02/12/2026');

  expect(resolveDatePresetRange('30d', '2026-12-09')).toEqual({
    from: '2026-11-10',
    to: '2026-12-09'
  });

  expect(resolveAuditTargetLink({
    target: { type: 'SYSTEM_SETTING', resourceCode: 'booking-policy' }
  })).toEqual({
    to: '/admin/booking-policies',
    label: 'Mở cấu hình chính sách đặt lịch'
  });

  expect(resolveTargetPrimaryLabel({
    target: { displayCode: 'SP-0012', displayName: 'Thức ăn hạt', voucherCode: 'DC-0010' }
  })).toBe('DC-0010 · SP-0012');
});
